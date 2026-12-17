extern crate std;

use super::*;
use ml_dsa::{Generate, Keypair, MlDsa65, SigningKey};
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    Address, Bytes, BytesN, Env, Vec,
};

const XLM: i128 = 10_000_000;
const T0: u64 = 86_400 * 20_000; // exact day boundary

struct Fixture {
    env: Env,
    vault_id: Address,
    token_id: Address,
    owner: Address,
    guardian: Address,
    stranger: Address,
    recipient: Address,
    sk: SigningKey<MlDsa65>,
    network_id: BytesN<32>,
}

fn pk_bytes(env: &Env, sk: &SigningKey<MlDsa65>) -> BytesN<1952> {
    let enc = sk.verifying_key().encode();
    let arr: [u8; 1952] = enc.as_slice().try_into().unwrap();
    BytesN::from_array(env, &arr)
}

fn setup() -> Fixture {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);
    let owner = Address::generate(&env);
    let guardian = Address::generate(&env);
    let stranger = Address::generate(&env);
    let recipient = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(owner.clone());
    StellarAssetClient::new(&env, &sac.address()).mint(&owner, &(10_000 * XLM));
    let vault_id = env.register(Vault, ());
    let vault = VaultClient::new(&env, &vault_id);
    let sk = SigningKey::<MlDsa65>::generate();
    let network_id = env
        .crypto()
        .sha256(&Bytes::from_slice(
            &env,
            b"Test SDF Network ; September 2015",
        ))
        .to_bytes();
    let mut guardians = Vec::new(&env);
    guardians.push_back(guardian.clone());
    vault.init(
        &owner,
        &sac.address(),
        &(100 * XLM),
        &120,
        &pk_bytes(&env, &sk),
        &guardians,
        &network_id,
    );
    vault.deposit(&owner, &(1_000 * XLM));
    Fixture {
        env,
        vault_id,
        token_id: sac.address(),
        owner,
        guardian,
        stranger,
        recipient,
        sk,
        network_id,
    }
}

impl Fixture {
    fn vault(&self) -> VaultClient<'_> {
        VaultClient::new(&self.env, &self.vault_id)
    }

    fn sign(
        &self,
        action: u8,
        nonce: u64,
        to: Option<&Address>,
        amount: i128,
        hold_id: u32,
        extra: Option<&BytesN<32>>,
    ) -> BytesN<3309> {
        self.sign_with(
            &self.sk,
            &self.vault_id.clone(),
            action,
            nonce,
            to,
            amount,
            hold_id,
            extra,
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn sign_with(
        &self,
        sk: &SigningKey<MlDsa65>,
        vault_id: &Address,
        action: u8,
        nonce: u64,
        to: Option<&Address>,
        amount: i128,
        hold_id: u32,
        extra: Option<&BytesN<32>>,
    ) -> BytesN<3309> {
        let msg = pq_message(
            &self.env,
            &self.network_id,
            vault_id,
            action,
            nonce,
            to,
            amount,
            hold_id,
            extra,
        );
        let sig = sk
            .expanded_key()
            .sign_deterministic(&msg.iter().collect::<std::vec::Vec<u8>>()[..], PQ_CONTEXT)
            .unwrap();
        let arr: [u8; 3309] = sig.encode().as_slice().try_into().unwrap();
        BytesN::from_array(&self.env, &arr)
    }

    fn balance(&self, who: &Address) -> i128 {
        TokenClient::new(&self.env, &self.token_id).balance(who)
    }
}

#[test]
fn init_once_and_config() {
    let f = setup();
    let cfg = f.vault().config();
    assert_eq!(cfg.owner, f.owner);
    assert_eq!(cfg.daily_limit, 100 * XLM);
    assert_eq!(cfg.hold_secs, 120);
    assert_eq!(cfg.guardians.len(), 1);
    assert_eq!(cfg.pq_nonce, 0);
    assert_eq!(f.vault().balance(), 1_000 * XLM);
    let res = f.vault().try_init(
        &f.owner,
        &cfg.token,
        &(100 * XLM),
        &120,
        &cfg.pq_pubkey,
        &cfg.guardians,
        &f.network_id,
    );
    assert_eq!(res, Err(Ok(Error::AlreadyInitialized)));
}

#[test]
fn spend_under_limit_and_cumulative_over_limit() {
    let f = setup();
    f.vault().spend(&f.recipient, &(15 * XLM));
    assert_eq!(f.balance(&f.recipient), 15 * XLM);
    assert_eq!(f.vault().spent_today(), 15 * XLM);
    // 15 + 86 > 100 daily limit
    let res = f.vault().try_spend(&f.recipient, &(86 * XLM));
    assert_eq!(res, Err(Ok(Error::DailyLimitExceeded)));
    f.vault().spend(&f.recipient, &(85 * XLM));
    assert_eq!(f.vault().spent_today(), 100 * XLM);
    assert_eq!(
        f.vault().try_spend(&f.recipient, &1),
        Err(Ok(Error::DailyLimitExceeded))
    );
}

#[test]
fn day_rollover_resets_limit() {
    let f = setup();
    f.vault().spend(&f.recipient, &(100 * XLM));
    assert!(f.vault().try_spend(&f.recipient, &XLM).is_err());
    f.env.ledger().set_timestamp(T0 + 86_400);
    assert_eq!(f.vault().spent_today(), 0);
    f.vault().spend(&f.recipient, &(100 * XLM));
    assert_eq!(f.balance(&f.recipient), 200 * XLM);
}

#[test]
fn hold_execute_only_after_unlock() {
    let f = setup();
    let id = f.vault().request(&f.recipient, &(400 * XLM));
    assert_eq!(f.vault().try_execute(&id), Err(Ok(Error::HoldNotUnlocked)));
    f.env.ledger().set_timestamp(T0 + 119);
    assert!(f.vault().try_execute(&id).is_err());
    f.env.ledger().set_timestamp(T0 + 120);
    f.vault().execute(&id); // anyone may execute a matured hold
    assert_eq!(f.balance(&f.recipient), 400 * XLM);
    assert_eq!(f.vault().hold(&id).status, HoldStatus::Executed);
    assert_eq!(f.vault().try_execute(&id), Err(Ok(Error::HoldNotPending)));
}

#[test]
fn guardian_cancel_blocks_execute() {
    let f = setup();
    let id = f.vault().request(&f.recipient, &(400 * XLM));
    f.vault().cancel(&id, &f.guardian);
    assert_eq!(f.vault().hold(&id).status, HoldStatus::Cancelled);
    f.env.ledger().set_timestamp(T0 + 10_000);
    assert_eq!(f.vault().try_execute(&id), Err(Ok(Error::HoldNotPending)));
    assert_eq!(f.balance(&f.recipient), 0);
    assert_eq!(f.vault().balance(), 1_000 * XLM);
}

#[test]
fn owner_cancel_and_stranger_cannot_cancel() {
    let f = setup();
    let id = f.vault().request(&f.recipient, &(400 * XLM));
    assert_eq!(
        f.vault().try_cancel(&id, &f.stranger),
        Err(Ok(Error::NotOwnerOrGuardian))
    );
    // Even the recipient cannot cancel (or otherwise touch) the hold.
    assert!(f.vault().try_cancel(&id, &f.recipient).is_err());
    f.vault().cancel(&id, &f.owner);
    assert_eq!(f.vault().hold(&id).status, HoldStatus::Cancelled);
}

#[test]
fn lockdown_blocks_spend_request_execute_but_not_cancel() {
    let f = setup();
    let id = f.vault().request(&f.recipient, &(400 * XLM));
    let id2 = f.vault().request(&f.recipient, &(50 * XLM));
    f.vault().lockdown(&(72 * 3_600));
    assert_eq!(
        f.vault().try_spend(&f.recipient, &XLM),
        Err(Ok(Error::LockedDown))
    );
    assert_eq!(
        f.vault().try_request(&f.recipient, &XLM),
        Err(Ok(Error::LockedDown))
    );
    f.env.ledger().set_timestamp(T0 + 10_000); // holds matured, still locked
    assert_eq!(f.vault().try_execute(&id), Err(Ok(Error::LockedDown)));
    f.vault().cancel(&id2, &f.guardian); // cancel still works
    assert_eq!(f.vault().hold(&id2).status, HoldStatus::Cancelled);
    // Lockdown cannot be shortened by the owner (phone).
    f.vault().lockdown(&60);
    assert_eq!(f.vault().config().lockdown_until, T0 + 72 * 3_600);
}

#[test]
fn withdraw_pq_works_in_lockdown_and_replay_fails() {
    let f = setup();
    f.vault().lockdown(&(72 * 3_600));
    let sig = f.sign(ACTION_WITHDRAW, 0, Some(&f.recipient), 400 * XLM, 0, None);
    f.vault().withdraw_pq(&f.recipient, &(400 * XLM), &0, &sig);
    assert_eq!(f.balance(&f.recipient), 400 * XLM);
    assert_eq!(f.vault().config().pq_nonce, 1);
    // Replay of the exact same signature: nonce already consumed.
    assert_eq!(
        f.vault()
            .try_withdraw_pq(&f.recipient, &(400 * XLM), &0, &sig),
        Err(Ok(Error::BadNonce))
    );
}

#[test]
fn pq_wrong_nonce_tamper_wrong_action_wrong_contract_fail() {
    let f = setup();
    // Wrong nonce (typed error, checked before the expensive verify).
    let sig = f.sign(ACTION_WITHDRAW, 7, Some(&f.recipient), 10 * XLM, 0, None);
    assert_eq!(
        f.vault()
            .try_withdraw_pq(&f.recipient, &(10 * XLM), &7, &sig),
        Err(Ok(Error::BadNonce))
    );
    // Tampered amount: signature is for 10, call asks 400 -> host panics.
    let sig = f.sign(ACTION_WITHDRAW, 0, Some(&f.recipient), 10 * XLM, 0, None);
    assert!(f
        .vault()
        .try_withdraw_pq(&f.recipient, &(400 * XLM), &0, &sig)
        .is_err());
    // Wrong action tag: release signature presented as withdraw.
    let sig = f.sign(ACTION_RELEASE, 0, Some(&f.recipient), 10 * XLM, 0, None);
    assert!(f
        .vault()
        .try_withdraw_pq(&f.recipient, &(10 * XLM), &0, &sig)
        .is_err());
    // Wrong contract id in the signed message.
    let other = Address::generate(&f.env);
    let sig = f.sign_with(
        &f.sk,
        &other,
        ACTION_WITHDRAW,
        0,
        Some(&f.recipient),
        10 * XLM,
        0,
        None,
    );
    assert!(f
        .vault()
        .try_withdraw_pq(&f.recipient, &(10 * XLM), &0, &sig)
        .is_err());
    // Wrong recipient.
    let sig = f.sign(ACTION_WITHDRAW, 0, Some(&f.stranger), 10 * XLM, 0, None);
    assert!(f
        .vault()
        .try_withdraw_pq(&f.recipient, &(10 * XLM), &0, &sig)
        .is_err());
    // Nothing moved, nonce untouched.
    assert_eq!(f.vault().balance(), 1_000 * XLM);
    assert_eq!(f.vault().config().pq_nonce, 0);
}

#[test]
fn release_pq_immediate() {
    let f = setup();
    let id = f.vault().request(&f.recipient, &(400 * XLM));
    let sig = f.sign(ACTION_RELEASE, 0, Some(&f.recipient), 400 * XLM, id, None);
    f.vault().release_pq(&id, &0, &sig);
    assert_eq!(f.balance(&f.recipient), 400 * XLM);
    assert_eq!(f.vault().hold(&id).status, HoldStatus::Executed);
}

#[test]
fn end_lockdown_needs_pq() {
    let f = setup();
    f.vault().lockdown(&(72 * 3_600));
    // Garbage signature fails.
    let garbage = BytesN::from_array(&f.env, &[7u8; 3309]);
    assert!(f.vault().try_end_lockdown(&0, &garbage).is_err());
    assert!(f.vault().config().lockdown_until > 0);
    let sig = f.sign(ACTION_END_LOCKDOWN, 0, None, 0, 0, None);
    f.vault().end_lockdown(&0, &sig);
    assert_eq!(f.vault().config().lockdown_until, 0);
    f.vault().spend(&f.recipient, &XLM);
}

#[test]
fn settings_change_only_with_pq() {
    let f = setup();
    let garbage = BytesN::from_array(&f.env, &[9u8; 3309]);
    // Phone/owner alone (no valid PQ sig) cannot raise the limit...
    assert!(f
        .vault()
        .try_set_daily_limit(&(10_000 * XLM), &0, &garbage)
        .is_err());
    assert_eq!(f.vault().config().daily_limit, 100 * XLM);
    // ...remove guardians...
    let empty: Vec<Address> = Vec::new(&f.env);
    assert!(f.vault().try_set_guardians(&empty, &0, &garbage).is_err());
    assert_eq!(f.vault().config().guardians.len(), 1);
    // ...or rotate the PQ key.
    let attacker_sk = SigningKey::<MlDsa65>::generate();
    assert!(f
        .vault()
        .try_rotate_pq_key(&pk_bytes(&f.env, &attacker_sk), &0, &garbage)
        .is_err());

    // With the vault key, all three work.
    let sig = f.sign(ACTION_SET_DAILY_LIMIT, 0, None, 200 * XLM, 0, None);
    f.vault().set_daily_limit(&(200 * XLM), &0, &sig);
    assert_eq!(f.vault().config().daily_limit, 200 * XLM);

    let mut new_guardians = Vec::new(&f.env);
    new_guardians.push_back(f.stranger.clone());
    let extra = guardians_extra_hash(&f.env, &new_guardians);
    let sig = f.sign(ACTION_SET_GUARDIANS, 1, None, 0, 0, Some(&extra));
    // The same signature must NOT authorize a different guardian set.
    let mut other_guardians = Vec::new(&f.env);
    other_guardians.push_back(f.recipient.clone());
    assert!(f
        .vault()
        .try_set_guardians(&other_guardians, &1, &sig)
        .is_err());
    f.vault().set_guardians(&new_guardians, &1, &sig);
    assert_eq!(
        f.vault().config().guardians.get(0),
        Some(f.stranger.clone())
    );

    let new_sk = SigningKey::<MlDsa65>::generate();
    let new_pk = pk_bytes(&f.env, &new_sk);
    let extra = f.env.crypto().sha256(&Bytes::from(&new_pk)).to_bytes();
    let sig = f.sign(ACTION_ROTATE_PQ_KEY, 2, None, 0, 0, Some(&extra));
    f.vault().rotate_pq_key(&new_pk, &2, &sig);
    // Old key no longer works; new key does (nonce continues at 3).
    let old_sig = f.sign(ACTION_WITHDRAW, 3, Some(&f.recipient), XLM, 0, None);
    assert!(f
        .vault()
        .try_withdraw_pq(&f.recipient, &XLM, &3, &old_sig)
        .is_err());
    let new_sig = f.sign_with(
        &new_sk,
        &f.vault_id,
        ACTION_WITHDRAW,
        3,
        Some(&f.recipient),
        XLM,
        0,
        None,
    );
    f.vault().withdraw_pq(&f.recipient, &XLM, &3, &new_sig);
    assert_eq!(f.balance(&f.recipient), XLM);
}

#[test]
fn invalid_amounts_and_guardian_rules() {
    let f = setup();
    assert_eq!(
        f.vault().try_spend(&f.recipient, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert!(f.vault().try_deposit(&f.owner, &-5).is_err());
    assert!(f.vault().try_request(&f.recipient, &0).is_err());
    assert!(f.vault().try_lockdown(&0).is_err());
}

#[test]
fn holds_listing() {
    let f = setup();
    f.vault().request(&f.recipient, &(10 * XLM));
    f.vault().request(&f.stranger, &(20 * XLM));
    let all = f.vault().holds(&0, &10);
    assert_eq!(all.len(), 2);
    assert_eq!(all.get(1).unwrap().amount, 20 * XLM);
    assert_eq!(f.vault().holds(&1, &1).len(), 1);
}

fn hex_decode(s: &str) -> std::vec::Vec<u8> {
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
        .collect()
}

fn hex_encode(bytes: &[u8]) -> std::string::String {
    bytes.iter().map(|b| std::format!("{b:02x}")).collect()
}

/// Shared vector: Rust message bytes must equal the JS builder's, and the
/// JS (@noble/post-quantum) signatures must verify in the Soroban host.
#[test]
fn pq_msg_vectors_match_js() {
    let env = Env::default();
    let raw = include_str!("../../../test-vectors/pq_msg.json");
    let v: serde_json::Value = serde_json::from_str(raw).unwrap();
    let vault_id = Address::from_str(&env, v["vaultId"].as_str().unwrap());
    let network_id_bytes = hex_decode(v["networkIdHex"].as_str().unwrap());
    let network_id: BytesN<32> =
        BytesN::from_array(&env, network_id_bytes.as_slice().try_into().unwrap());
    let pk_bytes_vec = hex_decode(v["publicKeyHex"].as_str().unwrap());
    let pk: BytesN<1952> = BytesN::from_array(&env, pk_bytes_vec.as_slice().try_into().unwrap());
    // Rust ml-dsa keygen from the same seed must derive the same public key
    // as @noble/post-quantum (FIPS 204 KeyGen_internal).
    let seed_vec = hex_decode(v["seedHex"].as_str().unwrap());
    let seed: [u8; 32] = seed_vec.as_slice().try_into().unwrap();
    let sk = SigningKey::<MlDsa65>::from_seed(&seed.into());
    assert_eq!(
        hex_encode(sk.verifying_key().encode().as_slice()),
        v["publicKeyHex"].as_str().unwrap()
    );

    for case in v["cases"].as_array().unwrap() {
        let to_str = case["to"].as_str().unwrap();
        let to = if to_str.is_empty() {
            None
        } else {
            Some(Address::from_str(&env, to_str))
        };
        let extra = case["extraHash"].as_str().map(|h| {
            let b = hex_decode(h);
            BytesN::<32>::from_array(&env, b.as_slice().try_into().unwrap())
        });
        let msg = pq_message(
            &env,
            &network_id,
            &vault_id,
            case["action"].as_u64().unwrap() as u8,
            case["nonce"].as_u64().unwrap(),
            to.as_ref(),
            case["amount"].as_str().unwrap().parse::<i128>().unwrap(),
            case["holdId"].as_u64().unwrap() as u32,
            extra.as_ref(),
        );
        assert_eq!(
            hex_encode(&msg.iter().collect::<std::vec::Vec<u8>>()[..]),
            case["messageHex"].as_str().unwrap(),
            "message mismatch for {}",
            case["name"].as_str().unwrap()
        );
        let sig_vec = hex_decode(case["signatureHex"].as_str().unwrap());
        let sig: BytesN<3309> = BytesN::from_array(&env, sig_vec.as_slice().try_into().unwrap());
        // Panics if the JS signature does not verify in the host.
        env.crypto()
            .ml_dsa_65_verify(&pk, &msg, &sig, &Bytes::from_slice(&env, PQ_CONTEXT));
    }
}

#[test]
fn cancel_pq_cancels_without_phone_and_rejects_other_actions() {
    let f = setup();
    let id = f.vault().request(&f.recipient, &(400 * XLM));
    let sig = f.sign(ACTION_CANCEL, 0, Some(&f.recipient), 400 * XLM, id, None);
    f.vault().cancel_pq(&id, &0, &sig);
    assert_eq!(f.vault().hold(&id).status, HoldStatus::Cancelled);
    f.env.ledger().set_timestamp(T0 + 121);
    assert!(f.vault().try_execute(&id).is_err());
    // A release signature can never be replayed as a cancel.
    let id2 = f.vault().request(&f.recipient, &(10 * XLM));
    let rel = f.sign(ACTION_RELEASE, 1, Some(&f.recipient), 10 * XLM, id2, None);
    assert!(f.vault().try_cancel_pq(&id2, &1, &rel).is_err());
    assert_eq!(f.vault().hold(&id2).status, HoldStatus::Pending);
}
