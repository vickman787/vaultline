// Server-only sponsor. Testnet only. The sponsor pays fees and is the
// transaction source; it holds no user funds and cannot authorize vault
// actions (owner/guardian/PQ checks happen in the contract).
//
// Sponsor policy (Fix 1): being the transaction source means the sponsor's
// envelope signature also satisfies any source-account authorization entry,
// so an unrestricted submit route lets a stranger move the sponsor's XLM
// (confirmed locally with scripts/probe-sponsor.mjs before this policy).
// submitSponsored therefore only sponsors:
//   - invokes of contracts whose wasm hash is an allowed Vaultline vault
//   - native-SAC transfers from an address other than the sponsor (decoy
//     sweeps/sends; that address signs for itself)
//   - createContract/createContractV2 of an allowed wasm (vault or smart
//     account)
// and rejects source-account auth entries except the sponsor authorizing
// its own deploy of an allowed wasm. The FINAL auth (after
// assembleTransaction fills simulated entries) is checked, not just the
// caller-supplied auth.
import { Address, BASE_FEE, Keypair, Operation, TransactionBuilder, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import { ACCOUNT_WASM_HASH, ACCOUNT_WASM_HASH_LEGACY, NATIVE_SAC, NETWORK_PASSPHRASE, RPC_URL, VAULT_WASM_HASH } from './config';

// Every vault wasm this app may sponsor (current + older vaults still in
// use). Set ALLOWED_VAULT_WASM_HASHES="hash1,hash2" in Vercel env when the
// vault wasm changes, so vaults people already made keep working.
const VAULT_HASHES = new Set(
  [VAULT_WASM_HASH, ...(process.env.ALLOWED_VAULT_WASM_HASHES || '').split(',')]
    .map((h) => h.trim().toLowerCase()).filter(Boolean),
);
const DEPLOYABLE_HASHES = new Set(
  [...VAULT_HASHES, ACCOUNT_WASM_HASH, ACCOUNT_WASM_HASH_LEGACY].map((h) => h.toLowerCase()),
);
const MAX_RESOURCE_FEE = 20_000_000n; // 2 XLM in stroops; vault init ≈ 0.15 XLM

export class PolicyError extends Error {}

// Only real hashes are cached. A miss can be RPC lag right after a vault
// deploy (init is the very next call); caching that null would 403 every
// later call to the new vault for the life of this server instance.
const wasmCache = new Map<string, string>();
async function contractWasmHash(contractId: string): Promise<string | null> {
  const cached = wasmCache.get(contractId);
  if (cached) return cached;
  const key = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: new Address(contractId).toScAddress(),
    key: xdr.ScVal.scvLedgerKeyContractInstance(),
    durability: xdr.ContractDataDurability.persistent,
  }));
  const res = await serverRpc.getLedgerEntries(key);
  let hash: string | null = null;
  const entry = res.entries[0];
  if (entry && entry.val.type === 'contractData' && entry.val.contractData.val.type === 'scvContractInstance') {
    const exe = entry.val.contractData.val.instance.executable;
    if (exe.type === 'contractExecutableWasm') hash = exe.wasmHash.toString().toLowerCase();
  }
  if (hash) wasmCache.set(contractId, hash); // never cache a miss
  return hash;
}

/** Returns true if the sponsor may authorize this call (only its own deploys). */
async function checkPolicy(func: xdr.HostFunction, sponsor: string): Promise<boolean> {
  if (func.type === 'hostFunctionTypeInvokeContract') {
    const args = func.invokeContract;
    const id = Address.fromScAddress(args.contractAddress).toString();
    if (id === NATIVE_SAC) {
      if (args.functionName.toString() !== 'transfer' || args.args.length !== 3) {
        throw new PolicyError('Only token transfers are sponsored');
      }
      if (Address.fromScVal(args.args[0]).toString() === sponsor) {
        throw new PolicyError('The sponsor cannot send funds');
      }
      return false;
    }
    const hash = await contractWasmHash(id);
    if (!hash || !VAULT_HASHES.has(hash)) {
      throw new PolicyError('Only Vaultline vault contracts are sponsored');
    }
    return false;
  }
  if (func.type === 'hostFunctionTypeCreateContract' || func.type === 'hostFunctionTypeCreateContractV2') {
    const args = func.type === 'hostFunctionTypeCreateContractV2' ? func.createContractV2 : func.createContract;
    const exe = args.executable;
    if (exe.type !== 'contractExecutableWasm') throw new PolicyError('Only wasm deploys are sponsored');
    if (!DEPLOYABLE_HASHES.has(exe.wasmHash.toString().toLowerCase())) throw new PolicyError('Unknown wasm');
    const pre = args.contractIdPreimage;
    if (pre.type !== 'contractIdPreimageFromAddress') throw new PolicyError('Unsupported deploy');
    return Address.fromScAddress(pre.fromAddress.address).toString() === sponsor;
  }
  throw new PolicyError('Host function not sponsored');
}

/**
 * The sponsor's signature may only authorize its own top-level deploy of an
 * allowed wasm. Any other source-account entry would spend the sponsor's
 * authority (e.g. a SAC transfer out of the sponsor). Address credentials
 * naming the sponsor are rejected too: no legitimate flow needs them.
 */
function assertNoSponsorAuth(auth: xdr.SorobanAuthorizationEntry[], sponsor: string, sponsorMayDeploy: boolean) {
  for (const entry of auth) {
    const creds = entry.credentials;
    if (creds.type === 'sorobanCredentialsAddress' || creds.type === 'sorobanCredentialsAddressV2') {
      const addrCreds = creds.type === 'sorobanCredentialsAddress' ? creds.address : creds.addressV2;
      if (Address.fromScAddress(addrCreds.address).toString() === sponsor) {
        throw new PolicyError('Request would spend the sponsor’s authority');
      }
      continue;
    }
    if (creds.type !== 'sorobanCredentialsSourceAccount') continue;
    const fn = entry.rootInvocation.function.type;
    const isDeploy = fn === 'sorobanAuthorizedFunctionTypeCreateContractHostFn'
      || fn === 'sorobanAuthorizedFunctionTypeCreateContractV2HostFn';
    if (!sponsorMayDeploy || !isDeploy || entry.rootInvocation.subInvocations.length > 0) {
      throw new PolicyError('Request would spend the sponsor’s authority');
    }
  }
}

export const serverRpc = new rpc.Server(RPC_URL);
let sponsor: Keypair | null = null;
export function getSponsor(): Keypair {
  if (!sponsor) {
    const secret = process.env.SPONSOR_SECRET;
    if (!secret) throw new Error('SPONSOR_SECRET is not set (see web/.env.example)');
    sponsor = Keypair.fromSecret(secret);
  }
  return sponsor;
}
const hits = new Map<string, number[]>();
export function rateLimit(req: Request, max = 30, windowMs = 60_000, bucket = 'default'): boolean {
  const ip = `${bucket}:${req.headers.get('x-forwarded-for')?.split(',')[0] || 'local'}`;
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < windowMs);
  arr.push(now); hits.set(ip, arr);
  return arr.length <= max;
}
// The sponsor is ONE account, so concurrent sponsored calls race its
// sequence number: without serialization most of a concurrent burst fails
// txBadSeq / TRY_AGAIN_LATER and then polls a hash that will never land
// (stress-purpose C14, 2026-12-23: 1/7 concurrent deposits landed, 92s
// wall). Serialize submissions in-process, and retry sequence contention
// (other server instances share the same sponsor) with a fresh account
// read and re-simulation. Auth entries stay valid across retries: their
// nonces are consumed only when a transaction actually lands.
let sponsorQueue: Promise<unknown> = Promise.resolve();
export function submitSponsored(funcB64: string, authB64: string[]) {
  const run = sponsorQueue.then(() => submitSponsoredOnce(funcB64, authB64));
  sponsorQueue = run.catch(() => undefined);
  return run;
}

// A FAILED inclusion is only worth retrying when re-simulation can
// plausibly change the outcome: footprint/resource budget invalidated
// by concurrent writes (stress-purpose C8, scecExceededLimit). Auth and
// contract failures are permanent for this envelope: simulation does
// not verify signatures, so an invalid-auth call simulates clean,
// lands FAILED, and retrying it only amplifies sponsor fees and blocks
// the serialized queue (security regression R38, 2026-12-28: one
// request consumed 10 sponsor transactions and 101s). Unknown FAILED
// results are not retried either; sequence/drop contention above is
// the retryable path because those envelopes never landed.
const MAX_FAILED_RETRIES = 2;
function failedRetryable(got: rpc.Api.GetFailedTransactionResponse): boolean {
  let detail = '';
  try {
    detail = JSON.stringify(rpc.inspectDiagnosticEvents(got), (_k, v) =>
      typeof v === 'bigint' ? v.toString() : v);
  } catch { detail = ''; }
  if (/auth|unauthori[sz]ed|signature|require_auth|Error\(Contract|InvalidInput|Crypto/i.test(detail)) {
    return false;
  }
  return /scecExceededLimit|ExceededLimit|resource|footprint|write bytes|read bytes|instruction|budget|archived/i.test(detail);
}

async function submitSponsoredOnce(funcB64: string, authB64: string[]) {
  const sponsorKp = getSponsor();
  const sponsor = sponsorKp.publicKey();
  const func = xdr.HostFunction.fromXdr(funcB64, 'base64');
  const auth = authB64.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64'));
  const sponsorMayDeploy = await checkPolicy(func, sponsor);
  assertNoSponsorAuth(auth, sponsor, sponsorMayDeploy);
  let failedRetries = 0;
  for (let attempt = 0; attempt < 10; attempt++) {
    const account = await serverRpc.getAccount(sponsor);
    const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
      .addOperation(Operation.invokeHostFunction({ func, auth }))
      .setTimeout(120).build();
    const sim = await serverRpc.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
    if (BigInt(sim.minResourceFee) > MAX_RESOURCE_FEE) {
      throw new PolicyError('Transaction too expensive to sponsor');
    }
    const prepared = rpc.assembleTransaction(tx, sim).build();
    // Check the FINAL auth: assembleTransaction fills in simulated entries
    // when the caller supplied none, which is exactly how the drain worked.
    const op = prepared.operations[0] as Operation.InvokeHostFunction;
    assertNoSponsorAuth(op.auth ?? [], sponsor, sponsorMayDeploy);
    prepared.sign(sponsorKp);
    const sent = await serverRpc.sendTransaction(prepared);
    if (sent.status === 'ERROR' || sent.status === 'TRY_AGAIN_LATER') {
      const detail = sent.status === 'ERROR' ? JSON.stringify(sent.errorResult) : 'TRY_AGAIN_LATER';
      if (/tx_?bad_?seq|TRY_AGAIN_LATER/i.test(detail) && attempt < 9) {
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1) + Math.random() * 2000));
        continue;
      }
      throw new Error(`send failed: ${detail}`);
    }
    let retryAfterFailure = false;
    for (let i = 0; i < 45; i++) {
      const got = await serverRpc.getTransaction(sent.hash);
      if (got.status === 'SUCCESS') {
        return { hash: sent.hash, ledger: got.ledger, returnValue: got.returnValue ? jsonSafe(scValToNative(got.returnValue)) : undefined };
      }
      if (got.status === 'FAILED') {
        // Concurrent vault writes can invalidate the simulated footprint /
        // resource budget between simulation and inclusion (stress-purpose
        // C8: lockdown write bytes 2732 > simulated 2632 after racing
        // requests grew instance storage). Only that class is retried,
        // capped at MAX_FAILED_RETRIES, with re-simulation; auth nonces
        // are only consumed on success, so it stays safe. Permanent
        // failures (invalid auth, contract errors) surface immediately
        // after exactly one landed transaction.
        if (failedRetries < MAX_FAILED_RETRIES && failedRetryable(got)) {
          failedRetries++;
          retryAfterFailure = true; break;
        }
        throw new Error(`Transaction ${sent.hash} failed on-chain`);
      }
      // Cross-instance contention can accept a transaction as PENDING and
      // then drop it for txBadSeq once a sibling instance lands first
      // (live C14 rerun: 4/7, three hashes polled the full 90s). If the
      // sponsor sequence has moved past ours and our hash is still not
      // found, this envelope can never land: stop polling and retry with
      // a fresh sequence instead of timing out.
      if (got.status === 'NOT_FOUND' && i >= 7 && i % 3 === 1 && attempt < 9) {
        const now = await serverRpc.getAccount(sponsor).catch(() => null);
        if (now && BigInt(now.sequenceNumber()) > BigInt(prepared.sequence)) {
          retryAfterFailure = true; break;
        }
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    if (retryAfterFailure) {
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1) + Math.random() * 2000));
      continue;
    }
    throw new Error(`Transaction ${sent.hash} not confirmed in time`);
  }
  throw new Error('send failed: sponsor sequence contention, retries exhausted');
}
const jsonSafe = (v: unknown): unknown =>
  typeof v === 'bigint' ? v.toString() : Array.isArray(v) ? v.map(jsonSafe)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, jsonSafe(x)])) : v;

/**
 * Find the creation transaction for a smart-account wallet our sponsor
 * deployed, by scanning recent sponsor transactions for a CreateContractV2
 * whose derived contract id matches. Used to recover wallet-birth facts
 * (hash + ledger) on devices where they were never recorded locally.
 */
export async function findWalletBirth(contractId: string): Promise<{ hash: string; ledger: number } | null> {
  const { Address, StrKey, hash: sha256 } = await import('@stellar/stellar-sdk');
  const sponsor = getSponsor().publicKey();
  let url: string | null =
    `https://horizon-testnet.stellar.org/accounts/${sponsor}/transactions?order=desc&limit=100`;
  for (let page = 0; page < 5 && url; page++) {
    const r: Response = await fetch(url);
    if (!r.ok) return null;
    const j: any = await r.json();
    const records: any[] = j?._embedded?.records || [];
    for (const rec of records) {
      if (!rec.successful || !rec.envelope_xdr) continue;
      let env: any;
      try { env = xdr.TransactionEnvelope.fromXDR(rec.envelope_xdr, 'base64'); } catch { continue; }
      for (const op of env?.v1?.tx?.operations || []) {
        const func = op?.body?.invokeHostFunctionOp?.hostFunction;
        const pre = func?.createContractV2?.contractIdPreimage?.fromAddress;
        if (!pre?.address?.accountId?.ed25519?.value || !pre?.salt?.value) continue;
        const deployer = StrKey.encodeEd25519PublicKey(Buffer.from(pre.address.accountId.ed25519.value));
        const preimage = xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
          networkId: sha256(Buffer.from(NETWORK_PASSPHRASE)),
          contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
            new xdr.ContractIdPreimageFromAddress({
              address: new Address(deployer).toScAddress(),
              salt: Buffer.from(pre.salt.value),
            })),
        }));
        if (StrKey.encodeContract(sha256(preimage.toXdr())) === contractId) {
          return { hash: rec.hash, ledger: rec.ledger };
        }
      }
    }
    url = records.length ? (j?._links?.next?.href || null) : null;
  }
  return null;
}
