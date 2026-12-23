// Vaultline purpose-driven stress test (2026-12-23). Stellar TESTNET only,
// synthetic accounts, no real funds. Beyond the 100-wallet matrix and the
// 50 adversarial scenarios: this stresses what Vaultline is FOR, under
// concurrency, races and timing, on real testnet + the live APIs.
//
// Race method: every competing transaction is built and simulated against
// the same pre-race state, signed (auth entries by owner/guardian, envelope
// by a distinct fee payer so sequence numbers never serialize the race),
// then all are sent concurrently. Invariants are read back on chain after:
// money conserved, daily limit never exceeded, cancelled holds never paid,
// PQ nonce consumed exactly once.
//
// Live sponsor use is capped under the /api/submit rate limit (10/min/IP):
// 7 sponsored deposits + 1 rejection probe + 1 pre-armed duress lockdown.
// Rejection probes never move sponsor funds. Stop-on-429 for load cases.
//
// Secrets: gitignored scripts/.local/stress-purpose-state.json (0600).
// Output: deployments/stress-purpose.json (no secrets).
//   node scripts/stress-purpose.mjs
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  Account, Address, BASE_FEE, Contract, Keypair, Operation, TransactionBuilder,
  authorizeEntry, rpc, scValToNative, xdr,
} from '@stellar/stellar-sdk';
import {
  ACTION, NATIVE_SAC, NETWORK_PASSPHRASE, ROOT, STROOPS, buildPqMessage,
  friendbot, hex, pqKeygen, pqSign, readDeployments, scAddress, scBytes,
  scI128, scU32, scU64, scVecAddress, server, sha256,
} from './lib.mjs';

const SITE = process.env.VAULTLINE_SITE_URL || 'https://vaultline.verdiktlabs.site';
const OUT = join(ROOT, 'deployments', 'stress-purpose.json');
const STATE = join(ROOT, 'scripts', '.local', 'stress-purpose-state.json');
const NETWORK_ID = sha256(Buffer.from(NETWORK_PASSPHRASE, 'utf8'));
const XLM = (n) => BigInt(Math.round(n * 1e7));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const startedAt = new Date().toISOString();
const t0 = Date.now();

const cases = [];
const allLatencies = [];
let totalFeesStroops = 0;
let submittedTxs = 0;
function pct(arr, p) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}
const stats = (arr) => arr.length ? {
  n: arr.length, minMs: Math.min(...arr), p50Ms: pct(arr, 50),
  p95Ms: pct(arr, 95), maxMs: Math.max(...arr),
} : null;

const ONLY = (process.env.STRESS_ONLY || '').split(',').filter(Boolean);
async function runCase(id, name, purpose, fn) {
  if (ONLY.length && !ONLY.includes(id)) return { pass: true, skipped: true };
  const t = Date.now();
  try {
    const r = await fn();
    const pass = r.pass !== false;
    cases.push({ id, name, purpose, pass, ms: Date.now() - t, ...r.detail });
    console.log(`${pass ? 'PASS' : 'FAIL'} ${id} ${name} — ${r.summary}`);
    return r;
  } catch (e) {
    cases.push({ id, name, purpose, pass: false, ms: Date.now() - t, error: String(e.message || e).slice(0, 500) });
    console.log(`FAIL ${id} ${name} — threw: ${String(e.message || e).slice(0, 300)}`);
    return { pass: false };
  }
}
const assert = (cond, msg) => { if (!cond) throw new Error(`invariant: ${msg}`); };

// ---------- accounts / state ----------
mkdirSync(dirname(STATE), { recursive: true });
const runId = new Date().toISOString().replace(/[:.]/g, '-');
const mk = () => { const k = Keypair.random(); return { pub: k.publicKey(), sec: k.secret() }; };
const st = {
  runId,
  payers: Array.from({ length: 28 }, mk),
  owners: Array.from({ length: 40 }, mk),
  guardians: Array.from({ length: 4 }, mk),
  recipients: Array.from({ length: 6 }, mk),
  pqSeeds: {},
  vaults: {},
};
writeFileSync(STATE, JSON.stringify(st, null, 2), { mode: 0o600 });
chmodSync(STATE, 0o600);
const saveState = () => { writeFileSync(STATE, JSON.stringify(st, null, 2), { mode: 0o600 }); chmodSync(STATE, 0o600); };
const kp = (a) => Keypair.fromSecret(a.sec);
let payerIdx = 0;
const nextPayer = () => kp(st.payers[payerIdx++ % st.payers.length]);
// Local sequence tracking: RPC reads can lag, and TransactionBuilder.build()
// mutates the Account object, so every build gets a fresh Account snapshot.
const seqCache = new Map();
async function accountSnapshot(pub) {
  if (!seqCache.has(pub)) {
    const a = await server.getAccount(pub);
    seqCache.set(pub, a.sequence.toString());
  }
  return new Account(pub, seqCache.get(pub));
}
function bumpSeq(pub) {
  if (seqCache.has(pub)) seqCache.set(pub, (BigInt(seqCache.get(pub)) + 1n).toString());
}

async function fundAll() {
  const all = [...st.payers, ...st.owners, ...st.guardians, ...st.recipients];
  for (let i = 0; i < all.length; i += 10) {
    await Promise.all(all.slice(i, i + 10).map((a) => friendbot(a.pub)));
  }
  console.log(`funded ${all.length} synthetic accounts via friendbot`);
}

// ---------- tx plumbing ----------
const deployments = readDeployments();
const wasmHash = Buffer.from(deployments.vaultWasmHash, 'hex');

function hostFunc(contractId, method, args) {
  return xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({
    contractAddress: Address.fromString(contractId).toScAddress(),
    functionName: method, args,
  }));
}

/** Build+simulate+sign one call. Returns {tx, fee} or {simError}. */
async function prepare({ payer, contractId, method, args = [], signers = {} }) {
  const account = await accountSnapshot(payer.publicKey());
  const func = hostFunc(contractId, method, args);
  const simTx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(Operation.invokeHostFunction({ func, auth: [] }))
    .setTimeout(180).build();
  const sim = await server.simulateTransaction(simTx);
  if (rpc.Api.isSimulationError(sim)) return { simError: String(sim.error).slice(0, 300) };
  const latest = await server.getLatestLedger();
  const auth = [];
  for (const entry of sim.result?.auth ?? []) {
    const creds = entry.credentials();
    if (creds.switch().name !== 'sorobanCredentialsAddress') { auth.push(entry); continue; }
    const addr = Address.fromScAddress(creds.address().address()).toString();
    const signer = signers[addr];
    if (!signer) throw new Error(`no signer for auth address ${addr}`);
    auth.push(await authorizeEntry(entry, signer, latest.sequence + 720, NETWORK_PASSPHRASE));
  }
  const fee = String(Number(BASE_FEE) + Number(sim.minResourceFee || 0));
  const tx = new TransactionBuilder(await accountSnapshot(payer.publicKey()), {
    fee, networkPassphrase: NETWORK_PASSPHRASE, sorobanData: sim.transactionData.build(),
  }).addOperation(Operation.invokeHostFunction({ func, auth })).setTimeout(180).build();
  tx.sign(payer);
  return { tx, feeStroops: Number(fee), payerPub: payer.publicKey() };
}

async function sendPrepared(prep, label) {
  if (prep.simError) return { label, status: 'SIM_REJECTED', error: prep.simError, ms: 0 };
  const t = Date.now();
  const sent = await server.sendTransaction(prep.tx);
  submittedTxs += 1;
  totalFeesStroops += prep.feeStroops || 0;
  if (sent.status === 'ERROR') {
    seqCache.delete(prep.payerPub); // resync on next use (e.g. txBadSeq)
    return { label, status: 'SEND_ERROR', hash: sent.hash, error: JSON.stringify(sent.errorResult).slice(0, 300), ms: Date.now() - t };
  }
  bumpSeq(prep.payerPub);
  let got;
  for (let i = 0; i < 90; i++) {
    got = await server.getTransaction(sent.hash);
    if (got.status !== 'NOT_FOUND') break;
    await sleep(700);
  }
  const ms = Date.now() - t;
  allLatencies.push(ms);
  let error = null;
  if (got.status !== 'SUCCESS') {
    const diag = (got.diagnosticEventsXdr || []).map((d) => {
      try { return JSON.stringify(scValToNative(xdr.DiagnosticEvent.fromXDR(d, 'base64').event().body().v0().data())); }
      catch { return ''; }
    }).join(' ');
    const m = diag.match(/Error\(Contract, #(\d+)\)/) || String(got.resultXdr || '').match(/Error\(Contract, #(\d+)\)/);
    error = m ? `contract error #${m[1]}` : `status ${got.status}`;
  }
  return {
    label, status: got.status, hash: sent.hash, ledger: got.ledger, ms,
    feeStroops: prep.feeStroops, error,
    returnValue: got.returnValue ? scValToNative(got.returnValue) : null,
  };
}

/** Sequential single call (setup steps). Throws unless SUCCESS. */
async function call({ payer = nextPayer(), contractId, method, args = [], signers = {}, label = method }) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const prep = await prepare({ payer, contractId, method, args, signers });
    const r = await sendPrepared(prep, label);
    if (r.status === 'SUCCESS') return r;
    if (r.status !== 'SEND_ERROR' || attempt === 3) throw new Error(`${label}: ${r.status} ${r.error || ''}`);
    await sleep(1500);
  }
}

/** Pre-build all, then fire concurrently. The race. */
async function race(specs) {
  const preps = [];
  for (const s of specs) preps.push(await prepare(s));
  const t = Date.now();
  const results = await Promise.all(preps.map((p, i) => sendPrepared(p, specs[i].label)));
  return { results, wallMs: Date.now() - t };
}

async function read(contractId, method, args = []) {
  const payer = st.payers[0];
  const account = await server.getAccount(payer.pub);
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(new Contract(contractId).call(method, ...args)).setTimeout(60).build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`read ${method}: ${String(sim.error).slice(0, 200)}`);
  return scValToNative(sim.result.retval);
}
const balance = async (v) => BigInt(await read(v, 'balance'));
const config = (v) => read(v, 'config');
const spentToday = async (v) => BigInt(await read(v, 'spent_today'));
const hold = (v, id) => read(v, 'hold', [scU32(id)]);

let ownerIdx = 0;
async function makeVault({ limitXlm = 10, holdSecs = 90, depositXlm = 100, guardianCount = 1, label }) {
  const ownerA = st.owners[ownerIdx++];
  const owner = kp(ownerA);
  const guardians = st.guardians.slice(0, guardianCount);
  const seed = crypto.getRandomValues(new Uint8Array(32));
  const pq = pqKeygen(seed);
  st.pqSeeds[label] = hex(seed);
  // deploy (owner is source; deployer auth is source-account)
  const account = await accountSnapshot(owner.publicKey());
  const deployOp = Operation.createCustomContract({
    address: new Address(owner.publicKey()), wasmHash,
    salt: Buffer.from(crypto.getRandomValues(new Uint8Array(32))),
  });
  const dtx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(deployOp).setTimeout(180).build();
  const dsim = await server.simulateTransaction(dtx);
  if (rpc.Api.isSimulationError(dsim)) throw new Error(`deploy sim: ${dsim.error}`);
  const prepared = rpc.assembleTransaction(dtx, dsim).build();
  prepared.sign(owner);
  const sent = await server.sendTransaction(prepared);
  if (sent.status !== 'ERROR') bumpSeq(owner.publicKey()); else seqCache.delete(owner.publicKey());
  submittedTxs += 1; totalFeesStroops += Number(prepared.fee);
  let got;
  for (let i = 0; i < 90; i++) {
    got = await server.getTransaction(sent.hash);
    if (got.status !== 'NOT_FOUND') break;
    await sleep(700);
  }
  if (got.status !== 'SUCCESS') throw new Error(`deploy ${got.status}`);
  const vaultId = scValToNative(got.returnValue);
  const signers = { [owner.publicKey()]: owner };
  await call({
    contractId: vaultId, method: 'init', label: `${label} init`, signers,
    args: [scAddress(owner.publicKey()), scAddress(NATIVE_SAC), scI128(XLM(limitXlm)),
      scU64(holdSecs), scBytes(pq.publicKey), scVecAddress(guardians.map((g) => g.pub)), scBytes(NETWORK_ID)],
  });
  if (depositXlm > 0) {
    await call({
      contractId: vaultId, method: 'deposit', label: `${label} deposit`, signers,
      args: [scAddress(owner.publicKey()), scI128(XLM(depositXlm))],
    });
  }
  const v = { label, vaultId, owner, ownerA, guardians, pq, limitXlm, holdSecs };
  st.vaults[label] = { vaultId, owner: ownerA.pub };
  saveState();
  return v;
}
const ownerSigners = (v) => ({ [v.owner.publicKey()]: v.owner });
const pqSig = (v, fields) => scBytes(pqSign(buildPqMessage({ vaultId: v.vaultId, ...fields }), v.pq.secretKey));

// ---------- sponsor balance (read-only) ----------
async function sponsorInfo() {
  const cfg = await (await fetch(`${SITE}/api/config`)).json();
  const acct = await (await fetch(`https://horizon-testnet.stellar.org/accounts/${cfg.sponsor}`)).json();
  const native = (acct.balances || []).find((b) => b.asset_type === 'native');
  return { sponsor: cfg.sponsor, balanceXlm: native ? Number(native.balance) : null };
}
const sponsorBefore = await sponsorInfo();
const siteBefore = (await fetch(`${SITE}/`)).status;
console.log(`site ${siteBefore}, sponsor ${sponsorBefore.sponsor} balance ${sponsorBefore.balanceXlm} XLM`);
await fundAll();
const recipient = kp(st.recipients[0]);
const recipient2 = kp(st.recipients[1]);

// ---------- C1 concurrent spends racing the daily limit ----------
await runCase('C1', '20 concurrent 1-XLM spends vs 10-XLM daily limit',
  'Stolen phone hammering spend: contract limit must hold under parallelism', async () => {
  const v = await makeVault({ label: 'c1', limitXlm: 10, depositXlm: 100 });
  const specs = Array.from({ length: 20 }, (_, i) => ({
    payer: nextPayer(), contractId: v.vaultId, method: 'spend', label: `spend-${i}`,
    args: [scAddress(recipient.publicKey()), scI128(XLM(1))], signers: ownerSigners(v),
  }));
  const { results, wallMs } = await race(specs);
  const okN = results.filter((r) => r.status === 'SUCCESS').length;
  const spent = await spentToday(v.vaultId);
  const bal = await balance(v.vaultId);
  assert(spent <= XLM(10), `spent ${spent} exceeds limit`);
  assert(bal === XLM(100) - spent, 'money not conserved');
  assert(BigInt(okN) * XLM(1) === spent, 'success count != spent');
  return {
    pass: okN === 10 && spent === XLM(10),
    summary: `${okN}/20 succeeded, spent exactly ${Number(spent) / 1e7} XLM, balance ${Number(bal) / 1e7}, wall ${wallMs}ms`,
    detail: { vault: v.vaultId, successes: okN, rejections: 20 - okN, spentXlm: Number(spent) / 1e7, balanceXlm: Number(bal) / 1e7, wallMs, latency: stats(results.map((r) => r.ms)), hashes: results.filter((r) => r.hash).map((r) => r.hash) },
  };
});

// ---------- C2 exact-boundary concurrent spends ----------
await runCase('C2', '10 concurrent 0.5-XLM spends, limit exactly 5, then +1 stroop',
  'Boundary precision under parallelism: exact limit allowed, 1 stroop over refused', async () => {
  const v = await makeVault({ label: 'c2', limitXlm: 5, depositXlm: 50 });
  const specs = Array.from({ length: 10 }, (_, i) => ({
    payer: nextPayer(), contractId: v.vaultId, method: 'spend', label: `spend-${i}`,
    args: [scAddress(recipient.publicKey()), scI128(XLM(0.5))], signers: ownerSigners(v),
  }));
  const { results, wallMs } = await race(specs);
  const okN = results.filter((r) => r.status === 'SUCCESS').length;
  const prep = await prepare({
    payer: nextPayer(), contractId: v.vaultId, method: 'spend',
    args: [scAddress(recipient.publicKey()), scI128(1n)], signers: ownerSigners(v),
  });
  const spent = await spentToday(v.vaultId);
  return {
    pass: okN === 10 && spent === XLM(5) && Boolean(prep.simError),
    summary: `${okN}/10 succeeded to exactly 5 XLM; +1 stroop rejected in simulation`,
    detail: { vault: v.vaultId, successes: okN, spentXlm: Number(spent) / 1e7, wallMs, plusOneStroop: prep.simError ? 'rejected' : 'ACCEPTED' },
  };
});

// ---------- C3 execute vs guardian cancel race (3 rounds) ----------
await runCase('C3', 'Matured hold: execute vs guardian cancel race x3',
  'Robber waits out the hold while guardian cancels: exactly one wins, never both', async () => {
  const rounds = [];
  for (let round = 0; round < 3; round++) {
    const v = await makeVault({ label: `c3-${round}`, limitXlm: 1, holdSecs: 8, depositXlm: 20 });
    const req = await call({
      contractId: v.vaultId, method: 'request', label: 'request', signers: ownerSigners(v),
      args: [scAddress(recipient.publicKey()), scI128(XLM(5))],
    });
    const holdId = Number(req.returnValue);
    const h = await hold(v.vaultId, holdId);
    await sleep(Math.max(0, Number(h.unlock_at) * 1000 - Date.now()) + 1500);
    const guardian = kp(v.guardians[0]);
    const { results } = await race([
      { payer: nextPayer(), contractId: v.vaultId, method: 'execute', label: 'execute', args: [scU32(holdId)] },
      {
        payer: nextPayer(), contractId: v.vaultId, method: 'cancel', label: 'guardian-cancel',
        args: [scU32(holdId), scAddress(guardian.publicKey())],
        signers: { [guardian.publicKey()]: guardian },
      },
    ]);
    const winners = results.filter((r) => r.status === 'SUCCESS');
    const finalHold = await hold(v.vaultId, holdId);
    const bal = await balance(v.vaultId);
    const executed = Number(finalHold.status) === 1;
    assert(winners.length === 1, `round ${round}: ${winners.length} winners`);
    assert(bal === (executed ? XLM(15) : XLM(20)), `round ${round}: balance ${bal} vs status ${finalHold.status}`);
    rounds.push({ round, winner: winners[0].label, holdStatus: Number(finalHold.status), balanceXlm: Number(bal) / 1e7 });
  }
  return {
    summary: rounds.map((r) => `r${r.round}:${r.winner}`).join(' '),
    detail: { rounds },
  };
});

// ---------- C4 double-execute race ----------
await runCase('C4', '6 concurrent executes of one matured hold',
  'Double-spend via parallel execute: paid exactly once', async () => {
  const v = await makeVault({ label: 'c4', limitXlm: 1, holdSecs: 8, depositXlm: 20 });
  const req = await call({
    contractId: v.vaultId, method: 'request', label: 'request', signers: ownerSigners(v),
    args: [scAddress(recipient.publicKey()), scI128(XLM(5))],
  });
  const holdId = Number(req.returnValue);
  const h = await hold(v.vaultId, holdId);
  await sleep(Math.max(0, Number(h.unlock_at) * 1000 - Date.now()) + 1500);
  const { results, wallMs } = await race(Array.from({ length: 6 }, (_, i) => ({
    payer: nextPayer(), contractId: v.vaultId, method: 'execute', label: `execute-${i}`, args: [scU32(holdId)],
  })));
  const okN = results.filter((r) => r.status === 'SUCCESS').length;
  const bal = await balance(v.vaultId);
  return {
    pass: okN === 1 && bal === XLM(15),
    summary: `${okN}/6 executes succeeded, balance 15 XLM (paid once)`,
    detail: { vault: v.vaultId, successes: okN, balanceXlm: Number(bal) / 1e7, wallMs },
  };
});

// ---------- C5 double-cancel race ----------
await runCase('C5', '6 concurrent guardian cancels of one hold',
  'Guardian panic-tapping / multiple guardians: one cancel, money stays', async () => {
  const v = await makeVault({ label: 'c5', limitXlm: 1, holdSecs: 90, depositXlm: 20 });
  const req = await call({
    contractId: v.vaultId, method: 'request', label: 'request', signers: ownerSigners(v),
    args: [scAddress(recipient.publicKey()), scI128(XLM(5))],
  });
  const holdId = Number(req.returnValue);
  const guardian = kp(v.guardians[0]);
  const { results, wallMs } = await race(Array.from({ length: 6 }, (_, i) => ({
    payer: nextPayer(), contractId: v.vaultId, method: 'cancel', label: `cancel-${i}`,
    args: [scU32(holdId), scAddress(guardian.publicKey())],
    signers: { [guardian.publicKey()]: guardian },
  })));
  const okN = results.filter((r) => r.status === 'SUCCESS').length;
  const bal = await balance(v.vaultId);
  const finalHold = await hold(v.vaultId, holdId);
  return {
    pass: okN === 1 && bal === XLM(20) && Number(finalHold.status) === 2,
    summary: `${okN}/6 cancels succeeded, hold Cancelled, balance untouched 20 XLM`,
    detail: { vault: v.vaultId, successes: okN, balanceXlm: Number(bal) / 1e7, wallMs },
  };
});

// ---------- C6 PQ replay concurrent, same nonce ----------
await runCase('C6', 'Same signed withdraw_pq submitted 6x concurrently',
  'Captured vault-key signature replayed in parallel: nonce consumed exactly once', async () => {
  const v = await makeVault({ label: 'c6', limitXlm: 1, depositXlm: 30 });
  const nonce = Number((await config(v.vaultId)).pq_nonce);
  const sig = pqSig(v, { action: ACTION.withdraw, nonce, to: recipient.publicKey(), amount: XLM(7) });
  const { results, wallMs } = await race(Array.from({ length: 6 }, (_, i) => ({
    payer: nextPayer(), contractId: v.vaultId, method: 'withdraw_pq', label: `pq-${i}`,
    args: [scAddress(recipient.publicKey()), scI128(XLM(7)), scU64(nonce), sig],
  })));
  const okN = results.filter((r) => r.status === 'SUCCESS').length;
  const bal = await balance(v.vaultId);
  const nonceAfter = Number((await config(v.vaultId)).pq_nonce);
  return {
    pass: okN === 1 && bal === XLM(23) && nonceAfter === nonce + 1,
    summary: `${okN}/6 replays succeeded, nonce ${nonce}->${nonceAfter}, balance 23 XLM`,
    detail: { vault: v.vaultId, successes: okN, nonceBefore: nonce, nonceAfter, balanceXlm: Number(bal) / 1e7, wallMs },
  };
});

// ---------- C7 PQ withdraw vs hold execute race for the same funds ----------
await runCase('C7', 'PQ withdraw 8 vs matured hold execute 8, balance 10',
  'Owner escape hatch vs robber hold competing for the same money: one wins, conserved', async () => {
  const v = await makeVault({ label: 'c7', limitXlm: 1, holdSecs: 8, depositXlm: 10 });
  const req = await call({
    contractId: v.vaultId, method: 'request', label: 'request', signers: ownerSigners(v),
    args: [scAddress(recipient.publicKey()), scI128(XLM(8))],
  });
  const holdId = Number(req.returnValue);
  const h = await hold(v.vaultId, holdId);
  await sleep(Math.max(0, Number(h.unlock_at) * 1000 - Date.now()) + 1500);
  const nonce = Number((await config(v.vaultId)).pq_nonce);
  const sig = pqSig(v, { action: ACTION.withdraw, nonce, to: recipient2.publicKey(), amount: XLM(8) });
  const { results } = await race([
    { payer: nextPayer(), contractId: v.vaultId, method: 'execute', label: 'hold-execute', args: [scU32(holdId)] },
    {
      payer: nextPayer(), contractId: v.vaultId, method: 'withdraw_pq', label: 'pq-withdraw',
      args: [scAddress(recipient2.publicKey()), scI128(XLM(8)), scU64(nonce), sig],
    },
  ]);
  const winners = results.filter((r) => r.status === 'SUCCESS');
  const bal = await balance(v.vaultId);
  const nonceAfter = Number((await config(v.vaultId)).pq_nonce);
  const pqWon = winners[0]?.label === 'pq-withdraw';
  assert(winners.length === 1 && bal === XLM(2), `winners ${winners.length} bal ${bal}`);
  assert(nonceAfter === nonce + (pqWon ? 1 : 0), 'nonce must move only if PQ won');
  return {
    summary: `${winners[0].label} won, balance 2 XLM, nonce ${nonce}->${nonceAfter}`,
    detail: { vault: v.vaultId, winner: winners[0].label, balanceXlm: Number(bal) / 1e7, nonceBefore: nonce, nonceAfter },
  };
});

// ---------- C8 lockdown vs spend/request race ----------
await runCase('C8', 'Lockdown racing 8 spends + 4 hold requests',
  'Duress lockdown landing mid-attack: after it lands, spend/request/execute all blocked', async () => {
  const v = await makeVault({ label: 'c8', limitXlm: 10, holdSecs: 8, depositXlm: 100 });
  // Pre-existing matured hold, to prove execute is blocked post-lockdown.
  const req = await call({
    contractId: v.vaultId, method: 'request', label: 'request', signers: ownerSigners(v),
    args: [scAddress(recipient.publicKey()), scI128(XLM(5))],
  });
  const holdId = Number(req.returnValue);
  const h = await hold(v.vaultId, holdId);
  await sleep(Math.max(0, Number(h.unlock_at) * 1000 - Date.now()) + 1500);
  const specs = [
    {
      payer: nextPayer(), contractId: v.vaultId, method: 'lockdown', label: 'lockdown',
      args: [scU64(3600)], signers: ownerSigners(v),
    },
    ...Array.from({ length: 8 }, (_, i) => ({
      payer: nextPayer(), contractId: v.vaultId, method: 'spend', label: `spend-${i}`,
      args: [scAddress(recipient.publicKey()), scI128(XLM(1))], signers: ownerSigners(v),
    })),
    ...Array.from({ length: 4 }, (_, i) => ({
      payer: nextPayer(), contractId: v.vaultId, method: 'request', label: `request-${i}`,
      args: [scAddress(recipient.publicKey()), scI128(XLM(5))], signers: ownerSigners(v),
    })),
  ];
  const { results, wallMs } = await race(specs);
  const byLabel = Object.fromEntries(results.map((r) => [r.label, r.status]));
  const spendsOk = results.filter((r) => r.label.startsWith('spend') && r.status === 'SUCCESS').length;
  const cfg = await config(v.vaultId);
  const spent = await spentToday(v.vaultId);
  const raceOutcomes = results.map((r) => ({ label: r.label, status: r.status, error: r.error || null, hash: r.hash || null }));
  if (byLabel.lockdown !== 'SUCCESS') {
    return { pass: false, summary: `lockdown FAILED in race (${results[0].status} ${results[0].error || ''}), ${spendsOk}/8 spends landed`,
      detail: { vault: v.vaultId, raceOutcomes, spendsBeforeLockdown: spendsOk, wallMs } };
  }
  assert(Number(cfg.lockdown_until) > Math.floor(Date.now() / 1000), 'lockdown_until in future');
  assert(spent === BigInt(spendsOk) * XLM(1) && spent <= XLM(10), 'spent accounting');
  // Post-lockdown: spend, request and matured execute must all reject.
  const post = {};
  for (const [name, method, args, signers] of [
    ['spend', 'spend', [scAddress(recipient.publicKey()), scI128(XLM(1))], ownerSigners(v)],
    ['request', 'request', [scAddress(recipient.publicKey()), scI128(XLM(5))], ownerSigners(v)],
    ['execute', 'execute', [scU32(holdId)], {}],
  ]) {
    const prep = await prepare({ payer: nextPayer(), contractId: v.vaultId, method, args, signers });
    post[name] = prep.simError ? 'rejected' : 'ACCEPTED';
  }
  // PQ escape hatch still works during lockdown.
  const nonce = Number(cfg.pq_nonce);
  const sig = pqSig(v, { action: ACTION.withdraw, nonce, to: recipient2.publicKey(), amount: XLM(3) });
  const pq = await call({
    contractId: v.vaultId, method: 'withdraw_pq', label: 'pq-during-lockdown',
    args: [scAddress(recipient2.publicKey()), scI128(XLM(3)), scU64(nonce), sig],
  });
  return {
    pass: Object.values(post).every((s) => s === 'rejected') && pq.status === 'SUCCESS',
    summary: `lockdown landed, ${spendsOk}/8 racing spends got in before it, post-lockdown spend/request/execute rejected, PQ withdraw still works`,
    detail: { vault: v.vaultId, spendsBeforeLockdown: spendsOk, requestsBeforeLockdown: results.filter((r) => r.label.startsWith('request') && r.status === 'SUCCESS').length, postLockdown: post, wallMs },
  };
});

// ---------- C9 guardian cancel timing under load ----------
await runCase('C9', '10 holds created, guardian cancels all 10 concurrently',
  'Guardian response under load: every robbery hold stopped, latency measured', async () => {
  const v = await makeVault({ label: 'c9', limitXlm: 1, holdSecs: 90, depositXlm: 100 });
  const holdIds = [];
  for (let i = 0; i < 10; i++) {
    const req = await call({
      contractId: v.vaultId, method: 'request', label: `request-${i}`, signers: ownerSigners(v),
      args: [scAddress(recipient.publicKey()), scI128(XLM(5))],
    });
    holdIds.push(Number(req.returnValue));
  }
  const guardian = kp(v.guardians[0]);
  const { results, wallMs } = await race(holdIds.map((id, i) => ({
    payer: nextPayer(), contractId: v.vaultId, method: 'cancel', label: `cancel-${i}`,
    args: [scU32(id), scAddress(guardian.publicKey())],
    signers: { [guardian.publicKey()]: guardian },
  })));
  const okN = results.filter((r) => r.status === 'SUCCESS').length;
  const bal = await balance(v.vaultId);
  return {
    pass: okN === 10 && bal === XLM(100),
    summary: `${okN}/10 guardian cancels landed in ${wallMs}ms wall, balance untouched`,
    detail: { vault: v.vaultId, successes: okN, wallMs, latency: stats(results.map((r) => r.ms)), balanceXlm: Number(bal) / 1e7 },
  };
});

// ---------- C10 parallel onboarding throughput ----------
await runCase('C10', '12 vaults onboard in parallel (deploy+init+deposit+hold+cancel)',
  'Many new users at once: full journey throughput, no cross-vault interference', async () => {
  const t = Date.now();
  const journeys = await Promise.all(Array.from({ length: 12 }, async (_, i) => {
    const jt = Date.now();
    const v = await makeVault({ label: `c10-${i}`, limitXlm: 2, holdSecs: 90, depositXlm: 20 });
    const req = await call({
      contractId: v.vaultId, method: 'request', label: 'request', signers: ownerSigners(v),
      args: [scAddress(recipient.publicKey()), scI128(XLM(5))],
    });
    const guardian = kp(v.guardians[0]);
    await call({
      contractId: v.vaultId, method: 'cancel', label: 'cancel',
      args: [scU32(Number(req.returnValue)), scAddress(guardian.publicKey())],
      signers: { [guardian.publicKey()]: guardian },
    });
    const bal = await balance(v.vaultId);
    assert(bal === XLM(20), `vault ${i} balance ${bal}`);
    return { vault: v.vaultId, ms: Date.now() - jt };
  }));
  const wallMs = Date.now() - t;
  return {
    summary: `12/12 journeys complete in ${wallMs}ms wall (${(12 / (wallMs / 60000)).toFixed(1)} vaults/min)`,
    detail: { vaults: journeys.map((j) => j.vault), wallMs, journeyLatency: stats(journeys.map((j) => j.ms)), vaultsPerMinute: Number((12 / (wallMs / 60000)).toFixed(1)) },
  };
});

// ---------- C11 hold expiry timing ----------
await runCase('C11', 'Hold expiry: execute 2s early rejected, at unlock executes',
  'Timing boundary: no early release, prompt release after unlock_at', async () => {
  const v = await makeVault({ label: 'c11', limitXlm: 1, holdSecs: 8, depositXlm: 20 });
  const req = await call({
    contractId: v.vaultId, method: 'request', label: 'request', signers: ownerSigners(v),
    args: [scAddress(recipient.publicKey()), scI128(XLM(5))],
  });
  const holdId = Number(req.returnValue);
  const h = await hold(v.vaultId, holdId);
  const unlockMs = Number(h.unlock_at) * 1000;
  await sleep(Math.max(0, unlockMs - 2000 - Date.now()));
  const early = await prepare({ payer: nextPayer(), contractId: v.vaultId, method: 'execute', args: [scU32(holdId)] });
  await sleep(Math.max(0, unlockMs + 300 - Date.now()));
  let exec = null; let unlockDelayMs = null;
  for (let i = 0; i < 20 && !exec; i++) {
    const prep = await prepare({ payer: nextPayer(), contractId: v.vaultId, method: 'execute', args: [scU32(holdId)] });
    if (!prep.simError) {
      unlockDelayMs = Date.now() - unlockMs;
      exec = await sendPrepared(prep, 'execute-at-unlock');
      if (exec.status !== 'SUCCESS') throw new Error(`execute-at-unlock ${exec.status} ${exec.error || ''}`);
    } else await sleep(1000);
  }
  if (!exec) throw new Error('execute still rejected 20s after unlock_at');
  const bal = await balance(v.vaultId);
  return {
    pass: Boolean(early.simError) && exec.status === 'SUCCESS' && bal === XLM(15),
    summary: `early execute rejected, executable ${unlockDelayMs}ms after unlock_at (ledger-time lag), landed (${exec.ms}ms submit-to-final)`,
    detail: { vault: v.vaultId, earlyExecute: early.simError ? 'rejected' : 'ACCEPTED', unlockToExecutableMs: unlockDelayMs, executeLatencyMs: exec.ms, balanceXlm: Number(bal) / 1e7 },
  };
});

// ---------- C12 rescue under pending holds ----------
await runCase('C12', 'Rescue: 3 pending holds cancel_pq sequentially, withdraw all',
  'Lost phone: vault key alone stops every hold and empties to a safe address', async () => {
  const v = await makeVault({ label: 'c12', limitXlm: 1, holdSecs: 90, depositXlm: 40 });
  const holdIds = [];
  for (let i = 0; i < 3; i++) {
    const req = await call({
      contractId: v.vaultId, method: 'request', label: `request-${i}`, signers: ownerSigners(v),
      args: [scAddress(recipient.publicKey()), scI128(XLM(5))],
    });
    holdIds.push(Number(req.returnValue));
  }
  const t = Date.now();
  let nonce = Number((await config(v.vaultId)).pq_nonce);
  for (const id of holdIds) {
    const sig = pqSig(v, { action: ACTION.cancel, nonce, to: recipient.publicKey(), amount: XLM(5), holdId: id });
    await call({
      contractId: v.vaultId, method: 'cancel_pq', label: `rescue-cancel-${id}`,
      args: [scU32(id), scU64(nonce), sig],
    });
    nonce += 1;
  }
  const balBefore = await balance(v.vaultId);
  const sig = pqSig(v, { action: ACTION.withdraw, nonce, to: recipient2.publicKey(), amount: balBefore });
  await call({
    contractId: v.vaultId, method: 'withdraw_pq', label: 'rescue-withdraw-all',
    args: [scAddress(recipient2.publicKey()), scI128(balBefore), scU64(nonce), sig],
  });
  const balAfter = await balance(v.vaultId);
  const statuses = [];
  for (const id of holdIds) statuses.push(Number((await hold(v.vaultId, id)).status));
  return {
    pass: balAfter === 0n && statuses.every((s) => s === 2),
    summary: `3 holds cancelled by key alone, ${Number(balBefore) / 1e7} XLM rescued, vault empty, ${Date.now() - t}ms`,
    detail: { vault: v.vaultId, holdsCancelled: statuses.length, rescuedXlm: Number(balBefore) / 1e7, rescueMs: Date.now() - t, finalNonce: nonce + 1 },
  };
});

// ---------- C13 live RPC read load ----------
await runCase('C13', '100 live /api/rpc simulateTransaction reads, concurrency 20',
  'Guardian watch view / app reads under load through the live proxy', async () => {
  const v = st.vaults.c1?.vaultId || deployments.vaultContractId;
  const payer = st.payers[0];
  const account = await server.getAccount(payer.pub);
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(new Contract(v).call('config')).setTimeout(60).build();
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'simulateTransaction', params: { transaction: tx.toXDR() } });
  const lat = [];
  let okN = 0; let rateLimited = 0;
  const queue = Array.from({ length: 100 }, (_, i) => i);
  async function worker() {
    while (queue.length) {
      queue.shift();
      const t = Date.now();
      const r = await fetch(`${SITE}/api/rpc`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
      lat.push(Date.now() - t);
      if (r.status === 429) { rateLimited += 1; queue.length = 0; }
      else if (r.status === 200) { const j = await r.json(); if (j.result && !j.result.error) okN += 1; }
    }
  }
  const t = Date.now();
  await Promise.all(Array.from({ length: 20 }, worker));
  const wallMs = Date.now() - t;
  return {
    pass: okN >= 95,
    summary: `${okN}/100 reads ok in ${wallMs}ms (${(100 / (wallMs / 1000)).toFixed(1)} req/s), 429s: ${rateLimited}`,
    detail: { ok: okN, rateLimited, wallMs, latency: stats(lat) },
  };
});

// ---------- C14 sponsor /api/submit load + armed duress (rate-limit aware) ----------
await runCase('C14', 'Live sponsor: 7 concurrent sponsored deposits + drain probe + pre-armed lockdown',
  'Fee sponsor under concurrent legitimate load; duress lockdown fires with no prompt', async () => {
  const v = await makeVault({ label: 'c14', limitXlm: 10, holdSecs: 90, depositXlm: 10 });
  // Build func+auth payloads the way the web app does (owner-signed auth).
  async function payload(method, args, signers) {
    const account = await server.getAccount(st.payers[0].pub);
    const func = hostFunc(v.vaultId, method, args);
    const simTx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
      .addOperation(Operation.invokeHostFunction({ func, auth: [] })).setTimeout(180).build();
    const sim = await server.simulateTransaction(simTx);
    if (rpc.Api.isSimulationError(sim)) throw new Error(`payload sim ${method}: ${sim.error}`);
    const latest = await server.getLatestLedger();
    const auth = [];
    for (const entry of sim.result?.auth ?? []) {
      const creds = entry.credentials();
      if (creds.switch().name !== 'sorobanCredentialsAddress') { auth.push(entry.toXDR('base64')); continue; }
      const addr = Address.fromScAddress(creds.address().address()).toString();
      const signed = await authorizeEntry(entry, signers[addr], latest.sequence + 720, NETWORK_PASSPHRASE);
      auth.push(signed.toXDR('base64'));
    }
    return { func: func.toXDR('base64'), auth };
  }
  const deposits = [];
  for (let i = 0; i < 7; i++) {
    deposits.push(await payload('deposit', [scAddress(v.owner.publicKey()), scI128(XLM(0.1))], ownerSigners(v)));
  }
  // Pre-armed duress lockdown payload, signed now (owner safe), fired later.
  const armed = await payload('lockdown', [scU64(3600)], ownerSigners(v));
  const submit = async (p) => {
    const t = Date.now();
    const r = await fetch(`${SITE}/api/submit`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(p),
    });
    return { status: r.status, body: await r.json().catch(() => ({})), ms: Date.now() - t };
  };
  const t = Date.now();
  const results = await Promise.all(deposits.map(submit));
  const wallMs = Date.now() - t;
  const okN = results.filter((r) => r.status === 200 && r.body.hash).length;
  const limited = results.filter((r) => r.status === 429).length;
  // Drain probe (rejection-only).
  const drainFunc = xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({
    contractAddress: Address.fromString(NATIVE_SAC).toScAddress(), functionName: 'transfer',
    args: [scAddress(sponsorBefore.sponsor), scAddress(recipient.publicKey()), scI128(XLM(1))],
  })).toXDR('base64');
  const probe = await submit({ func: drainFunc, auth: [] });
  // Fire the pre-armed lockdown (fresh-tab duress path, no signing now).
  let fire = await submit(armed);
  let waitedForRateWindow = false;
  if (fire.status === 429) {
    waitedForRateWindow = true;
    await sleep(65_000);
    fire = await submit(armed);
  }
  const cfg = await config(v.vaultId);
  const locked = Number(cfg.lockdown_until) > Math.floor(Date.now() / 1000);
  const bal = await balance(v.vaultId);
  return {
    pass: okN === 7 && probe.status === 403 && fire.status === 200 && locked,
    summary: `${okN}/7 sponsored deposits landed (${wallMs}ms), drain probe 403, pre-armed lockdown fired in ${fire.ms}ms${waitedForRateWindow ? ' after rate-window wait' : ''}, vault locked`,
    detail: {
      vault: v.vaultId, sponsoredOk: okN, rateLimited: limited, wallMs,
      latency: stats(results.map((r) => r.ms)), drainProbeStatus: probe.status,
      armedLockdownMs: fire.ms, waitedForRateWindow, balanceXlm: Number(bal) / 1e7,
      depositOutcomes: results.map((r) => ({ status: r.status, ms: r.ms, error: r.body?.error ? String(r.body.error).slice(0, 160) : null })),
    },
  };
});

// ---------- wrap up ----------
const sponsorAfter = await sponsorInfo();
const siteAfter = (await fetch(`${SITE}/`)).status;
const passed = cases.filter((c) => c.pass).length;
const summary = {
  date: '2026-12-23', network: 'testnet', synthetic: true,
  note: 'Purpose-driven concurrency/race/timing stress beyond the 100-wallet matrix and 50 adversarial scenarios. Races pre-built against identical state, distinct fee payers, fired concurrently; invariants read back on chain. Live sponsor use capped under its 10/min/IP rate limit; drain probe rejection-only. Duress case fires a pre-signed lockdown auth entry through live /api/submit (the fresh-tab mechanism, no browser UI). Secrets gitignored, none in this file.',
  site: SITE, siteStatusBefore: siteBefore, siteStatusAfter: siteAfter,
  sponsor: {
    address: sponsorBefore.sponsor,
    balanceBeforeXlm: sponsorBefore.balanceXlm,
    balanceAfterXlm: sponsorAfter.balanceXlm,
    deltaXlm: sponsorBefore.balanceXlm != null && sponsorAfter.balanceXlm != null
      ? Number((sponsorAfter.balanceXlm - sponsorBefore.balanceXlm).toFixed(7)) : null,
  },
  totalCases: cases.length, passed, failed: cases.length - passed,
  submittedTxs, totalFeesStroops, totalFeesXlm: totalFeesStroops / 1e7,
  txLatencySubmitToFinal: stats(allLatencies),
  durationMs: Date.now() - t0, startedAt, finishedAt: new Date().toISOString(),
  cases,
};
writeFileSync(OUT, JSON.stringify(summary, null, 2) + '\n');
console.log(`\n${passed}/${cases.length} cases passed, ${submittedTxs} txs, fees ${summary.totalFeesXlm} XLM, ${(summary.durationMs / 1000).toFixed(0)}s -> deployments/stress-purpose.json`);
console.log(`sponsor ${sponsorBefore.balanceXlm} -> ${sponsorAfter.balanceXlm} XLM, site ${siteBefore}->${siteAfter}`);
process.exit(passed === cases.length ? 0 : 1);
