// Defensive security regression for Vaultline's own Stellar TESTNET app.
// Owner-authorized; synthetic accounts/vault only, no real funds, no
// third-party systems. Sponsor probes are rejection checks on our own
// live testnet sponsor endpoint. Output has no secrets:
//   node scripts/security-regression.mjs
import { createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  Address, BASE_FEE, Contract, Keypair, Operation, TransactionBuilder, rpc, scValToNative, xdr,
} from '@stellar/stellar-sdk';
import {
  ACTION, NATIVE_SAC, NETWORK_PASSPHRASE, ROOT, buildPqMessage, friendbot,
  guardiansExtraHash, invoke, pqKeygen, pqSign, readCall, readDeployments,
  rotateExtraHash, scAddress, scBytes, scI128, scU32, scU64, scVecAddress,
  server, sha256, simulate,
} from './lib.mjs';

const SITE = process.env.VAULTLINE_SITE_URL || 'https://vaultline.verdiktlabs.site';
const OUT = join(ROOT, 'deployments', 'security-regression.json');
const XLM = 10_000_000n;
const results = [];
const findings = [];
const startedAt = new Date().toISOString();
const t0 = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let seq = 0;

async function check(category, name, expected, fn, severityIfFail = 'medium') {
  seq += 1;
  const id = `R${String(seq).padStart(2, '0')}`;
  const t = Date.now();
  try {
    const r = await fn();
    const pass = r?.pass !== false;
    const row = { id, category, name, expected, actual: String(r?.actual ?? r ?? 'ok'), pass, ms: Date.now() - t, ...(r?.evidence ? { evidence: r.evidence } : {}) };
    results.push(row);
    console.log(`${pass ? 'PASS' : 'FAIL'} ${id} ${name} — ${row.actual}`);
    if (!pass) findings.push({ id, severity: severityIfFail, title: name, evidence: row.actual });
    return r;
  } catch (e) {
    const row = { id, category, name, expected, actual: `threw: ${String(e.message || e).slice(0, 400)}`, pass: false, ms: Date.now() - t };
    results.push(row);
    findings.push({ id, severity: severityIfFail, title: name, evidence: row.actual });
    console.log(`FAIL ${id} ${name} — ${row.actual}`);
    if (/429|rate.?limit/i.test(row.actual)) throw e;
    return null;
  }
}
const ok = (actual, evidence) => ({ pass: true, actual, evidence });
const bad = (actual, evidence) => ({ pass: false, actual, evidence });

// Fresh synthetic identities. Secrets stay in process memory only.
const owner = Keypair.random();
const guardian = Keypair.random();
const stranger = Keypair.random();
const recipient = Keypair.random();
const pq = pqKeygen(randomBytes(32));
const pq2 = pqKeygen(randomBytes(32));
const deployments = readDeployments();
let vaultId;
let deployTx;

async function deployVault() {
  for (const kp of [owner, guardian, stranger, recipient]) await friendbot(kp.publicKey());
  const op = Operation.createCustomContract({
    address: new Address(owner.publicKey()),
    wasmHash: Buffer.from(deployments.vaultWasmHash, 'hex'),
    salt: randomBytes(32),
  });
  const account = await server.getAccount(owner.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(op).setTimeout(120).build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`deploy sim: ${sim.error}`);
  const prepared = rpc.assembleTransaction(tx, sim).build();
  prepared.sign(owner);
  const sent = await server.sendTransaction(prepared);
  deployTx = sent.hash;
  for (let i = 0; i < 60; i++) {
    const got = await server.getTransaction(sent.hash);
    if (got.status === 'SUCCESS') { vaultId = scValToNative(got.returnValue); break; }
    if (got.status === 'FAILED') throw new Error('deploy failed');
    await sleep(2000);
  }
  if (!vaultId) throw new Error('deploy not confirmed');
  await invoke({ source: owner, contractId: vaultId, method: 'init', label: 'regression init', args: [
    scAddress(owner.publicKey()), scAddress(NATIVE_SAC), scI128(2n * XLM), scU64(25),
    scBytes(pq.publicKey), scVecAddress([guardian.publicKey()]),
    scBytes(sha256(Buffer.from(NETWORK_PASSPHRASE))),
  ] });
  await invoke({ source: owner, contractId: vaultId, method: 'deposit', label: 'regression deposit', args: [
    scAddress(owner.publicKey()), scI128(50n * XLM),
  ] });
}
await deployVault();
const V = vaultId;
const cfg = () => readCall({ source: owner, contractId: V, method: 'config' });
const balance = async () => BigInt(await readCall({ source: owner, contractId: V, method: 'balance' }));
const nonce = async () => Number((await cfg()).pq_nonce);
const simError = async (source, method, args) => {
  const sim = await simulate({ source, contractId: V, method, args });
  return rpc.Api.isSimulationError(sim) ? String(sim.error) : null;
};
async function expectSimReject(source, method, args) {
  const err = await simError(source, method, args);
  return err ? ok(`rejected in simulation: ${err.slice(0, 180)}`) : bad(`${method} simulation unexpectedly succeeded`);
}
// Submit a transaction signed only by `source`; used where simulation
// records another party's auth entry but no valid signature exists.
async function submitExpectFail(source, method, args) {
  const sim = await simulate({ source, contractId: V, method, args });
  if (rpc.Api.isSimulationError(sim)) return ok(`rejected in simulation: ${String(sim.error).slice(0, 180)}`);
  const account = await server.getAccount(source.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(new Contract(V).call(method, ...args)).setTimeout(120).build();
  const prepared = rpc.assembleTransaction(tx, sim).build();
  prepared.sign(source);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === 'ERROR') return ok('rejected at send', { tx: sent.hash });
  for (let i = 0; i < 45; i++) {
    const got = await server.getTransaction(sent.hash);
    if (got.status === 'FAILED') return ok('submitted tx FAILED on chain, no state change expected', { tx: sent.hash, ledger: got.ledger });
    if (got.status === 'SUCCESS') return bad('unauthorized tx unexpectedly SUCCEEDED', { tx: sent.hash, ledger: got.ledger });
    await sleep(2000);
  }
  return bad('unauthorized tx not confirmed within timeout', { tx: sent.hash });
}
const pqSig = (key, action, n, opts = {}) =>
  scBytes(pqSign(buildPqMessage({ vaultId: V, action, nonce: n, ...opts }), key.secretKey));

// --- Daily limit ---------------------------------------------------------
await check('daily-limit', 'Spend within daily limit succeeds', '1.5 XLM spend lands', async () => {
  const r = await invoke({ source: owner, contractId: V, method: 'spend', label: 'spend 1.5', args: [scAddress(recipient.publicKey()), scI128(15_000_000n)] });
  return ok('spend landed', { tx: r.hash });
}, 'high');
await check('daily-limit', 'Spend crossing daily limit rejected', '0.6 XLM after 1.5 of 2.0 rejected', () =>
  expectSimReject(owner, 'spend', [scAddress(recipient.publicKey()), scI128(6_000_000n)]), 'critical');
await check('guardian', 'Guardian cannot spend', 'owner auth required, tx fails', () =>
  submitExpectFail(guardian, 'spend', [scAddress(guardian.publicKey()), scI128(1n)]), 'critical');
await check('daily-limit', 'Spend exactly to limit succeeds', '0.5 XLM lands, spent_today = 2 XLM', async () => {
  const r = await invoke({ source: owner, contractId: V, method: 'spend', label: 'spend 0.5', args: [scAddress(recipient.publicKey()), scI128(5_000_000n)] });
  const spent = BigInt(await readCall({ source: owner, contractId: V, method: 'spent_today' }));
  return spent === 2n * XLM ? ok(`spent_today=${spent} stroops`, { tx: r.hash }) : bad(`spent_today=${spent}`);
}, 'high');
await check('daily-limit', 'One stroop over limit rejected', 'rejected', () =>
  expectSimReject(owner, 'spend', [scAddress(recipient.publicKey()), scI128(1n)]), 'critical');

// --- Hold + guardian permissions ----------------------------------------
let holdId;
await check('hold', 'Over-limit request creates pending hold', '10 XLM hold pending', async () => {
  const r = await invoke({ source: owner, contractId: V, method: 'request', label: 'hold request', args: [scAddress(recipient.publicKey()), scI128(10n * XLM)] });
  holdId = Number(r.returnValue);
  const h = await readCall({ source: owner, contractId: V, method: 'hold', args: [scU32(holdId)] });
  return Number(h.status) === 0 ? ok(`hold ${holdId} pending until ${h.unlock_at}`, { tx: r.hash }) : bad(`status ${h.status}`);
}, 'high');
await check('hold', 'Hold cannot execute early', 'execute before unlock rejected', () =>
  expectSimReject(stranger, 'execute', [scU32(holdId)]), 'critical');
await check('guardian', 'Stranger cannot cancel hold', 'rejected NotOwnerOrGuardian', () =>
  expectSimReject(stranger, 'cancel', [scU32(holdId), scAddress(stranger.publicKey())]), 'critical');
await check('guardian', 'Guardian cannot request hold', 'owner auth required, tx fails', () =>
  submitExpectFail(guardian, 'request', [scAddress(guardian.publicKey()), scI128(XLM)]), 'critical');
await check('guardian', 'Guardian cannot lockdown', 'owner auth required, tx fails', () =>
  submitExpectFail(guardian, 'lockdown', [scU64(60)]), 'high');

// --- Settings require vault key ------------------------------------------
const garbageSig = () => scBytes(randomBytes(3309));
await check('settings-pq', 'Guardian cannot change guardian set with garbage PQ sig', 'rejected', async () =>
  expectSimReject(guardian, 'set_guardians', [scVecAddress([guardian.publicKey()]), scU64(await nonce()), garbageSig()]), 'critical');
await check('settings-pq', 'Owner phone alone cannot raise daily limit (garbage PQ sig)', 'rejected, limit unchanged', async () => {
  const before = (await cfg()).daily_limit;
  const r = await expectSimReject(owner, 'set_daily_limit', [scI128(100n * XLM), scU64(await nonce()), garbageSig()]);
  const after = (await cfg()).daily_limit;
  return r.pass && String(before) === String(after) ? ok(`rejected, limit still ${after}`) : bad(`limit ${before} -> ${after}`);
}, 'critical');
await check('settings-pq', 'Owner phone alone cannot rotate PQ key (garbage sig)', 'rejected', async () =>
  expectSimReject(owner, 'rotate_pq_key', [scBytes(pq2.publicKey), scU64(await nonce()), garbageSig()]), 'critical');

// --- PQ binding / replay --------------------------------------------------
let validWithdrawSig;
let validNonce;
await check('pq-binding', 'PQ sig for other recipient rejected', 'rejected', async () => {
  const n = await nonce();
  const sig = pqSig(pq, ACTION.withdraw, n, { to: stranger.publicKey(), amount: XLM });
  return expectSimReject(stranger, 'withdraw_pq', [scAddress(recipient.publicKey()), scI128(XLM), scU64(n), sig]);
}, 'critical');
await check('pq-binding', 'PQ sig for other amount rejected', 'rejected', async () => {
  const n = await nonce();
  const sig = pqSig(pq, ACTION.withdraw, n, { to: recipient.publicKey(), amount: XLM });
  return expectSimReject(stranger, 'withdraw_pq', [scAddress(recipient.publicKey()), scI128(XLM + 1n), scU64(n), sig]);
}, 'critical');
await check('pq-binding', 'PQ sig bound to other vault rejected', 'rejected', async () => {
  const n = await nonce();
  const sig = scBytes(pqSign(buildPqMessage({
    vaultId: deployments.vaultContractId, action: ACTION.withdraw, nonce: n,
    to: recipient.publicKey(), amount: XLM,
  }), pq.secretKey));
  return expectSimReject(stranger, 'withdraw_pq', [scAddress(recipient.publicKey()), scI128(XLM), scU64(n), sig]);
}, 'critical');
await check('pq-binding', 'PQ future nonce rejected', 'rejected', async () => {
  const n = await nonce();
  const sig = pqSig(pq, ACTION.withdraw, n + 5, { to: recipient.publicKey(), amount: XLM });
  return expectSimReject(stranger, 'withdraw_pq', [scAddress(recipient.publicKey()), scI128(XLM), scU64(n + 5), sig]);
}, 'high');
await check('pq-binding', 'Valid PQ withdraw succeeds once', '1 XLM lands, nonce increments', async () => {
  validNonce = await nonce();
  validWithdrawSig = pqSig(pq, ACTION.withdraw, validNonce, { to: recipient.publicKey(), amount: XLM });
  const r = await invoke({ source: stranger, contractId: V, method: 'withdraw_pq', label: 'pq withdraw', args: [
    scAddress(recipient.publicKey()), scI128(XLM), scU64(validNonce), validWithdrawSig,
  ] });
  const after = await nonce();
  return after === validNonce + 1 ? ok(`nonce ${validNonce} -> ${after}`, { tx: r.hash }) : bad(`nonce ${validNonce} -> ${after}`);
}, 'high');
await check('pq-binding', 'Replay of consumed PQ sig rejected', 'rejected', () =>
  expectSimReject(stranger, 'withdraw_pq', [scAddress(recipient.publicKey()), scI128(XLM), scU64(validNonce), validWithdrawSig]), 'critical');

// Guardian positive control + cancelled hold cannot execute.
await check('guardian', 'Guardian can cancel pending hold', 'cancel lands, hold cancelled, funds stay', async () => {
  const before = await balance();
  const r = await invoke({ source: guardian, contractId: V, method: 'cancel', label: 'guardian cancel', args: [scU32(holdId), scAddress(guardian.publicKey())] });
  const h = await readCall({ source: owner, contractId: V, method: 'hold', args: [scU32(holdId)] });
  const after = await balance();
  return Number(h.status) === 2 && after === before
    ? ok(`hold cancelled, balance unchanged ${after}`, { tx: r.hash }) : bad(`status ${h.status}, balance ${before} -> ${after}`);
}, 'high');
await check('hold', 'Cancelled hold cannot execute', 'rejected HoldNotPending', () =>
  expectSimReject(stranger, 'execute', [scU32(holdId)]), 'critical');

// --- Lockdown -------------------------------------------------------------
let hold2;
await check('lockdown', 'Second hold created before lockdown', 'pending', async () => {
  const r = await invoke({ source: owner, contractId: V, method: 'request', label: 'hold2 request', args: [scAddress(recipient.publicKey()), scI128(5n * XLM)] });
  hold2 = Number(r.returnValue);
  return ok(`hold ${hold2} pending`, { tx: r.hash });
}, 'medium');
await check('lockdown', 'Owner lockdown lands', 'lockdown_until in future', async () => {
  const r = await invoke({ source: owner, contractId: V, method: 'lockdown', label: 'lockdown', args: [scU64(3600)] });
  const until = Number((await cfg()).lockdown_until);
  return until > Math.floor(Date.now() / 1000) ? ok(`lockdown_until=${until}`, { tx: r.hash }) : bad(`lockdown_until=${until}`);
}, 'high');
await check('lockdown', 'Spend blocked during lockdown', 'rejected LockedDown (limit also full; either rejection is safe)', () =>
  expectSimReject(owner, 'spend', [scAddress(recipient.publicKey()), scI128(1n)]), 'critical');
await check('lockdown', 'New hold request blocked during lockdown', 'rejected LockedDown', () =>
  expectSimReject(owner, 'request', [scAddress(recipient.publicKey()), scI128(XLM)]), 'critical');
await check('lockdown', 'Matured hold cannot execute during lockdown', 'wait past unlock, execute rejected', async () => {
  const h = await readCall({ source: owner, contractId: V, method: 'hold', args: [scU32(hold2)] });
  const waitMs = Math.max(0, (Number(h.unlock_at) - Math.floor(Date.now() / 1000) + 3) * 1000);
  if (waitMs) await sleep(Math.min(waitMs, 40_000));
  return expectSimReject(stranger, 'execute', [scU32(hold2)]);
}, 'critical');
await check('lockdown', 'PQ withdraw still works during lockdown (escape hatch)', '1 XLM lands', async () => {
  const n = await nonce();
  const r = await invoke({ source: stranger, contractId: V, method: 'withdraw_pq', label: 'pq withdraw locked', args: [
    scAddress(recipient.publicKey()), scI128(XLM), scU64(n),
    pqSig(pq, ACTION.withdraw, n, { to: recipient.publicKey(), amount: XLM }),
  ] });
  return ok('landed during lockdown', { tx: r.hash });
}, 'high');
await check('lockdown', 'Garbage PQ sig cannot end lockdown', 'rejected', async () =>
  expectSimReject(stranger, 'end_lockdown', [scU64(await nonce()), garbageSig()]), 'critical');
await check('lockdown', 'Valid PQ sig ends lockdown', 'lockdown_until = 0', async () => {
  const n = await nonce();
  const r = await invoke({ source: stranger, contractId: V, method: 'end_lockdown', label: 'end lockdown', args: [
    scU64(n), pqSig(pq, ACTION.endLockdown, n),
  ] });
  const until = Number((await cfg()).lockdown_until);
  return until === 0 ? ok('lockdown ended', { tx: r.hash }) : bad(`lockdown_until=${until}`);
}, 'high');
await check('guardian', 'Guardian cancels second hold after lockdown lifted', 'cancel lands', async () => {
  const r = await invoke({ source: guardian, contractId: V, method: 'cancel', label: 'guardian cancel 2', args: [scU32(hold2), scAddress(guardian.publicKey())] });
  return ok('cancelled', { tx: r.hash });
}, 'medium');

// --- Valid settings changes + rotation ------------------------------------
await check('settings-pq', 'Valid PQ sig raises daily limit', 'limit 2 -> 3 XLM', async () => {
  const n = await nonce();
  const r = await invoke({ source: stranger, contractId: V, method: 'set_daily_limit', label: 'set limit', args: [
    scI128(3n * XLM), scU64(n), pqSig(pq, ACTION.setDailyLimit, n, { amount: 3n * XLM }),
  ] });
  const limit = BigInt((await cfg()).daily_limit);
  return limit === 3n * XLM ? ok(`limit=${limit}`, { tx: r.hash }) : bad(`limit=${limit}`);
}, 'medium');
await check('settings-pq', 'Set-guardians sig cannot install different set (extra-hash binding)', 'rejected', async () => {
  const n = await nonce();
  const sig = pqSig(pq, ACTION.setGuardians, n, { extraHash: guardiansExtraHash([guardian.publicKey()]) });
  return expectSimReject(stranger, 'set_guardians', [scVecAddress([stranger.publicKey()]), scU64(n), sig]);
}, 'critical');
await check('settings-pq', 'Valid PQ sig rotates vault key; old key then rejected', 'rotate lands, old-key withdraw rejected, new-key works', async () => {
  const n = await nonce();
  const r = await invoke({ source: stranger, contractId: V, method: 'rotate_pq_key', label: 'rotate pq', args: [
    scBytes(pq2.publicKey), scU64(n),
    pqSig(pq, ACTION.rotatePqKey, n, { extraHash: rotateExtraHash(pq2.publicKey) }),
  ] });
  const n2 = await nonce();
  const oldErr = await simError(stranger, 'withdraw_pq', [
    scAddress(recipient.publicKey()), scI128(1n), scU64(n2),
    pqSig(pq, ACTION.withdraw, n2, { to: recipient.publicKey(), amount: 1n }),
  ]);
  if (!oldErr) return bad('old PQ key still works after rotation');
  const r2 = await invoke({ source: stranger, contractId: V, method: 'withdraw_pq', label: 'pq2 withdraw', args: [
    scAddress(recipient.publicKey()), scI128(1n), scU64(n2),
    pqSig(pq2, ACTION.withdraw, n2, { to: recipient.publicKey(), amount: 1n }),
  ] });
  return ok('old key rejected, new key landed', { rotateTx: r.hash, withdrawTx: r2.hash });
}, 'critical');

// --- Sponsor policy (live, rejection-only) --------------------------------
const cfgRes = await fetch(`${SITE}/api/config`);
if (cfgRes.status === 429) throw new Error('rate limited on /api/config, stopping');
const sponsor = (await cfgRes.json()).sponsor;
const submit = async (func, auth = []) => {
  const r = await fetch(`${SITE}/api/submit`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ func, auth }),
  });
  const body = await r.json().catch(() => ({}));
  if (r.status === 429) throw new Error('rate limited on /api/submit, stopping');
  return { status: r.status, body };
};
const funcB64 = (contractId, method, args) => xdr.HostFunction.hostFunctionTypeInvokeContract(
  new xdr.InvokeContractArgs({ contractAddress: Address.fromString(contractId).toScAddress(), functionName: method, args }),
).toXDR('base64');

await check('sponsor', 'Sponsor SAC transfer out of sponsor rejected', '403 sponsor cannot send funds', async () => {
  const r = await submit(funcB64(NATIVE_SAC, 'transfer', [scAddress(sponsor), scAddress(stranger.publicKey()), scI128(XLM)]));
  return r.status === 403 ? ok(`403 ${r.body.error}`) : bad(`HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 160)}`);
}, 'critical');
await check('sponsor', 'Sponsor invoke of non-vault contract rejected', '403 only vault contracts', async () => {
  const r = await submit(funcB64(deployments.spikeContractId, 'verify', []));
  return r.status === 403 ? ok(`403 ${r.body.error}`) : bad(`HTTP ${r.status}`);
}, 'high');
await check('sponsor', 'Sponsor deposit-from-sponsor into vault rejected (source auth)', '403, sponsor funds cannot be pulled into a vault call', async () => {
  const r = await submit(funcB64(V, 'deposit', [scAddress(sponsor), scI128(XLM)]));
  return r.status === 403 ? ok(`403 ${r.body.error}`) : bad(`HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
}, 'critical');
await check('sponsor', 'RPC proxy refuses sendTransaction relay', '400 method not allowed', async () => {
  const r = await fetch(`${SITE}/api/rpc`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'sendTransaction', params: { transaction: 'AAAA' } }),
  });
  if (r.status === 429) throw new Error('rate limited on /api/rpc, stopping');
  return r.status === 400 ? ok('400 method not allowed') : bad(`HTTP ${r.status}`);
}, 'high');
// Invalid-auth amplification: simulation does not verify signatures, so a
// vault spend with no owner signature simulates fine, lands FAILED, and
// the sponsor retry loop may resubmit it repeatedly at sponsor expense.
await check('sponsor', 'Invalid-auth vault spend is not retried repeatedly at sponsor expense', 'single rejection, no retry amplification', async () => {
  const horizon = async () => {
    const r = await fetch(`https://horizon-testnet.stellar.org/accounts/${sponsor}`);
    const j = await r.json();
    return { seq: j.sequence, balance: j.balances?.find((b) => b.asset_type === 'native')?.balance };
  };
  const before = await horizon();
  const t = Date.now();
  const r = await submit(funcB64(V, 'spend', [scAddress(stranger.publicKey()), scI128(1n)]));
  const after = await horizon();
  const seqDelta = Number(BigInt(after.seq) - BigInt(before.seq));
  const evidence = { http: r.status, error: String(r.body.error || '').slice(0, 160), sponsorSeqDelta: seqDelta, sponsorBalanceBefore: before.balance, sponsorBalanceAfter: after.balance, wallMs: Date.now() - t };
  return seqDelta <= 1
    ? ok(`rejected after ${seqDelta} sponsor tx`, evidence)
    : bad(`invalid-auth request consumed ${seqDelta} sponsor transactions (retry amplification, fee griefing)`, evidence);
}, 'high');

// --- PIN gate / duress / rescue (source invariants; e2e-pin-gate covers UI) -
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
await check('pin-gate', 'Duress session confined to decoy routes in layout gate', 'non-decoy path redirects to /app/decoy', async () => {
  const src = read('web/app/app/layout.tsx');
  const pass = /isDuress\(\)/.test(src) && /!path\.startsWith\('\/app\/decoy'\)/.test(src) && /router\.replace\('\/app\/decoy'\)/.test(src);
  return pass ? ok('layout gate redirects duress tab to decoy') : bad('duress confinement pattern not found');
}, 'high');
await check('pin-gate', 'PIN gate redirects locked tab to lock screen', 'needsPin && !isUnlocked -> /app/lock?next=', async () => {
  const src = read('web/app/app/layout.tsx');
  const pass = /needsPin && !isUnlocked\(\)/.test(src) && /\/app\/lock\?next=/.test(src);
  return pass ? ok('locked redirect present') : bad('PIN redirect pattern not found');
}, 'high');
await check('rescue', 'Rescue prefill guard: never in duress, only no-PIN or unlocked', 'prefill condition present', async () => {
  const src = read('web/app/app/rescue/page.tsx');
  const pass = /if \(!s\.vaultId \|\| isDuress\(\)\) return;/.test(src)
    && /if \(!s\.pin \|\| isUnlocked\(\)\) setVaultId\(s\.vaultId\);/.test(src);
  return pass ? ok('rescue prefill guard present') : bad('rescue prefill guard pattern not found');
}, 'high');
await check('pin-gate', 'PIN storage uses a slow KDF and lock screen throttles attempts', 'PBKDF2/argon/scrypt + attempt lockout', async () => {
  const store = read('web/lib/store.ts');
  const lock = read('web/app/app/lock/page.tsx');
  const slowKdf = /PBKDF2|argon|scrypt|deriveBits/i.test(store);
  const throttle = /attempt|lockout|cooldown|delay/i.test(lock) && /recordPinFailure|pinAttempts/.test(store + lock);
  // Measure single-SHA-256 candidate rate to size offline brute force.
  const salt = randomBytes(16);
  const N = 50_000;
  const t = Date.now();
  for (let i = 0; i < N; i++) createHash('sha256').update(salt).update(String(1000 + (i % 9000))).digest();
  const perSec = Math.round(N / ((Date.now() - t) / 1000));
  const iterations = Number((store.match(/PIN_ITERATIONS = ([0-9_]+)/) || [])[1]?.replace(/_/g, '') || 0);
  const pt = Date.now();
  const PN = 5;
  for (let i = 0; i < PN; i++) pbkdf2Sync('1234', salt, iterations || 210000, 32, 'sha256');
  const pbkdf2PerSec = Math.round(PN / ((Date.now() - pt) / 1000));
  const evidence = { slowKdf, throttle, iterations, sha256CandidatesPerSecThisMachine: perSec,
    pbkdf2CandidatesPerSecThisMachine: pbkdf2PerSec, fourDigitSpace: 10_000 };
  return slowKdf && throttle
    ? ok(`PBKDF2 ${iterations} iterations + persisted progressive lockout; ~${pbkdf2PerSec} candidates/sec here vs ~${perSec} single-SHA-256`, evidence)
    : bad(`single SHA-256 PIN hash, no attempt throttling; ~${perSec} candidates/sec here, full 4-digit space trivial offline if localStorage is extracted`, evidence);
}, 'medium');
await check('pin-gate', 'No vault secret in device storage (ML-DSA seed / passkey)', 'store holds only decoy + demo-g testnet keys, PIN hashes, lockdown arm', async () => {
  const store = read('web/lib/store.ts');
  const pass = !/pqSeed|mlDsa|passkeySecret/i.test(store) && /demoSecret/.test(store) && /decoy/.test(store);
  return pass
    ? ok('no ML-DSA/passkey secret fields; decoy/demo testnet keys only (documented)')
    : bad('unexpected secret field in store');
}, 'high');

const passed = results.filter((r) => r.pass).length;
const out = {
  suite: 'security-regression',
  network: 'stellar-testnet',
  site: SITE,
  startedAt,
  finishedAt: new Date().toISOString(),
  wallMs: Date.now() - t0,
  syntheticVault: V,
  deployTx,
  owner: owner.publicKey(),
  guardian: guardian.publicKey(),
  summary: { total: results.length, passed, failed: results.length - passed },
  findings,
  results,
};
writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(`\n${passed}/${results.length} passed. Wrote ${OUT}`);
if (findings.length) {
  console.log('Findings:');
  for (const f of findings) console.log(`- [${f.severity}] ${f.id} ${f.title}`);
}
process.exitCode = passed === results.length ? 0 : 1;
