// Vaultline 100-wallet scenario test (Stellar testnet only).
//
// Generates 100 distinct software owner wallets (G-accounts). Each owner
// deploys its own vault from the already-uploaded vault wasm, inits it
// with varied limits / hold times / guardian sets and its own ML-DSA
// vault key, deposits, then runs one primary scenario from a rotating
// matrix (each scenario is covered by several wallets). The real passkey
// path is proven separately (user's phone + web/scripts/passkey-hello.mjs);
// this harness stresses the vault contract and PQ authorization at scale.
//
// Resumable: state (including testnet secrets) is checkpointed after every
// submitted transaction to gitignored scripts/.local/stress-100-state.json
// (chmod 600). Re-running skips completed steps/wallets. Expected-failure
// checks are simulation-only (no transaction is submitted), which is how
// a wallet would discover the rejection before paying a fee.
//
// Usage:
//   SPONSOR_SECRET=... node scripts/stress-100.mjs
//   (or put SPONSOR_SECRET in web/.env.local, as the web app does)
// Env: STRESS_WALLETS=100 STRESS_CONCURRENCY=6
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Address, BASE_FEE, Contract, Keypair, Networks, Operation, TransactionBuilder, nativeToScVal, rpc, scValToNative } from '@stellar/stellar-sdk';
import {
  ACTION, NATIVE_SAC, NETWORK_PASSPHRASE, ROOT, STROOPS, buildPqMessage,
  guardiansExtraHash, hex, pqKeygen, pqSign, readDeployments, rotateExtraHash,
  scAddress, scBytes, scI128, scU32, scU64, scVecAddress, server, sha256,
} from './lib.mjs';

const WALLET_COUNT = Number(process.env.STRESS_WALLETS || 100);
const CONCURRENCY = Number(process.env.STRESS_CONCURRENCY || 6);
const STATE_PATH = join(ROOT, 'scripts', '.local', 'stress-100-state.json');
const SUMMARY_PATH = join(ROOT, 'deployments', 'stress-100.json');
const NETWORK_ID = sha256(Buffer.from(NETWORK_PASSPHRASE, 'utf8'));
const LIMITS_XLM = [0.5, 1, 2]; // varied daily limits, rotated

const SCENARIOS = [
  'under-limit-spend',
  'cumulative-limit-boundary',
  'hold-execute-after-wait',
  'hold-cancel-owner',
  'hold-cancel-guardian',
  'non-guardian-cancel-fails',
  'pq-withdraw',
  'pq-wrong-key-fails',
  'pq-replay-fails',
  'pq-wrong-recipient-fails',
  'lockdown-blocks-and-end',
  'set-guardians-pq',
  'rotate-pq-key',
  'set-daily-limit-pq',
  'insufficient-balance',
  'double-execute-fails',
  'execute-before-unlock-fails',
];
const GUARDIAN_SIGNER_SCENARIOS = new Set(['hold-cancel-guardian', 'non-guardian-cancel-fails']);
const SHORT_HOLD_SCENARIOS = new Set(['hold-execute-after-wait', 'double-execute-fails']);

// ---------- sponsor ----------
function sponsorSecret() {
  if (process.env.SPONSOR_SECRET) return process.env.SPONSOR_SECRET;
  const envPath = join(ROOT, 'web', '.env.local');
  if (existsSync(envPath)) {
    for (const line of readFileSync(envPath, 'utf8').split('\n')) {
      const m = line.match(/^SPONSOR_SECRET=(.+)$/);
      if (m) return m[1].trim().replace(/^["']|["']$/g, '');
    }
  }
  throw new Error('SPONSOR_SECRET not set (env or web/.env.local)');
}
const sponsor = Keypair.fromSecret(sponsorSecret());

// ---------- state ----------
mkdirSync(dirname(STATE_PATH), { recursive: true });
let state;
if (existsSync(STATE_PATH)) {
  state = JSON.parse(readFileSync(STATE_PATH, 'utf8'));
} else {
  state = { version: 1, startedAt: new Date().toISOString(), wallets: [], pool: null, fundingDone: false };
}
let saveChain = Promise.resolve();
function saveState() {
  const snapshot = JSON.stringify(state, null, 2);
  saveChain = saveChain.then(() => {
    const tmp = `${STATE_PATH}.tmp`;
    writeFileSync(tmp, snapshot, { mode: 0o600 });
    renameSync(tmp, STATE_PATH);
    chmodSync(STATE_PATH, 0o600);
  });
  return saveChain;
}
const newAccount = () => { const kp = Keypair.random(); return { publicKey: kp.publicKey(), secret: kp.secret() }; };

function ensureWallets() {
  while (state.wallets.length < WALLET_COUNT) {
    const i = state.wallets.length;
    const scenario = SCENARIOS[i % SCENARIOS.length];
    const limitStroops = BigInt(Math.round(LIMITS_XLM[i % LIMITS_XLM.length] * 1e7));
    state.wallets.push({
      index: i,
      scenario,
      owner: newAccount(),
      recipient: newAccount(),
      guardianSigner: GUARDIAN_SIGNER_SCENARIOS.has(scenario) ? newAccount() : null,
      pqSeedHex: hex(crypto.getRandomValues(new Uint8Array(32))),
      rotatedSeedHex: hex(crypto.getRandomValues(new Uint8Array(32))),
      limitStroops: limitStroops.toString(),
      holdSecs: SHORT_HOLD_SCENARIOS.has(scenario) ? 8 : 90,
      guardianCount: GUARDIAN_SIGNER_SCENARIOS.has(scenario) ? 1 + (i % 3) : i % 4, // 0..3
      saltHex: hex(crypto.getRandomValues(new Uint8Array(32))),
      vaultId: null,
      steps: {},
      status: 'pending',
      error: null,
    });
  }
  if (!state.pool) {
    state.pool = {
      // Listed-only guardian addresses (need not be funded to be listed).
      listedGuardians: Array.from({ length: 6 }, () => Keypair.random().publicKey()),
      attacker: newAccount(),
    };
  }
}

// ---------- rpc helpers with backoff ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function withRetry(label, fn, tries = 6) {
  let last;
  for (let t = 0; t < tries; t++) {
    try { return await fn(); } catch (e) {
      last = e;
      const msg = String(e?.message || e);
      const transient = /429|502|503|504|timeout|timed out|ECONN|fetch failed|network|TRY_AGAIN|tx_bad_seq|bad_seq|account not found/i.test(msg);
      if (!transient || t === tries - 1) throw e;
      await sleep(Math.min(15000, 1000 * 2 ** t) + Math.random() * 500);
    }
  }
  throw last;
}
async function accountExists(publicKey) {
  try { await server.getAccount(publicKey); return true; }
  catch (e) { if (/not found/i.test(String(e?.message || e))) return false; throw e; }
}

async function buildSim(sourceKp, operation) {
  const account = await withRetry('getAccount', () => server.getAccount(sourceKp.publicKey()));
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(operation).setTimeout(120).build();
  const sim = await withRetry('simulate', () => server.simulateTransaction(tx));
  return { tx, sim };
}

/** Submit one contract call; returns {hash, feeStroops, returnValue}. */
async function submitCall(wallet, stepName, sourceKp, contractId, method, args) {
  if (wallet.steps[stepName]) return wallet.steps[stepName];
  const op = new Contract(contractId).call(method, ...args);
  const { tx, sim } = await buildSim(sourceKp, op);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`${stepName} (${method}) simulation failed: ${String(sim.error).slice(0, 400)}`);
  }
  const prepared = rpc.assembleTransaction(tx, sim).build();
  prepared.sign(sourceKp);
  const sent = await withRetry('send', () => server.sendTransaction(prepared));
  if (sent.status === 'ERROR') throw new Error(`${stepName}: send ERROR ${JSON.stringify(sent.errorResult).slice(0, 300)}`);
  let got;
  for (let i = 0; i < 90; i++) {
    got = await withRetry('getTx', () => server.getTransaction(sent.hash));
    if (got.status !== 'NOT_FOUND') break;
    await sleep(1000);
  }
  if (got.status !== 'SUCCESS') throw new Error(`${stepName}: tx ${sent.hash} status ${got.status}`);
  const rv = got.returnValue ? scValToNative(got.returnValue) : null;
  const result = {
    hash: sent.hash,
    feeStroops: Number(prepared.fee),
    returnValue: typeof rv === 'bigint' ? rv.toString() : rv,
    ledger: got.ledger,
  };
  wallet.steps[stepName] = result;
  await saveState();
  return result;
}

/** Assert a call is rejected in simulation (no tx submitted). */
async function expectFail(wallet, stepName, sourceKp, contractId, method, args) {
  if (wallet.steps[stepName]) return wallet.steps[stepName];
  const op = new Contract(contractId).call(method, ...args);
  const { sim } = await buildSim(sourceKp, op);
  if (!rpc.Api.isSimulationError(sim)) {
    throw new Error(`${stepName} (${method}) unexpectedly succeeded in simulation`);
  }
  const result = { expectedFail: true, error: String(sim.error).slice(0, 300) };
  wallet.steps[stepName] = result;
  await saveState();
  return result;
}

async function readCall(sourceKp, contractId, method, args = []) {
  const op = new Contract(contractId).call(method, ...args);
  const { sim } = await buildSim(sourceKp, op);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`read ${method}: ${String(sim.error).slice(0, 300)}`);
  return scValToNative(sim.result.retval);
}

function assert(cond, msg) { if (!cond) throw new Error(`assert: ${msg}`); }

// ---------- funding ----------
async function fundAccounts() {
  const wanted = [];
  for (const w of state.wallets) {
    wanted.push({ publicKey: w.owner.publicKey, xlm: '30' });
    wanted.push({ publicKey: w.recipient.publicKey, xlm: '2' });
    if (w.guardianSigner) wanted.push({ publicKey: w.guardianSigner.publicKey, xlm: '3' });
  }
  wanted.push({ publicKey: state.pool.attacker.publicKey, xlm: '3' });
  const missing = [];
  for (let i = 0; i < wanted.length; i += 20) {
    const chunk = wanted.slice(i, i + 20);
    const exists = await Promise.all(chunk.map((a) => withRetry('exists', () => accountExists(a.publicKey))));
    chunk.forEach((a, j) => { if (!exists[j]) missing.push(a); });
  }
  console.log(`funding: ${missing.length} accounts to create from sponsor ${sponsor.publicKey()}`);
  for (let i = 0; i < missing.length; i += 50) {
    const chunk = missing.slice(i, i + 50);
    const account = await withRetry('sponsorAccount', () => server.getAccount(sponsor.publicKey()));
    const builder = new TransactionBuilder(account, { fee: String(100 * chunk.length), networkPassphrase: NETWORK_PASSPHRASE });
    for (const a of chunk) builder.addOperation(Operation.createAccount({ destination: a.publicKey, startingBalance: a.xlm }));
    const tx = builder.setTimeout(120).build();
    tx.sign(sponsor);
    const sent = await withRetry('fundSend', () => server.sendTransaction(tx));
    if (sent.status === 'ERROR') throw new Error(`funding send ERROR ${JSON.stringify(sent.errorResult).slice(0, 300)}`);
    let got;
    for (let j = 0; j < 90; j++) {
      got = await withRetry('fundGet', () => server.getTransaction(sent.hash));
      if (got.status !== 'NOT_FOUND') break;
      await sleep(1000);
    }
    if (got.status !== 'SUCCESS') throw new Error(`funding tx ${sent.hash} status ${got.status}`);
    console.log(`funding chunk ${i / 50 + 1}: ${chunk.length} accounts tx ${sent.hash}`);
    state.fundingTxs = [...(state.fundingTxs || []), sent.hash];
    await saveState();
  }
  state.fundingDone = true;
  await saveState();
}

// ---------- per-wallet run ----------
async function runWallet(w) {
  if (w.status === 'passed') return;
  const owner = Keypair.fromSecret(w.owner.secret);
  const recipient = Keypair.fromSecret(w.recipient.secret);
  const attacker = Keypair.fromSecret(state.pool.attacker.secret);
  const pq = pqKeygen(Uint8Array.from(Buffer.from(w.pqSeedHex, 'hex')));
  const L = BigInt(w.limitStroops);
  const deployments = readDeployments();
  const wasmHash = Buffer.from(deployments.vaultWasmHash, 'hex');

  const guardians = [];
  if (w.guardianSigner) guardians.push(w.guardianSigner.publicKey);
  for (let i = 0; guardians.length < w.guardianCount; i++) {
    const g = state.pool.listedGuardians[(w.index + i) % state.pool.listedGuardians.length];
    if (!guardians.includes(g)) guardians.push(g);
  }
  w.guardians = guardians;

  // Deploy own vault from existing wasm hash.
  if (!w.vaultId) {
    if (w.steps.deploy?.contractId) {
      w.vaultId = w.steps.deploy.contractId;
    } else {
      const op = Operation.createCustomContract({
        address: new Address(owner.publicKey()), wasmHash, salt: Buffer.from(w.saltHex, 'hex'),
      });
      const { tx, sim } = await buildSim(owner, op);
      if (rpc.Api.isSimulationError(sim)) throw new Error(`deploy simulation failed: ${String(sim.error).slice(0, 400)}`);
      const prepared = rpc.assembleTransaction(tx, sim).build();
      prepared.sign(owner);
      const sent = await withRetry('deploySend', () => server.sendTransaction(prepared));
      if (sent.status === 'ERROR') throw new Error(`deploy send ERROR ${JSON.stringify(sent.errorResult).slice(0, 300)}`);
      let got;
      for (let i = 0; i < 90; i++) {
        got = await withRetry('deployGet', () => server.getTransaction(sent.hash));
        if (got.status !== 'NOT_FOUND') break;
        await sleep(1000);
      }
      if (got.status !== 'SUCCESS') throw new Error(`deploy tx ${sent.hash} status ${got.status}`);
      w.vaultId = scValToNative(got.returnValue);
      w.steps.deploy = { hash: sent.hash, feeStroops: Number(prepared.fee), contractId: w.vaultId, ledger: got.ledger };
      await saveState();
    }
  }
  const vaultId = w.vaultId;
  const call = (step, source, method, args) => submitCall(w, step, source, vaultId, method, args);
  const fail = (step, source, method, args) => expectFail(w, step, source, vaultId, method, args);
  const read = (method, args = []) => readCall(owner, vaultId, method, args);
  const config = () => read('config');
  const balance = async () => BigInt(await read('balance'));
  const pqNonce = async () => Number((await config()).pq_nonce);
  const signPq = (keys, fields) => pqSign(buildPqMessage({ vaultId, ...fields }), keys.secretKey);

  // Baseline: init + deposit + config/balance reads.
  await call('init', owner, 'init', [
    scAddress(owner.publicKey()), scAddress(NATIVE_SAC), scI128(L), scU64(w.holdSecs),
    scBytes(pq.publicKey), scVecAddress(guardians), scBytes(NETWORK_ID),
  ]);
  const deposit = w.scenario === 'insufficient-balance' ? (L * 3n) / 10n : L * 10n + 2n * STROOPS;
  await call('deposit', owner, 'deposit', [scAddress(owner.publicKey()), scI128(deposit)]);
  if (!w.steps.baselineRead) {
    const cfg = await config();
    assert(cfg.owner === owner.publicKey(), 'config owner mismatch');
    assert(BigInt(cfg.daily_limit) === L, 'config daily_limit mismatch');
    assert(Number(cfg.hold_secs) === w.holdSecs, 'config hold_secs mismatch');
    assert((cfg.guardians || []).length === guardians.length, 'config guardians mismatch');
    assert((await balance()) >= deposit, 'balance below deposit');
    w.steps.baselineRead = { ok: true };
    await saveState();
  }

  const to = recipient.publicKey();
  switch (w.scenario) {
    case 'under-limit-spend': {
      const before = await balance();
      const cached = Boolean(w.steps.spend);
      await call('spend', owner, 'spend', [scAddress(to), scI128(L / 2n)]);
      if (!cached) assert((await balance()) === before - L / 2n, 'balance after spend');
      assert(BigInt(await read('spent_today')) === L / 2n, 'spent_today');
      break;
    }
    case 'cumulative-limit-boundary': {
      await call('spend-half-1', owner, 'spend', [scAddress(to), scI128(L / 2n)]);
      await call('spend-half-2', owner, 'spend', [scAddress(to), scI128(L - L / 2n)]);
      assert(BigInt(await read('spent_today')) === L, 'spent exactly at limit');
      await fail('spend-one-stroop-over', owner, 'spend', [scAddress(to), scI128(1n)]);
      break;
    }
    case 'hold-execute-after-wait':
    case 'double-execute-fails': {
      const amount = L * 2n;
      const created = await call('request', owner, 'request', [scAddress(to), scI128(amount)]);
      const holdId = Number(created.returnValue);
      const hold = await read('hold', [scU32(holdId)]);
      const waitMs = Math.max(0, Number(hold.unlock_at) * 1000 - Date.now()) + 3000;
      if (!w.steps.execute) await sleep(waitMs);
      const before = await balance();
      const cachedExec = Boolean(w.steps.execute);
      await call('execute', recipient, 'execute', [scU32(holdId)]);
      if (!cachedExec) assert((await balance()) === before - amount, 'balance after execute');
      const after = await read('hold', [scU32(holdId)]);
      assert(Number(after.status) === 1, 'hold status Executed (enum 1)');
      if (w.scenario === 'double-execute-fails') {
        await fail('execute-again', recipient, 'execute', [scU32(holdId)]);
        await fail('cancel-after-execute', owner, 'cancel', [scU32(holdId), scAddress(owner.publicKey())]);
      }
      break;
    }
    case 'hold-cancel-owner': {
      const created = await call('request', owner, 'request', [scAddress(to), scI128(L * 2n)]);
      const holdId = Number(created.returnValue);
      const before = await balance();
      await call('cancel-owner', owner, 'cancel', [scU32(holdId), scAddress(owner.publicKey())]);
      assert((await balance()) === before, 'cancel must not move funds');
      await fail('execute-cancelled', recipient, 'execute', [scU32(holdId)]);
      break;
    }
    case 'hold-cancel-guardian': {
      const guardian = Keypair.fromSecret(w.guardianSigner.secret);
      const created = await call('request', owner, 'request', [scAddress(to), scI128(L * 2n)]);
      const holdId = Number(created.returnValue);
      const before = await balance();
      await call('cancel-guardian', guardian, 'cancel', [scU32(holdId), scAddress(guardian.publicKey())]);
      assert((await balance()) === before, 'guardian cancel must not move funds');
      break;
    }
    case 'non-guardian-cancel-fails': {
      const guardian = Keypair.fromSecret(w.guardianSigner.secret);
      const created = await call('request', owner, 'request', [scAddress(to), scI128(L * 2n)]);
      const holdId = Number(created.returnValue);
      await fail('cancel-attacker', attacker, 'cancel', [scU32(holdId), scAddress(attacker.publicKey())]);
      await call('cancel-guardian-cleanup', guardian, 'cancel', [scU32(holdId), scAddress(guardian.publicKey())]);
      break;
    }
    case 'pq-withdraw': {
      const amount = L * 2n;
      const nonce = await pqNonce();
      const before = await balance();
      const sig = signPq(pq, { action: ACTION.withdraw, nonce, to, amount, holdId: 0 });
      const cachedW = Boolean(w.steps['withdraw-pq']);
      await call('withdraw-pq', recipient, 'withdraw_pq', [scAddress(to), scI128(amount), scU64(nonce), scBytes(sig)]);
      if (!cachedW) assert((await balance()) === before - amount, 'balance after pq withdraw');
      assert((await pqNonce()) === nonce + 1, 'nonce consumed');
      break;
    }
    case 'pq-wrong-key-fails': {
      const wrong = pqKeygen(crypto.getRandomValues(new Uint8Array(32)));
      const nonce = await pqNonce();
      const sig = signPq(wrong, { action: ACTION.withdraw, nonce, to, amount: L, holdId: 0 });
      await fail('withdraw-wrong-key', recipient, 'withdraw_pq', [scAddress(to), scI128(L), scU64(nonce), scBytes(sig)]);
      break;
    }
    case 'pq-replay-fails': {
      const nonce = await pqNonce();
      const sig = signPq(pq, { action: ACTION.withdraw, nonce, to, amount: L, holdId: 0 });
      await call('withdraw-pq', recipient, 'withdraw_pq', [scAddress(to), scI128(L), scU64(nonce), scBytes(sig)]);
      await fail('withdraw-replay', recipient, 'withdraw_pq', [scAddress(to), scI128(L), scU64(nonce), scBytes(sig)]);
      break;
    }
    case 'pq-wrong-recipient-fails': {
      const nonce = await pqNonce();
      const sig = signPq(pq, { action: ACTION.withdraw, nonce, to, amount: L, holdId: 0 });
      await fail('withdraw-wrong-recipient', attacker, 'withdraw_pq',
        [scAddress(attacker.publicKey()), scI128(L), scU64(nonce), scBytes(sig)]);
      break;
    }
    case 'lockdown-blocks-and-end': {
      await call('lockdown', owner, 'lockdown', [scU64(600)]);
      await fail('spend-in-lockdown', owner, 'spend', [scAddress(to), scI128(L / 10n)]);
      await fail('request-in-lockdown', owner, 'request', [scAddress(to), scI128(L * 2n)]);
      const nonce = await pqNonce();
      const sig = signPq(pq, { action: ACTION.endLockdown, nonce });
      await call('end-lockdown', recipient, 'end_lockdown', [scU64(nonce), scBytes(sig)]);
      await call('spend-after-lockdown', owner, 'spend', [scAddress(to), scI128(L / 10n)]);
      break;
    }
    case 'set-guardians-pq': {
      const next = [state.pool.listedGuardians[(w.index + 1) % 6], state.pool.listedGuardians[(w.index + 2) % 6]];
      const nonce = await pqNonce();
      const sig = signPq(pq, {
        action: ACTION.setGuardians, nonce, extraHash: guardiansExtraHash(next),
      });
      await call('set-guardians', recipient, 'set_guardians', [scVecAddress(next), scU64(nonce), scBytes(sig)]);
      const cfg = await config();
      assert(JSON.stringify(cfg.guardians) === JSON.stringify(next), 'guardians updated');
      await fail('set-guardians-replay', recipient, 'set_guardians', [scVecAddress(next), scU64(nonce), scBytes(sig)]);
      break;
    }
    case 'rotate-pq-key': {
      const rotated = pqKeygen(Uint8Array.from(Buffer.from(w.rotatedSeedHex, 'hex')));
      const nonce = await pqNonce();
      const sig = signPq(pq, {
        action: ACTION.rotatePqKey, nonce, extraHash: rotateExtraHash(rotated.publicKey),
      });
      await call('rotate-key', recipient, 'rotate_pq_key', [scBytes(rotated.publicKey), scU64(nonce), scBytes(sig)]);
      const nonce2 = await pqNonce();
      const oldSig = signPq(pq, { action: ACTION.withdraw, nonce: nonce2, to, amount: L, holdId: 0 });
      await fail('withdraw-old-key', recipient, 'withdraw_pq', [scAddress(to), scI128(L), scU64(nonce2), scBytes(oldSig)]);
      const newSig = signPq(rotated, { action: ACTION.withdraw, nonce: nonce2, to, amount: L, holdId: 0 });
      await call('withdraw-new-key', recipient, 'withdraw_pq', [scAddress(to), scI128(L), scU64(nonce2), scBytes(newSig)]);
      break;
    }
    case 'set-daily-limit-pq': {
      const nonce = await pqNonce();
      const sig = signPq(pq, { action: ACTION.setDailyLimit, nonce, amount: L * 2n });
      await call('set-limit', recipient, 'set_daily_limit', [scI128(L * 2n), scU64(nonce), scBytes(sig)]);
      assert(BigInt((await config()).daily_limit) === L * 2n, 'limit updated');
      await call('spend-above-old-limit', owner, 'spend', [scAddress(to), scI128((L * 3n) / 2n)]);
      break;
    }
    case 'insufficient-balance': {
      // Vault holds 0.3L. Spend 0.5L is within the limit but unfunded.
      await fail('spend-unfunded', owner, 'spend', [scAddress(to), scI128(L / 2n)]);
      // Finding: request() does not check balance, so an unfunded hold
      // can be created; it can only fail later at execute time.
      const created = await call('request-unfunded', owner, 'request', [scAddress(to), scI128(L * 2n)]);
      const holdId = Number(created.returnValue);
      await call('cancel-unfunded-cleanup', owner, 'cancel', [scU32(holdId), scAddress(owner.publicKey())]);
      break;
    }
    case 'execute-before-unlock-fails': {
      const created = await call('request', owner, 'request', [scAddress(to), scI128(L * 2n)]);
      const holdId = Number(created.returnValue);
      await fail('execute-early', recipient, 'execute', [scU32(holdId)]);
      await call('cancel-cleanup', owner, 'cancel', [scU32(holdId), scAddress(owner.publicKey())]);
      break;
    }
    default:
      throw new Error(`unknown scenario ${w.scenario}`);
  }
  w.status = 'passed';
  w.error = null;
  w.finishedAt = new Date().toISOString();
  await saveState();
}

// ---------- summary ----------
async function writeSummary() {
  const wallets = state.wallets.slice(0, WALLET_COUNT);
  const byScenario = {};
  let totalTxs = 0; let totalFees = 0; let expectedFails = 0;
  for (const s of SCENARIOS) byScenario[s] = { assigned: 0, passed: 0, failed: 0, sampleTx: null, failures: [] };
  for (const w of wallets) {
    const bucket = byScenario[w.scenario];
    bucket.assigned += 1;
    if (w.status === 'passed') bucket.passed += 1;
    else if (w.status === 'failed') { bucket.failed += 1; bucket.failures.push({ wallet: w.index, error: w.error }); }
    for (const [step, r] of Object.entries(w.steps)) {
      if (r.hash) {
        totalTxs += 1;
        totalFees += r.feeStroops || 0;
        if (!bucket.sampleTx && !['deploy', 'init', 'deposit'].includes(step)) bucket.sampleTx = r.hash;
      }
      if (r.expectedFail) expectedFails += 1;
    }
  }
  const feeByStep = {};
  for (const w of wallets) for (const [step, r] of Object.entries(w.steps)) {
    if (!r.hash) continue;
    feeByStep[step] = feeByStep[step] || { txs: 0, totalFeeStroops: 0 };
    feeByStep[step].txs += 1; feeByStep[step].totalFeeStroops += r.feeStroops || 0;
  }
  for (const v of Object.values(feeByStep)) v.avgFeeXlm = v.totalFeeStroops / v.txs / 1e7;
  // Event sample: first wallet of each scenario, topics via getEvents.
  const eventSample = {};
  for (const sc of SCENARIOS) {
    const w = wallets.find((x) => x.scenario === sc && x.vaultId);
    if (!w) continue;
    try {
      const st = state.wallets[w.index];
      const ev = await server.getEvents({
        startLedger: st.steps.deploy.ledger,
        filters: [{ type: 'contract', contractIds: [w.vaultId] }], limit: 50,
      });
      eventSample[sc] = ev.events.map((e) => Buffer.from(e.topic[0]._value.data || e.topic[0]._value).toString());
    } catch (e) { eventSample[sc] = `error: ${String(e?.message || e).slice(0, 120)}`; }
  }
  const summary = {
    generatedAt: new Date().toISOString(),
    startedAt: state.startedAt,
    network: 'testnet',
    rpcUrl: 'https://soroban-testnet.stellar.org',
    vaultWasmHash: readDeployments().vaultWasmHash,
    walletCount: wallets.length,
    ownerType: 'software G-accounts (passkey path proven separately)',
    passed: wallets.filter((w) => w.status === 'passed').length,
    failed: wallets.filter((w) => w.status === 'failed').length,
    pending: wallets.filter((w) => w.status !== 'passed' && w.status !== 'failed').length,
    submittedTxs: totalTxs,
    expectedFailureSimulations: expectedFails,
    totalFeesStroops: totalFees,
    totalFeesXlm: totalFees / 1e7,
    fundingTxs: state.fundingTxs || [],
    activeRunSecsApprox: state.activeSecs || null,
    feeByStep,
    eventSample,
    scenarios: byScenario,
    wallets: wallets.map((w) => ({
      index: w.index, scenario: w.scenario, owner: w.owner.publicKey,
      recipient: w.recipient.publicKey, vault: w.vaultId,
      dailyLimitStroops: w.limitStroops, holdSecs: w.holdSecs,
      guardianCount: (w.guardians || []).length, status: w.status,
      txHashes: Object.fromEntries(Object.entries(w.steps).filter(([, r]) => r.hash).map(([k, r]) => [k, r.hash])),
    })),
  };
  writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2) + '\n');
  return summary;
}

// ---------- main ----------
ensureWallets();
await saveState();
const t0 = Date.now();
await fundAccounts();
const queue = state.wallets.slice(0, WALLET_COUNT).filter((w) => w.status !== 'passed');
console.log(`${queue.length} wallets to run, concurrency ${CONCURRENCY}`);
let done = state.wallets.slice(0, WALLET_COUNT).filter((w) => w.status === 'passed').length;
async function worker() {
  while (queue.length) {
    const w = queue.shift();
    try {
      await runWallet(w);
      done += 1;
      console.log(`[${done}/${WALLET_COUNT}] wallet ${w.index} ${w.scenario} PASS vault ${w.vaultId}`);
    } catch (e) {
      w.status = 'failed';
      w.error = String(e?.message || e).slice(0, 600);
      await saveState();
      done += 1;
      console.log(`[${done}/${WALLET_COUNT}] wallet ${w.index} ${w.scenario} FAIL: ${w.error}`);
    }
    await writeSummary();
  }
}
await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, queue.length)) }, worker));
state.activeSecs = (state.activeSecs || 0) + Math.round((Date.now() - t0) / 1000);
await saveState();
const summary = await writeSummary();
console.log(JSON.stringify({
  passed: summary.passed, failed: summary.failed, submittedTxs: summary.submittedTxs,
  expectedFailureSimulations: summary.expectedFailureSimulations,
  totalFeesXlm: summary.totalFeesXlm, durationSecs: Math.round((Date.now() - t0) / 1000),
}, null, 2));
if (summary.failed > 0) process.exitCode = 1;
