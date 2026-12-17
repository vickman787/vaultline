#![no_std]
// Contract entry points take their arguments flat, as Soroban requires.
#![allow(clippy::too_many_arguments)]
//! Vaultline vault contract (brief §5).
//!
//! The vault holds funds itself (native XLM via its SAC on testnet).
//! The owner's passkey smart wallet is `owner` and authorizes everyday
//! actions with `require_auth`. Anything above the daily limit needs
//! either a cancellable time hold (guardians can only cancel) or an
//! ML-DSA-65 signature from the offline vault key, verified on-chain
//! with the Protocol 30 / CAP-87 host function.
//!
//! Honesty note: the transaction envelope is still Ed25519-signed by the
//! fee payer. What is post-quantum is the authorization to move vault
//! funds above the limit.
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token::TokenClient,
    Address, Bytes, BytesN, Env, Vec,
};

pub const PQ_CONTEXT: &[u8] = b"VAULTLINE-v1";
const MAX_GUARDIANS: u32 = 3;
const MAX_LOCKDOWN_SECS: u64 = 30 * 86_400;
// ~31 days at 5s/ledger; testnet maxEntryTtl is 3,110,400 (checked via
// RPC configSettingStateArchival 2026-12-17), so this is well under max.
const INSTANCE_TTL_THRESHOLD: u32 = 267_840; // ~15.5 days
const INSTANCE_TTL_EXTEND_TO: u32 = 535_680; // ~31 days
const HOLD_TTL_THRESHOLD: u32 = 267_840;
const HOLD_TTL_EXTEND_TO: u32 = 535_680;

// PQ action tags (brief §5.4; set_* split into distinct tags so a signature
// for one setting can never be replayed as another).
pub const ACTION_WITHDRAW: u8 = 1;
pub const ACTION_RELEASE: u8 = 2;
pub const ACTION_END_LOCKDOWN: u8 = 3;
pub const ACTION_SET_GUARDIANS: u8 = 4;
pub const ACTION_SET_DAILY_LIMIT: u8 = 5;
pub const ACTION_ROTATE_PQ_KEY: u8 = 6;
pub const ACTION_CANCEL: u8 = 7;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    InvalidAmount = 3,
    DailyLimitExceeded = 4,
    LockedDown = 5,
    HoldNotFound = 6,
    HoldNotPending = 7,
    HoldNotUnlocked = 8,
    NotOwnerOrGuardian = 9,
    BadNonce = 10,
    TooManyGuardians = 11,
    DuplicateGuardian = 12,
    InvalidConfig = 13,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub owner: Address,
    pub token: Address,
    pub daily_limit: i128,
    pub hold_secs: u64,
    pub pq_pubkey: BytesN<1952>,
    pub guardians: Vec<Address>,
    pub lockdown_until: u64,
    pub pq_nonce: u64,
    /// sha256(network_passphrase), supplied at init so the PQ message is
    /// bound to one network. The app must verify it matches the network
    /// it thinks it is on before asking the user to sign.
    pub network_id: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DayUsage {
    pub day: u64,
    pub spent: i128,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum HoldStatus {
    Pending = 0,
    Executed = 1,
    Cancelled = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Hold {
    pub id: u32,
    pub to: Address,
    pub amount: i128,
    pub created: u64,
    pub unlock_at: u64,
    pub status: HoldStatus,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Config,
    Usage,
    NextHoldId,
    Hold(u32),
}

fn load_config(env: &Env) -> Result<Config, Error> {
    env.storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(Error::NotInitialized)
}

fn bump_instance(env: &Env) {
    // Extends the contract instance AND its wasm code entry.
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
}

fn save_config(env: &Env, config: &Config) {
    env.storage().instance().set(&DataKey::Config, config);
    bump_instance(env);
}

fn now(env: &Env) -> u64 {
    env.ledger().timestamp()
}

fn is_locked_down(env: &Env, config: &Config) -> bool {
    config.lockdown_until > now(env)
}

fn check_amount(amount: i128) -> Result<(), Error> {
    if amount <= 0 {
        return Err(Error::InvalidAmount);
    }
    Ok(())
}

fn check_guardians(guardians: &Vec<Address>) -> Result<(), Error> {
    if guardians.len() > MAX_GUARDIANS {
        return Err(Error::TooManyGuardians);
    }
    for i in 0..guardians.len() {
        for j in (i + 1)..guardians.len() {
            if guardians.get(i) == guardians.get(j) {
                return Err(Error::DuplicateGuardian);
            }
        }
    }
    Ok(())
}

fn transfer_out(env: &Env, config: &Config, to: &Address, amount: i128) {
    TokenClient::new(env, &config.token).transfer(&env.current_contract_address(), to, &amount);
}

fn load_hold(env: &Env, hold_id: u32) -> Result<Hold, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Hold(hold_id))
        .ok_or(Error::HoldNotFound)
}

fn save_hold(env: &Env, hold: &Hold) {
    let key = DataKey::Hold(hold.id);
    env.storage().persistent().set(&key, hold);
    env.storage()
        .persistent()
        .extend_ttl(&key, HOLD_TTL_THRESHOLD, HOLD_TTL_EXTEND_TO);
}

/// Build the exact PQ signed message (brief §5.4 + documented extension).
/// Must stay byte-identical to `buildPqMessage` in scripts/lib.mjs;
/// test-vectors/pq_msg.json pins the format for both sides.
///
/// msg = "VAULTLINE-v1" || sha256(network_passphrase) || vault_id (strkey)
///     || action_tag u8 || nonce u64 BE || to (strkey or empty)
///     || amount i128 BE || hold_id u32 BE || extra_hash (32B or empty)
///
/// `extra_hash` binds set_guardians (sha256 of comma-joined strkeys) and
/// rotate_pq_key (sha256 of the new public key) to their new values.
/// Without it, a signature authorizing one guardian set could be replayed
/// to install a different set, which the brief's format alone allows.
#[allow(clippy::too_many_arguments)]
pub fn pq_message(
    env: &Env,
    network_id: &BytesN<32>,
    vault_id: &Address,
    action: u8,
    nonce: u64,
    to: Option<&Address>,
    amount: i128,
    hold_id: u32,
    extra_hash: Option<&BytesN<32>>,
) -> Bytes {
    let mut msg = Bytes::from_slice(env, PQ_CONTEXT);
    msg.append(&Bytes::from(network_id));
    msg.append(&vault_id.to_string().to_bytes());
    msg.push_back(action);
    msg.extend_from_slice(&nonce.to_be_bytes());
    if let Some(to) = to {
        msg.append(&to.to_string().to_bytes());
    }
    msg.extend_from_slice(&amount.to_be_bytes());
    msg.extend_from_slice(&hold_id.to_be_bytes());
    if let Some(extra) = extra_hash {
        msg.append(&Bytes::from(extra));
    }
    msg
}

/// Verify a PQ signature and consume the nonce. The host function panics
/// on an invalid signature, so a bad signature traps the whole call and
/// no state (including the nonce) is committed.
#[allow(clippy::too_many_arguments)]
fn verify_pq_and_consume_nonce(
    env: &Env,
    config: &mut Config,
    action: u8,
    nonce: u64,
    to: Option<&Address>,
    amount: i128,
    hold_id: u32,
    extra_hash: Option<&BytesN<32>>,
    signature: &BytesN<3309>,
) -> Result<(), Error> {
    if nonce != config.pq_nonce {
        return Err(Error::BadNonce);
    }
    let msg = pq_message(
        env,
        &config.network_id,
        &env.current_contract_address(),
        action,
        nonce,
        to,
        amount,
        hold_id,
        extra_hash,
    );
    let context = Bytes::from_slice(env, PQ_CONTEXT);
    env.crypto()
        .ml_dsa_65_verify(&config.pq_pubkey, &msg, signature, &context);
    config.pq_nonce += 1;
    Ok(())
}

fn guardians_extra_hash(env: &Env, guardians: &Vec<Address>) -> BytesN<32> {
    let mut joined = Bytes::new(env);
    for i in 0..guardians.len() {
        if i > 0 {
            joined.push_back(b',');
        }
        if let Some(g) = guardians.get(i) {
            joined.append(&g.to_string().to_bytes());
        }
    }
    env.crypto().sha256(&joined).to_bytes()
}

// --- events (topics match brief §5.6) ------------------------------------
#[contractevent(topics = ["deposit"])]
pub struct Deposit {
    pub from: Address,
    pub amount: i128,
}
#[contractevent(topics = ["spend"])]
pub struct Spend {
    pub to: Address,
    pub amount: i128,
}
#[contractevent(topics = ["hold_created"])]
pub struct HoldCreated {
    #[topic]
    pub hold_id: u32,
    pub to: Address,
    pub amount: i128,
    pub unlock_at: u64,
}
#[contractevent(topics = ["hold_cancelled"])]
pub struct HoldCancelled {
    #[topic]
    pub hold_id: u32,
    pub by: Address,
    pub to: Address,
    pub amount: i128,
}
#[contractevent(topics = ["hold_executed"])]
pub struct HoldExecuted {
    #[topic]
    pub hold_id: u32,
    pub to: Address,
    pub amount: i128,
}
#[contractevent(topics = ["pq_withdraw"])]
pub struct PqWithdraw {
    pub to: Address,
    pub amount: i128,
    pub nonce: u64,
}
#[contractevent(topics = ["lockdown"])]
pub struct Lockdown {
    pub until: u64,
}
#[contractevent(topics = ["lockdown_ended"])]
pub struct LockdownEnded {
    pub nonce: u64,
}
#[contractevent(topics = ["guardians_set"])]
pub struct GuardiansSet {
    pub guardians: Vec<Address>,
}
#[contractevent(topics = ["daily_limit_set"])]
pub struct DailyLimitSet {
    pub daily_limit: i128,
}
#[contractevent(topics = ["pq_key_rotated"])]
pub struct PqKeyRotated {
    pub nonce: u64,
}

#[contract]
pub struct Vault;

#[contractimpl]
#[allow(clippy::too_many_arguments)]
impl Vault {
    /// Initialize once. `owner` must authorize, so a stranger cannot
    /// initialize someone else's vault with themselves as owner without
    /// the named owner's signature. Callers must still read `config()`
    /// and verify it before depositing.
    pub fn init(
        env: Env,
        owner: Address,
        token: Address,
        daily_limit: i128,
        hold_secs: u64,
        pq_pubkey: BytesN<1952>,
        guardians: Vec<Address>,
        network_id: BytesN<32>,
    ) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Config) {
            return Err(Error::AlreadyInitialized);
        }
        owner.require_auth();
        if daily_limit <= 0 || hold_secs == 0 {
            return Err(Error::InvalidConfig);
        }
        check_guardians(&guardians)?;
        let config = Config {
            owner,
            token,
            daily_limit,
            hold_secs,
            pq_pubkey,
            guardians,
            lockdown_until: 0,
            pq_nonce: 0,
            network_id,
        };
        save_config(&env, &config);
        env.storage().instance().set(&DataKey::NextHoldId, &0u32);
        Ok(())
    }

    pub fn deposit(env: Env, from: Address, amount: i128) -> Result<(), Error> {
        let config = load_config(&env)?;
        check_amount(amount)?;
        from.require_auth();
        let vault = env.current_contract_address();
        TokenClient::new(&env, &config.token).transfer(&from, &vault, &amount);
        bump_instance(&env);
        Deposit { from, amount }.publish(&env);
        Ok(())
    }

    /// Everyday spending: owner (passkey) only, within the daily limit,
    /// never during lockdown.
    pub fn spend(env: Env, to: Address, amount: i128) -> Result<(), Error> {
        let config = load_config(&env)?;
        check_amount(amount)?;
        config.owner.require_auth();
        if is_locked_down(&env, &config) {
            return Err(Error::LockedDown);
        }
        let day = now(&env) / 86_400;
        let mut usage: DayUsage = env
            .storage()
            .instance()
            .get(&DataKey::Usage)
            .unwrap_or(DayUsage { day, spent: 0 });
        if usage.day != day {
            usage = DayUsage { day, spent: 0 };
        }
        let new_spent = usage
            .spent
            .checked_add(amount)
            .ok_or(Error::InvalidAmount)?;
        if new_spent > config.daily_limit {
            return Err(Error::DailyLimitExceeded);
        }
        usage.spent = new_spent;
        env.storage().instance().set(&DataKey::Usage, &usage);
        bump_instance(&env);
        transfer_out(&env, &config, &to, amount);
        Spend { to, amount }.publish(&env);
        Ok(())
    }

    /// Start a cancellable hold for an over-limit payment.
    pub fn request(env: Env, to: Address, amount: i128) -> Result<u32, Error> {
        let config = load_config(&env)?;
        check_amount(amount)?;
        config.owner.require_auth();
        if is_locked_down(&env, &config) {
            return Err(Error::LockedDown);
        }
        let id: u32 = env
            .storage()
            .instance()
            .get(&DataKey::NextHoldId)
            .unwrap_or(0);
        let created = now(&env);
        let hold = Hold {
            id,
            to: to.clone(),
            amount,
            created,
            unlock_at: created + config.hold_secs,
            status: HoldStatus::Pending,
        };
        save_hold(&env, &hold);
        env.storage()
            .instance()
            .set(&DataKey::NextHoldId, &(id + 1));
        bump_instance(&env);
        HoldCreated {
            hold_id: id,
            to,
            amount,
            unlock_at: hold.unlock_at,
        }
        .publish(&env);
        Ok(id)
    }

    /// Owner or any guardian can cancel a pending hold. Guardians can
    /// do nothing else: they can never move funds.
    pub fn cancel(env: Env, hold_id: u32, by: Address) -> Result<(), Error> {
        let config = load_config(&env)?;
        by.require_auth();
        if by != config.owner && !config.guardians.contains(&by) {
            return Err(Error::NotOwnerOrGuardian);
        }
        let mut hold = load_hold(&env, hold_id)?;
        if hold.status != HoldStatus::Pending {
            return Err(Error::HoldNotPending);
        }
        hold.status = HoldStatus::Cancelled;
        save_hold(&env, &hold);
        bump_instance(&env);
        HoldCancelled {
            hold_id,
            by,
            to: hold.to.clone(),
            amount: hold.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Anyone may execute a matured hold (the money can only go to the
    /// recipient fixed at request time), but never during lockdown.
    pub fn execute(env: Env, hold_id: u32) -> Result<(), Error> {
        let config = load_config(&env)?;
        if is_locked_down(&env, &config) {
            return Err(Error::LockedDown);
        }
        let mut hold = load_hold(&env, hold_id)?;
        if hold.status != HoldStatus::Pending {
            return Err(Error::HoldNotPending);
        }
        if now(&env) < hold.unlock_at {
            return Err(Error::HoldNotUnlocked);
        }
        hold.status = HoldStatus::Executed;
        save_hold(&env, &hold);
        bump_instance(&env);
        transfer_out(&env, &config, &hold.to, hold.amount);
        HoldExecuted {
            hold_id,
            to: hold.to.clone(),
            amount: hold.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Cancel a pending hold with the vault key (no phone, no guardian
    /// needed). The escape hatch when the phone is gone and a robber
    /// started a hold: the owner can stop it from any device.
    pub fn cancel_pq(
        env: Env,
        hold_id: u32,
        nonce: u64,
        signature: BytesN<3309>,
    ) -> Result<(), Error> {
        let mut config = load_config(&env)?;
        let mut hold = load_hold(&env, hold_id)?;
        if hold.status != HoldStatus::Pending {
            return Err(Error::HoldNotPending);
        }
        verify_pq_and_consume_nonce(
            &env,
            &mut config,
            ACTION_CANCEL,
            nonce,
            Some(&hold.to),
            hold.amount,
            hold_id,
            None,
            &signature,
        )?;
        save_config(&env, &config);
        hold.status = HoldStatus::Cancelled;
        save_hold(&env, &hold);
        bump_instance(&env);
        HoldCancelled {
            hold_id,
            by: env.current_contract_address(),
            to: hold.to.clone(),
            amount: hold.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Instant over-limit withdrawal authorized by the ML-DSA vault key.
    /// Works during lockdown: it is the real owner's escape hatch.
    pub fn withdraw_pq(
        env: Env,
        to: Address,
        amount: i128,
        nonce: u64,
        signature: BytesN<3309>,
    ) -> Result<(), Error> {
        let mut config = load_config(&env)?;
        check_amount(amount)?;
        verify_pq_and_consume_nonce(
            &env,
            &mut config,
            ACTION_WITHDRAW,
            nonce,
            Some(&to),
            amount,
            0,
            None,
            &signature,
        )?;
        save_config(&env, &config);
        transfer_out(&env, &config, &to, amount);
        PqWithdraw { to, amount, nonce }.publish(&env);
        Ok(())
    }

    /// Release a pending hold immediately with the vault key.
    pub fn release_pq(
        env: Env,
        hold_id: u32,
        nonce: u64,
        signature: BytesN<3309>,
    ) -> Result<(), Error> {
        let mut config = load_config(&env)?;
        let mut hold = load_hold(&env, hold_id)?;
        if hold.status != HoldStatus::Pending {
            return Err(Error::HoldNotPending);
        }
        verify_pq_and_consume_nonce(
            &env,
            &mut config,
            ACTION_RELEASE,
            nonce,
            Some(&hold.to),
            hold.amount,
            hold_id,
            None,
            &signature,
        )?;
        save_config(&env, &config);
        hold.status = HoldStatus::Executed;
        save_hold(&env, &hold);
        transfer_out(&env, &config, &hold.to, hold.amount);
        HoldExecuted {
            hold_id,
            to: hold.to.clone(),
            amount: hold.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Lock the vault down (duress PIN path). The event deliberately says
    /// only "lockdown", never why. Lockdown can only be extended by the
    /// owner, never shortened; only the vault key ends it early.
    pub fn lockdown(env: Env, secs: u64) -> Result<(), Error> {
        let mut config = load_config(&env)?;
        config.owner.require_auth();
        if secs == 0 || secs > MAX_LOCKDOWN_SECS {
            return Err(Error::InvalidConfig);
        }
        let until = now(&env) + secs;
        if until > config.lockdown_until {
            config.lockdown_until = until;
        }
        save_config(&env, &config);
        Lockdown {
            until: config.lockdown_until,
        }
        .publish(&env);
        Ok(())
    }

    pub fn end_lockdown(env: Env, nonce: u64, signature: BytesN<3309>) -> Result<(), Error> {
        let mut config = load_config(&env)?;
        verify_pq_and_consume_nonce(
            &env,
            &mut config,
            ACTION_END_LOCKDOWN,
            nonce,
            None,
            0,
            0,
            None,
            &signature,
        )?;
        config.lockdown_until = 0;
        save_config(&env, &config);
        LockdownEnded { nonce }.publish(&env);
        Ok(())
    }

    /// Security settings change only with the vault key, never with the
    /// phone (owner passkey) alone. There is deliberately no owner-auth
    /// path to these functions, and no way to shorten `hold_secs` at all.
    pub fn set_guardians(
        env: Env,
        guardians: Vec<Address>,
        nonce: u64,
        signature: BytesN<3309>,
    ) -> Result<(), Error> {
        let mut config = load_config(&env)?;
        check_guardians(&guardians)?;
        let extra = guardians_extra_hash(&env, &guardians);
        verify_pq_and_consume_nonce(
            &env,
            &mut config,
            ACTION_SET_GUARDIANS,
            nonce,
            None,
            0,
            0,
            Some(&extra),
            &signature,
        )?;
        config.guardians = guardians;
        save_config(&env, &config);
        GuardiansSet {
            guardians: config.guardians.clone(),
        }
        .publish(&env);
        Ok(())
    }

    pub fn set_daily_limit(
        env: Env,
        new_limit: i128,
        nonce: u64,
        signature: BytesN<3309>,
    ) -> Result<(), Error> {
        let mut config = load_config(&env)?;
        if new_limit <= 0 {
            return Err(Error::InvalidConfig);
        }
        verify_pq_and_consume_nonce(
            &env,
            &mut config,
            ACTION_SET_DAILY_LIMIT,
            nonce,
            None,
            new_limit,
            0,
            None,
            &signature,
        )?;
        config.daily_limit = new_limit;
        save_config(&env, &config);
        DailyLimitSet {
            daily_limit: new_limit,
        }
        .publish(&env);
        Ok(())
    }

    pub fn rotate_pq_key(
        env: Env,
        new_pubkey: BytesN<1952>,
        nonce: u64,
        signature: BytesN<3309>,
    ) -> Result<(), Error> {
        let mut config = load_config(&env)?;
        let extra = env.crypto().sha256(&Bytes::from(&new_pubkey)).to_bytes();
        verify_pq_and_consume_nonce(
            &env,
            &mut config,
            ACTION_ROTATE_PQ_KEY,
            nonce,
            None,
            0,
            0,
            Some(&extra),
            &signature,
        )?;
        config.pq_pubkey = new_pubkey;
        save_config(&env, &config);
        PqKeyRotated { nonce }.publish(&env);
        Ok(())
    }

    // --- read-only -------------------------------------------------------
    pub fn config(env: Env) -> Result<Config, Error> {
        load_config(&env)
    }

    pub fn hold(env: Env, hold_id: u32) -> Result<Hold, Error> {
        load_hold(&env, hold_id)
    }

    pub fn holds(env: Env, from: u32, limit: u32) -> Vec<Hold> {
        let mut out = Vec::new(&env);
        let next: u32 = env
            .storage()
            .instance()
            .get(&DataKey::NextHoldId)
            .unwrap_or(0);
        let mut id = from;
        while id < next && out.len() < limit {
            if let Ok(hold) = load_hold(&env, id) {
                out.push_back(hold);
            }
            id += 1;
        }
        out
    }

    pub fn spent_today(env: Env) -> i128 {
        let day = now(&env) / 86_400;
        let usage: Option<DayUsage> = env.storage().instance().get(&DataKey::Usage);
        match usage {
            Some(u) if u.day == day => u.spent,
            _ => 0,
        }
    }

    pub fn balance(env: Env) -> Result<i128, Error> {
        let config = load_config(&env)?;
        Ok(TokenClient::new(&env, &config.token).balance(&env.current_contract_address()))
    }
}

#[cfg(test)]
mod test;
