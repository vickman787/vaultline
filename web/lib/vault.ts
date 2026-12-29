// Vault contract client: reads via simulation, writes via signed auth
// entries + the sponsor submission route (/api/submit). The sponsor only
// pays fees; it can never move vault funds (owner/guardian/PQ auth is in
// the auth entries / signature the contract checks).
import {
  Account, Address, BASE_FEE, Contract, Keypair, Operation, StrKey, TransactionBuilder,
  authorizeEntry, nativeToScVal, rpc, scValToNative, xdr,
} from '@stellar/stellar-sdk';
import { DEMO_VAULT_ID, NATIVE_SAC, NETWORK_PASSPHRASE, VAULT_WASM_HASH, browserRpcUrl } from './config';
import { ensurePasskeyConnected, getKit } from './passkey';
import { loadState, saveState } from './store';

const rpcUrl = browserRpcUrl();
export const server = new rpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith('http://') });
const DUMMY = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
let sponsorCache: string | null = null;
export async function sponsorAddress(): Promise<string> {
  if (sponsorCache) return sponsorCache;
  try {
    const r = await fetch('/api/config');
    const j = await r.json();
    sponsorCache = j.sponsor || DUMMY;
  } catch { sponsorCache = DUMMY; }
  return sponsorCache!;
}

export interface VaultConfig {
  owner: string; token: string; daily_limit: bigint; hold_secs: bigint;
  guardians: string[]; lockdown_until: bigint; pq_nonce: bigint; pq_pubkey?: Uint8Array;
}
export interface Hold { id: number; to: string; amount: bigint; created: bigint; unlock_at: bigint; status: number }
export const HOLD_STATUS = ['Pending', 'Executed', 'Cancelled'];

const scAddr = (a: string) => new Address(a).toScVal();
const scI128 = (n: bigint) => nativeToScVal(n, { type: 'i128' });
const scU64 = (n: bigint | number) => nativeToScVal(BigInt(n), { type: 'u64' });
const scU32 = (n: number) => nativeToScVal(n, { type: 'u32' });
const scBytes = (b: Uint8Array) => nativeToScVal(Buffer.from(b), { type: 'bytes' });

async function simulateCall(contractId: string, method: string, args: xdr.ScVal[] = []) {
  const source = await sponsorAddress();
  let account: Account;
  try { account = await server.getAccount(source); } catch { account = new Account(DUMMY, '0'); }
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(60).build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(friendlyError(sim.error));
  return sim;
}
export async function readCall<T = unknown>(contractId: string, method: string, args: xdr.ScVal[] = []): Promise<T> {
  const sim = await simulateCall(contractId, method, args);
  if (!sim.result) throw new Error(`No result from ${method}`);
  return scValToNative(sim.result.retval) as T;
}
export const getConfig = async (vaultId: string): Promise<VaultConfig> => {
  const c = await readCall<Record<string, unknown>>(vaultId, 'config');
  return {
    owner: String(c.owner), token: String(c.token),
    daily_limit: BigInt(c.daily_limit as bigint), hold_secs: BigInt(c.hold_secs as bigint),
    guardians: (c.guardians as unknown[]).map(String),
    lockdown_until: BigInt(c.lockdown_until as bigint), pq_nonce: BigInt(c.pq_nonce as bigint),
    pq_pubkey: c.pq_pubkey ? new Uint8Array(c.pq_pubkey as Uint8Array) : undefined,
  };
};
export const getBalance = (vaultId: string) => readCall<bigint>(vaultId, 'balance').then(BigInt);
export const getSpentToday = (vaultId: string) => readCall<bigint>(vaultId, 'spent_today').then(BigInt);
export const getHolds = async (vaultId: string): Promise<Hold[]> => {
  const raw = await readCall<Record<string, unknown>[]>(vaultId, 'holds', [scU32(0), scU32(50)]);
  return raw.map((h) => ({
    id: Number(h.id), to: String(h.to), amount: BigInt(h.amount as bigint),
    created: BigInt(h.created as bigint), unlock_at: BigInt(h.unlock_at as bigint),
    status: typeof h.status === 'number' ? h.status : HOLD_STATUS.indexOf(String(h.status)),
  })).reverse();
};
export const getHold = async (vaultId: string, id: number): Promise<Hold> => {
  const h = await readCall<Record<string, unknown>>(vaultId, 'hold', [scU32(id)]);
  return {
    id: Number(h.id), to: String(h.to), amount: BigInt(h.amount as bigint),
    created: BigInt(h.created as bigint), unlock_at: BigInt(h.unlock_at as bigint),
    status: typeof h.status === 'number' ? h.status : HOLD_STATUS.indexOf(String(h.status)),
  };
};
export const getTokenBalance = (address: string) =>
  readCall<bigint>(NATIVE_SAC, 'balance', [scAddr(address)]).then(BigInt).catch(() => 0n);


export type RecipientCheck =
  | { status: 'empty'; address?: undefined }
  | { status: 'checking' | 'invalid' | 'missing' | 'exists' | 'contract' | 'unknown'; address: string };

/**
 * Native SAC transfers to a never-funded G-account fail inside the token
 * contract. Check first so the app can explain and block before signing.
 * Contract (C...) recipients are not blocked: they do not need a funded
 * classic account to receive a SAC balance.
 */
export async function checkRecipient(address: string): Promise<RecipientCheck> {
  const value = address.trim();
  if (!value) return { status: 'empty' };
  if (StrKey.isValidContract(value)) return { status: 'contract', address: value };
  if (!StrKey.isValidEd25519PublicKey(value)) return { status: 'invalid', address: value };
  try {
    await server.getAccount(value);
    return { status: 'exists', address: value };
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    if (/account not found/i.test(text)) return { status: 'missing', address: value };
    return { status: 'unknown', address: value };
  }
}

export interface VaultEvent { type: string; ledger: number; txHash: string; at: number; data: Record<string, unknown>; holdId?: number }
export async function getEvents(vaultId: string, limit = 30): Promise<VaultEvent[]> {
  const latest = await server.getLatestLedger();
  // ~2 days of ledgers; paginate because a too-old start returns an
  // empty first page with a cursor instead of the events themselves.
  let cursor: string | undefined;
  const all = [];
  for (let page = 0; page < 6; page++) {
    const res = await server.getEvents({
      ...(cursor ? { cursor } : { startLedger: Math.max(1, latest.sequence - 40_000) }),
      filters: [{ type: 'contract', contractIds: [vaultId] }],
      limit: 200,
    } as Parameters<typeof server.getEvents>[0]);
    all.push(...res.events);
    if (!res.cursor || res.cursor === cursor) break;
    cursor = res.cursor;
  }
  return all.map((e) => {
    const topics = e.topic.map((t) => scValToNative(t));
    const data = scValToNative(e.value) as Record<string, unknown>;
    return {
      type: String(topics[0]), holdId: topics[1] !== undefined ? Number(topics[1]) : undefined,
      ledger: e.ledger, txHash: e.txHash,
      at: Math.floor(new Date(e.ledgerClosedAt).getTime() / 1000),
      data: typeof data === 'object' && data ? data : { value: data },
    };
  }).reverse().slice(0, limit);
}

// --- writes -----------------------------------------------------------------
async function signAuthEntries(entries: xdr.SorobanAuthorizationEntry[], expiration?: number): Promise<string[]> {
  const state = loadState();
  const latest = await server.getLatestLedger();
  const out: string[] = [];
  for (const entry of entries) {
    const creds = entry.credentials;
    if (creds.type !== 'sorobanCredentialsAddress' && creds.type !== 'sorobanCredentialsAddressV2') { out.push(entry.toXdr('base64')); continue; }
    const addrCreds = creds.type === 'sorobanCredentialsAddress' ? creds.address : creds.addressV2;
    const addr = Address.fromScAddress(addrCreds.address).toString();
    if (state.mode === 'passkey' && addr === state.owner) {
      // Kit connection is in-memory only; after a reload it must be
      // restored (silently from the stored session when possible) or
      // signAuthEntry throws WalletNotConnectedError. Central here so
      // every passkey signing path is covered: deposit, spend, request,
      // cancel, execute, guardian cancel, lockdown, init.
      await ensurePasskeyConnected(state.owner, state.credentialId);
      // One rule id per auth context in the invocation tree (deposit has
      // two: vault.deposit + nested SAC transfer). Flat [0] traps #3014.
      const countContexts = (inv: { subInvocations: unknown[] }): number =>
        1 + (inv.subInvocations as { subInvocations: unknown[] }[]).reduce((n, sub) => n + countContexts(sub), 0);
      const contextRuleIds = Array(countContexts(entry.rootInvocation as never)).fill(0);
      const signed = await getKit().signAuthEntry(entry, { contextRuleIds, ...(expiration ? { expiration } : {}) });
      out.push(typeof signed === 'string' ? signed : signed.toXdr('base64'));
    } else if (state.demoSecret && Keypair.fromSecret(state.demoSecret).publicKey() === addr) {
      const signed = await authorizeEntry(entry, Keypair.fromSecret(state.demoSecret), expiration ?? latest.sequence + 720, NETWORK_PASSPHRASE);
      out.push(signed.toXdr('base64'));
    } else if (state.decoy && Keypair.fromSecret(state.decoy.secret).publicKey() === addr) {
      const signed = await authorizeEntry(entry, Keypair.fromSecret(state.decoy.secret), latest.sequence + 720, NETWORK_PASSPHRASE);
      out.push(signed.toXdr('base64'));
    } else {
      throw new Error(`This device cannot sign for ${addr.slice(0, 8)}… Connect that wallet first.`);
    }
  }
  return out;
}

export async function submitFunc(func: string, auth: string[]): Promise<{ hash: string; ledger?: number; returnValue?: unknown }> {
  const r = await fetch('/api/submit', {
    method: 'POST', headers: { 'content-type': 'application/json' }, keepalive: true,
    body: JSON.stringify({ func, auth }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.hash) throw new Error(friendlyError(j.error || `Submission failed (${r.status})`));
  return j;
}

/** Invoke a vault (or any contract) method with owner/guardian auth as needed. */
export async function invoke(contractId: string, method: string, args: xdr.ScVal[] = []) {
  const sim = await simulateCall(contractId, method, args);
  const authEntries = sim.result?.auth ?? [];
  const auth = await signAuthEntries(authEntries);
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({
    contractAddress: new Address(contractId).toScAddress(), functionName: method, args,
  })).toXdr('base64');
  return submitFunc(func, auth);
}

export async function deployVault(): Promise<string> {
  const sponsor = await sponsorAddress();
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const op = Operation.createCustomContract({ address: new Address(sponsor), wasmHash: Buffer.from(VAULT_WASM_HASH, 'hex'), salt: Buffer.from(salt) });
  // Derive the contract id the same way the network does.
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
    networkId: Buffer.from(await sha256Bytes(new TextEncoder().encode(NETWORK_PASSPHRASE))),
    contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({
      address: new Address(sponsor).toScAddress(), salt: Buffer.from(salt),
    })),
  }));
  const { hash, StrKey } = await import('@stellar/stellar-sdk');
  const vaultId = StrKey.encodeContract(hash(preimage.toXdr()));
  const func = (op as unknown as { body: { invokeHostFunctionOp: { hostFunction: xdr.HostFunction } } }).body.invokeHostFunctionOp.hostFunction.toXdr('base64');
  await submitFunc(func, []);
  return vaultId;
}
async function sha256Bytes(data: Uint8Array) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data as BufferSource));
}

export const vaultArgs = { scAddr, scI128, scU64, scU32, scBytes };
export { DEMO_VAULT_ID };

const ERRORS: Record<number, string> = {
  1: 'This vault is already set up.', 2: 'This vault is not set up yet.',
  3: 'Enter an amount above zero.', 4: 'That is over today’s spending limit.',
  5: 'The vault is locked down. Only the vault key can move money now.',
  6: 'That hold does not exist.', 7: 'That hold is no longer pending.',
  8: 'That hold has not unlocked yet.', 9: 'Only the owner or a guardian can cancel.',
  10: 'Vault-key signature is out of date. Try again.', 11: 'At most 3 guardians.',
  12: 'That guardian is already listed.', 13: 'Check the setup values and try again.',
};
export function friendlyError(raw: unknown): string {
  const s = raw instanceof Error && raw.name !== 'Error' ? `${raw.name}: ${raw.message}`
    : raw instanceof Error ? raw.message : String(raw ?? '');
  const m = s.match(/Error\(Contract, #(\d+)\)/);
  if (m && ERRORS[Number(m[1])]) return ERRORS[Number(m[1])];
  if (/NotAllowedError|AbortError|user.*cancel|dismiss/i.test(s)) return 'Passkey prompt was dismissed. Try again and approve the fingerprint prompt.';
  if (/WalletNotConnectedError|wallet not connected/i.test(s)) return 'Your passkey wallet was not connected on this device. Refresh the page and try again, approve the fingerprint prompt if one appears.';
  if (/WalletProvenanceError|provenance|indexer|birth claim/i.test(s)) return 'Your passkey wallet was created, but connecting it is taking longer than usual. Tap Continue with my passkey wallet to retry, do not create a new one.';
  if (/CredentialNotFoundError|credential.*not found|contract not found on-chain|may not have been deployed/i.test(s)) return 'No passkey for this wallet was found on this device. Open Vaultline on the phone where you created the wallet.';
  if (/WalletOwnershipError|ownership/i.test(s)) return 'This device could not prove it owns that passkey wallet. Try again and approve the fingerprint prompt.';
  if (/WalletAmbiguousError/i.test(s)) return 'More than one passkey wallet matched. Try again and pick the Vaultline passkey when prompted.';
  if (/SessionError|session.*expired/i.test(s)) return 'Your wallet session expired. Try again and approve the fingerprint prompt to reconnect.';
  if (/WebAuthnError|webauthn|authenticator/i.test(s)) return 'The passkey prompt failed on this device. Try again, or open Vaultline in your phone browser.';
  if (/SignerNotFoundError|PolicyNotFoundError/i.test(s)) return 'This wallet is not set up to sign that action yet. Refresh and try again.';
  if (/ml_dsa|signature.*(invalid|verification)|verify.*signature/i.test(s)) return 'That vault key does not match this vault. Check you scanned or uploaded the right vault key and try again.';
  // Never surface a raw kit/library error class to the user.
  if (/^[A-Za-z]+Error:/.test(s)) return 'Something went wrong talking to your wallet. Refresh the page and try again.';
  return s.slice(0, 300) || 'Something went wrong.';
}

// --- duress lockdown: pre-armed, silent ------------------------------------
// Signing lockdown at duress time needs a passkey prompt in front of the
// robber; if it is dismissed, times out, or the tab is closed, the vault
// never locks (found in demo recording 2026-12-17: decoy opened,
// lockdown_until stayed 0). So the owner pre-signs the lockdown
// authorization while setting PINs in Settings, and the duress PIN only
// submits it. The signed entry is bound to lockdown(72h) on this vault,
// single-use by auth nonce, and expires after ~31 days; Settings shows
// when it needs re-arming. Worst case if extracted from the device:
// someone locks your vault, and the vault key lifts it.
export const LOCKDOWN_SECS = 72 * 3600;
const ARM_LEDGERS = 535_680; // ~31 days at 5s ledgers

export async function armLockdown(): Promise<boolean> {
  const state = loadState();
  if (!state.vaultId || !state.owner) return false;
  const args = [scU64(LOCKDOWN_SECS)];
  const sim = await simulateCall(state.vaultId, 'lockdown', args);
  const latest = await server.getLatestLedger();
  const expiresLedger = latest.sequence + ARM_LEDGERS;
  const auth = await signAuthEntries(sim.result?.auth ?? [], expiresLedger);
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({
    contractAddress: new Address(state.vaultId).toScAddress(), functionName: 'lockdown', args,
  })).toXdr('base64');
  saveState({ lockdownArm: { vaultId: state.vaultId, func, auth, expiresLedger } });
  return true;
}

export async function lockdownArmStatus(): Promise<'armed' | 'missing' | 'expiring'> {
  const state = loadState();
  if (!state.lockdownArm || state.lockdownArm.vaultId !== state.vaultId) return 'missing';
  try {
    const latest = await server.getLatestLedger();
    // Re-arm with a week to spare so it never lapses unnoticed.
    return state.lockdownArm.expiresLedger - latest.sequence < 120_960 ? 'expiring' : 'armed';
  } catch { return 'armed'; }
}

/** Fire the duress lockdown: pre-armed submit first, live signing as fallback. */
export async function fireLockdown(): Promise<void> {
  const state = loadState();
  if (!state.vaultId || !state.owner) return;
  const arm = state.lockdownArm;
  if (arm && arm.vaultId === state.vaultId) {
    // Retry the pre-armed submit before giving up on it: a transient
    // sponsor/network failure must not silently drop the silent path and
    // fall through to a fingerprint prompt in front of a robber. The auth
    // nonce is consumed only when a transaction lands, so retry is safe.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await submitFunc(arm.func, arm.auth);
        saveState({ lockdownArm: undefined });
        return;
      } catch {
        if (attempt < 2) await new Promise((r) => setTimeout(r, 3000));
      }
    }
    saveState({ lockdownArm: undefined }); /* stale/used: fall through */
  }
  await invoke(state.vaultId, 'lockdown', [scU64(LOCKDOWN_SECS)]);
}
