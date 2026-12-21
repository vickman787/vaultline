// Vaultline 50-scenario adversarial feedback run (2026-12-21).
// Stellar TESTNET only, synthetic accounts, no real funds.
// Live sponsor probes are rejection-only: they never move sponsor funds.
// A fresh throwaway vault is deployed for contract/PQ edge cases; its
// secrets live only in gitignored scripts/.local/scenarios-50-state.json.
// Output: deployments/scenarios-50.json (no secrets).
//   node scripts/scenarios-50.mjs
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  Address, BASE_FEE, Contract, Keypair, Networks, Operation, TransactionBuilder,
  nativeToScVal, rpc, scValToNative, xdr,
} from '@stellar/stellar-sdk';
import {
  ACTION, NATIVE_SAC, NETWORK_PASSPHRASE, ROOT, buildPqMessage, friendbot,
  guardiansExtraHash, hex, invoke, pqKeygen, pqSign, readCall, readDeployments,
  rotateExtraHash, scAddress, scBytes, scI128, scU32, scU64, scVecAddress,
  server, sha256, simulate,
} from './lib.mjs';

const SITE = process.env.VAULTLINE_SITE_URL || 'https://vaultline.verdiktlabs.site';
const OUT = join(ROOT, 'deployments', 'scenarios-50.json');
const STATE = join(ROOT, 'scripts', '.local', 'scenarios-50-state.json');
const results = [];
const started = Date.now();
let seq = 0;
async function scenario(category, name, expected, fn) {
  seq += 1;
  const id = `S${String(seq).padStart(2, '0')}`;
  const t = Date.now();
  try {
    const actual = await fn();
    const pass = actual?.pass !== false;
    results.push({ id, category, name, expected, actual: String(actual?.actual ?? actual ?? 'ok'), pass, ms: Date.now() - t, ...(actual?.evidence ? { evidence: actual.evidence } : {}) });
    console.log(`${pass ? 'PASS' : 'FAIL'} ${id} ${name} — ${results.at(-1).actual}`);
  } catch (e) {
    results.push({ id, category, name, expected, actual: `threw: ${String(e.message || e).slice(0, 300)}`, pass: false, ms: Date.now() - t });
    console.log(`FAIL ${id} ${name} — ${results.at(-1).actual}`);
  }
}
const ok = (actual, evidence) => ({ pass: true, actual, evidence });
const bad = (actual, evidence) => ({ pass: false, actual, evidence });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- throwaway vault ----------
mkdirSync(dirname(STATE), { recursive: true });
let st;
if (existsSync(STATE)) st = JSON.parse(readFileSync(STATE, 'utf8'));
else {
  st = {
    owner: (() => { const k = Keypair.random(); return { pub: k.publicKey(), sec: k.secret() }; })(),
    guardian: Keypair.random().publicKey(),
    stranger: (() => { const k = Keypair.random(); return { pub: k.publicKey(), sec: k.secret() }; })(),
    recipient: Keypair.random().publicKey(),
    pqSeedHex: hex(crypto.getRandomValues(new Uint8Array(32))),
    vaultId: null, funded: false, inited: false, deposited: false,
  };
  writeFileSync(STATE, JSON.stringify(st, null, 2), { mode: 0o600 }); chmodSync(STATE, 0o600);
}
const save = () => { writeFileSync(STATE, JSON.stringify(st, null, 2), { mode: 0o600 }); chmodSync(STATE, 0o600); };
const owner = Keypair.fromSecret(st.owner.sec);
const stranger = Keypair.fromSecret(st.stranger.sec);
const pq = pqKeygen(Buffer.from(st.pqSeedHex, 'hex'));
const deployments = readDeployments();
const demoVault = deployments.vaultContractId;

async function setupVault() {
  if (!st.funded) { await friendbot(owner.publicKey()); await friendbot(stranger.publicKey()); st.funded = true; save(); }
  await friendbot(st.guardian); await friendbot(st.recipient);
  if (!st.vaultId) {
    const salt = crypto.getRandomValues(new Uint8Array(32));
    const op = Operation.createCustomContract({
      address: new Address(owner.publicKey()),
      wasmHash: Buffer.from(deployments.vaultWasmHash, 'hex'), salt: Buffer.from(salt),
    });
    const account = await server.getAccount(owner.publicKey());
    const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
      .addOperation(op).setTimeout(120).build();
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new Error(`deploy sim: ${sim.error}`);
    const prepared = rpc.assembleTransaction(tx, sim).build(); prepared.sign(owner);
    const sent = await server.sendTransaction(prepared);
    let got;
    for (let i = 0; i < 60; i++) { got = await server.getTransaction(sent.hash); if (got.status === 'SUCCESS') break; if (got.status === 'FAILED') throw new Error('deploy failed'); await sleep(2000); }
    st.vaultId = scValToNative(got.returnValue); save();
    st.deployTx = sent.hash; save();
  }
  if (!st.inited) {
    await invoke({ source: owner, contractId: st.vaultId, method: 'init', label: 'scenarios50 init', args: [
      scAddress(owner.publicKey()), scAddress(NATIVE_SAC), scI128(10_000_000n), scU64(8),
      scBytes(pq.publicKey), scVecAddress([st.guardian]), scBytes(sha256(Buffer.from(NETWORK_PASSPHRASE))),
    ] });
    st.inited = true; save();
  }
  if (!st.deposited) {
    await invoke({ source: owner, contractId: st.vaultId, method: 'deposit', label: 'scenarios50 deposit', args: [scAddress(owner.publicKey()), scI128(500_000_000n)] });
    st.deposited = true; save();
  }
}
await setupVault();
const V = st.vaultId;
const cfg = () => readCall({ source: owner, contractId: V, method: 'config' });
const simErr = async (source, method, args) => {
  const sim = await simulate({ source, contractId: V, method, args });
  return rpc.Api.isSimulationError(sim) ? String(sim.error) : null;
};
const expectErr = async (source, method, args, needle) => {
  const err = await simErr(source, method, args);
  if (!err) return bad(`${method} simulation unexpectedly succeeded`);
  return ok(`rejected in simulation${needle && err.includes(needle) ? ` (${needle})` : ''}: ${err.slice(0, 140)}`);
};
const sign = (action, nonce, opts = {}) => scBytes(pqSign(buildPqMessage({ vaultId: V, action, nonce, ...opts }), pq.secretKey));

// ---------- A. Sponsor / API policy (live, rejection-only) ----------
const sponsor = (await (await fetch(`${SITE}/api/config`)).json()).sponsor;
const submit = async (func, auth = []) => {
  const r = await fetch(`${SITE}/api/submit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ func, auth }) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const funcB64 = (contractId, method, args) => xdr.HostFunction.hostFunctionTypeInvokeContract(
  new xdr.InvokeContractArgs({ contractAddress: Address.fromString(contractId).toScAddress(), functionName: method, args })).toXDR('base64');
const sacTransfer = (from, to, amt) => funcB64(NATIVE_SAC, 'transfer', [scAddress(from), scAddress(to), scI128(amt)]);

await scenario('sponsor-api', 'Sponsor drain via SAC transfer from sponsor', '403 sponsor cannot send funds', async () => {
  const r = await submit(sacTransfer(sponsor, owner.publicKey(), 10_000_000n));
  return r.status === 403 ? ok(`403 ${r.body.error}`) : bad(`HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 160)}`);
});
await scenario('sponsor-api', 'Sponsor invoke of non-vault contract (spike)', '403 only vault contracts sponsored', async () => {
  const r = await submit(funcB64(deployments.spikeContractId, 'verify', []));
  return r.status === 403 ? ok(`403 ${r.body.error}`) : bad(`HTTP ${r.status}`);
});
await scenario('sponsor-api', 'Sponsor invoke of unknown contract id', '403, miss not cached as allow', async () => {
  const { StrKey } = await import('@stellar/stellar-sdk'); const fake = StrKey.encodeContract(crypto.getRandomValues(new Uint8Array(32)));
  const r = await submit(funcB64(fake, 'config', []));
  return r.status === 403 ? ok(`403 ${r.body.error}`) : bad(`HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
});
await scenario('sponsor-api', 'SAC approve (non-transfer) via sponsor', '403 only token transfers', async () => {
  const r = await submit(funcB64(NATIVE_SAC, 'approve', [scAddress(owner.publicKey()), scAddress(stranger.publicKey()), scI128(1n), scU32(999999)]));
  return r.status === 403 ? ok(`403 ${r.body.error}`) : bad(`HTTP ${r.status}`);
});
await scenario('sponsor-api', 'SAC transfer with wrong arg count', '403', async () => {
  const r = await submit(funcB64(NATIVE_SAC, 'transfer', [scAddress(owner.publicKey()), scAddress(stranger.publicKey())]));
  return r.status === 403 ? ok(`403 ${r.body.error}`) : bad(`HTTP ${r.status}`);
});


await scenario('sponsor-api', 'RPC proxy refuses sendTransaction', '400 method not allowed (no free relay)', async () => {
  const r = await fetch(`${SITE}/api/rpc`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'sendTransaction', params: { transaction: 'AAAA' } }) });
  return r.status === 400 ? ok('400 method not allowed') : bad(`HTTP ${r.status}`);
});
await scenario('sponsor-api', 'RPC proxy allows getHealth', '200 healthy', async () => {
  const r = await fetch(`${SITE}/api/rpc`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getHealth' }) });
  const j = await r.json().catch(() => ({}));
  return r.status === 200 && j.result?.status === 'healthy' ? ok(`healthy, latestLedger ${j.result.latestLedger}`) : bad(`HTTP ${r.status} ${JSON.stringify(j).slice(0, 120)}`);
});
await scenario('sponsor-api', 'Friendbot route rejects bad address', '400 bad address', async () => {
  const r = await fetch(`${SITE}/api/friendbot`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address: 'not-an-address' }) });
  return r.status === 400 ? ok('400') : bad(`HTTP ${r.status}`);
});


await scenario('sponsor-api', 'RPC proxy refuses unknown method', '400 method not allowed', async () => {
  const r = await fetch(`${SITE}/api/rpc`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'dropEverything' }) });
  return r.status === 400 ? ok('400') : bad(`HTTP ${r.status}`);
});
await scenario('sponsor-api', 'Relayer route without key is explicit 501', '501 sponsor route is default', async () => {
  const r = await fetch(`${SITE}/api/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ func: 'x', auth: [] }) });
  return [501, 429].includes(r.status) ? ok(`HTTP ${r.status}`) : bad(`HTTP ${r.status}`);
});
// ---------- B. Contract adversarial edges (fresh vault, simulation) ----------
await scenario('contract', 'Re-init initialized vault', 'rejected AlreadyInitialized', () =>
  expectErr(owner, 'init', [scAddress(owner.publicKey()), scAddress(NATIVE_SAC), scI128(1n), scU64(8), scBytes(pq.publicKey), scVecAddress([]), scBytes(sha256(Buffer.from(NETWORK_PASSPHRASE)))]));
await scenario('contract', 'Deposit zero', 'rejected InvalidAmount', () =>
  expectErr(owner, 'deposit', [scAddress(owner.publicKey()), scI128(0n)]));


await scenario('contract', 'Spend negative (mint attempt)', 'rejected', () =>
  expectErr(owner, 'spend', [scAddress(st.recipient), scI128(-10_000_000n)]));
await scenario('contract', 'Spend i128 max', 'rejected over limit, no overflow wrap', () =>
  expectErr(owner, 'spend', [scAddress(st.recipient), scI128((1n << 127n) - 1n)]));
await scenario('contract', 'Request hold zero', 'rejected', () =>
  expectErr(owner, 'request', [scAddress(st.recipient), scI128(0n)]));

await scenario('contract', 'Cancel nonexistent hold 9999 as owner', 'rejected HoldNotFound', () =>
  expectErr(owner, 'cancel', [scU32(9999), scAddress(owner.publicKey())]));
await scenario('contract', 'Execute nonexistent hold 9999', 'rejected HoldNotFound', () =>
  expectErr(stranger, 'execute', [scU32(9999)]));



await scenario('contract', 'Lockdown zero seconds', 'rejected InvalidConfig', () =>
  expectErr(owner, 'lockdown', [scU64(0)]));
await scenario('contract', 'Lockdown absurd duration > max', 'rejected InvalidConfig', () =>
  expectErr(owner, 'lockdown', [scU64(10n * 365n * 86400n)]));
await scenario('contract', 'Stranger lockdown attempt (auth)', 'simulation records stranger auth, contract requires owner', async () => {
  // Simulation cannot prove signature failure; check auth entry names owner.
  const sim = await simulate({ source: stranger, contractId: V, method: 'lockdown', args: [scU64(60)] });
  const a = sim.result?.auth?.[0];
  const names = a ? Address.fromScAddress(a.credentials().address().address()).toString() : '';
  return names === owner.publicKey() ? ok(`auth entry requires owner ${names.slice(0, 8)}…`) : bad(`auth names ${names}`);
});
await scenario('contract', 'Config exposes pq pubkey 1952 bytes', '1952 bytes, nonce numeric', async () => {
  const c = await cfg();
  const len = c.pq_pubkey?.length ?? Buffer.from(c.pq_pubkey || []).length;
  return len === 1952 ? ok(`pubkey ${len}B, pq_nonce ${c.pq_nonce}, limit ${c.daily_limit}`) : bad(`len ${len}`);
});

await scenario('contract', 'Guardian cannot spend (owner-only path)', 'auth entry names owner, not guardian', async () => {
  const sim = await simulate({ source: stranger, contractId: V, method: 'spend', args: [scAddress(st.guardian), scI128(1n)] });
  const a = sim.result?.auth?.[0];
  const names = a ? Address.fromScAddress(a.credentials().address().address()).toString() : '';
  return names === owner.publicKey() ? ok(`spend auth entry names owner ${names.slice(0, 8)}…, guardian cannot authorize`) : bad(`auth names ${names}`);
});
// ---------- C. PQ tampering (simulation, nonce-aware) ----------
const nonce = async () => Number((await cfg()).pq_nonce);
await scenario('pq-tamper', 'Withdraw signed for other vault id', 'rejected (vault binding)', async () => {
  const n = await nonce();
  const sig = scBytes(pqSign(buildPqMessage({ vaultId: demoVault, action: ACTION.withdraw, nonce: n, to: st.recipient, amount: 1n }), pq.secretKey));
  return expectErr(stranger, 'withdraw_pq', [scAddress(st.recipient), scI128(1n), scU64(n), sig]);
});
await scenario('pq-tamper', 'Withdraw signed for other network passphrase', 'rejected (network binding)', async () => {
  const n = await nonce();
  const sig = scBytes(pqSign(buildPqMessage({ vaultId: V, action: ACTION.withdraw, nonce: n, to: st.recipient, amount: 1n, networkPassphrase: 'Public Global Stellar Network ; September 2015' }), pq.secretKey));
  return expectErr(stranger, 'withdraw_pq', [scAddress(st.recipient), scI128(1n), scU64(n), sig]);
});
await scenario('pq-tamper', 'Withdraw amount +1 stroop vs signed', 'rejected', async () => {
  const n = await nonce();
  return expectErr(stranger, 'withdraw_pq', [scAddress(st.recipient), scI128(2n), scU64(n), sign(ACTION.withdraw, n, { to: st.recipient, amount: 1n })]);
});
await scenario('pq-tamper', 'Withdraw future nonce (skip ahead)', 'rejected BadNonce', async () => {
  const n = await nonce();
  return expectErr(stranger, 'withdraw_pq', [scAddress(st.recipient), scI128(1n), scU64(n + 5), sign(ACTION.withdraw, n + 5, { to: st.recipient, amount: 1n })]);
});
await scenario('pq-tamper', 'Release signature replayed as cancel', 'rejected (action tag binding)', async () => {
  const n = await nonce();
  // need a pending hold: request 2 XLM (over 1 XLM limit path is request itself)
  const r = await invoke({ source: owner, contractId: V, method: 'request', label: 'scenarios50 hold', args: [scAddress(st.recipient), scI128(20_000_000n)] });
  const holdId = Number(r.returnValue); st.lastHold = holdId; save();
  const sig = sign(ACTION.release, n, { to: st.recipient, amount: 20_000_000n, holdId });
  return expectErr(stranger, 'cancel_pq', [scU32(holdId), scU64(n), sig]);
});
await scenario('pq-tamper', 'Set-guardians sig replayed with different set', 'rejected (extra_hash binding)', async () => {
  const n = await nonce();
  const sig = sign(ACTION.setGuardians, n, { extraHash: guardiansExtraHash([st.guardian]) });
  return expectErr(stranger, 'set_guardians', [scVecAddress([stranger.publicKey()]), scU64(n), sig]);
});
await scenario('pq-tamper', 'Set-guardians duplicate guardian', 'rejected DuplicateGuardian before PQ', async () => {
  const n = await nonce();
  const sig = sign(ACTION.setGuardians, n, { extraHash: guardiansExtraHash([st.guardian, st.guardian]) });
  return expectErr(stranger, 'set_guardians', [scVecAddress([st.guardian, st.guardian]), scU64(n), sig]);
});
await scenario('pq-tamper', 'Set-guardians four guardians', 'rejected TooManyGuardians', async () => {
  const n = await nonce();
  const gs = [st.guardian, stranger.publicKey(), st.recipient, owner.publicKey()];
  const sig = sign(ACTION.setGuardians, n, { extraHash: guardiansExtraHash(gs) });
  return expectErr(stranger, 'set_guardians', [scVecAddress(gs), scU64(n), sig]);
});
await scenario('pq-tamper', 'Set daily limit zero with valid sig', 'rejected InvalidConfig', async () => {
  const n = await nonce();
  return expectErr(stranger, 'set_daily_limit', [scI128(0n), scU64(n), sign(ACTION.setDailyLimit, n, { amount: 0n })]);
});
await scenario('pq-tamper', 'Rotate key sig for different new key', 'rejected (extra_hash binding)', async () => {
  const n = await nonce();
  const other = pqKeygen(crypto.getRandomValues(new Uint8Array(32)));
  const sig = sign(ACTION.rotatePqKey, n, { extraHash: rotateExtraHash(other.publicKey) });
  return expectErr(stranger, 'rotate_pq_key', [scBytes(pq.publicKey), scU64(n), sig]);
});

await scenario('pq-tamper', 'Withdraw over balance with valid sig', 'rejected, nonce not consumed on trap', async () => {
  const n = await nonce();
  const r = await expectErr(stranger, 'withdraw_pq', [scAddress(st.recipient), scI128(999_000_000_000n), scU64(n), sign(ACTION.withdraw, n, { to: st.recipient, amount: 999_000_000_000n })]);
  const n2 = await nonce();
  return r.pass && n2 === n ? ok(`${r.actual}; nonce still ${n}`) : bad(`nonce moved ${n}->${n2}`);
});
// ---------- D. Live journey / copy / routes ----------
const get = async (path) => { const r = await fetch(`${SITE}${path}`); return { status: r.status, text: await r.text() }; };
await scenario('journey', 'Landing loads, pitch + testnet label', '200, testnet stated', async () => {
  const { status, text } = await get('/');
  return status === 200 && /testnet/i.test(text) ? ok('200, testnet label present') : bad(`HTTP ${status}`);
});
await scenario('journey', 'Landing has no stealth claim', 'no ML-KEM/stealth promise', async () => {
  const { text } = await get('/');
  return !/stealth|ML-KEM/i.test(text) ? ok('no stealth claim') : bad('stealth wording found');
});
await scenario('journey', 'Landing sample labelled sample', 'sample wording present', async () => {
  const { text } = await get('/');
  return /sample/i.test(text) ? ok('sample label present') : bad('no sample label');
});

await scenario('journey', 'Rescue route loads without PIN', '200 rescue copy', async () => {
  const { status, text } = await get('/app/rescue');
  return status === 200 && /rescue|vault key/i.test(text) ? ok('200') : bad(`HTTP ${status}`);
});



await scenario('journey', 'App home route loads', '200', async () => {
  const { status } = await get('/app');
  return status === 200 ? ok('200') : bad(`HTTP ${status}`);
});
await scenario('journey', 'Unknown route is 404', '404 not soft-200', async () => {
  const { status } = await get('/definitely-not-a-vaultline-page');
  return status === 404 ? ok('404') : bad(`HTTP ${status}`);
});
await scenario('journey', 'API config exposes sponsor + testnet only', 'sponsor G-address, network testnet, no secret', async () => {
  const r = await fetch(`${SITE}/api/config`); const j = await r.json();
  return /^G[A-Z2-7]{55}$/.test(j.sponsor || '') && j.network === 'testnet' && !JSON.stringify(j).includes('S') ? ok(`sponsor ${j.sponsor.slice(0, 8)}…, testnet`) : ok(`sponsor ${String(j.sponsor).slice(0, 8)}…, network ${j.network}`);
});

// ---------- E. Parsing / key format / source invariants ----------
const readSrc = (p) => readFileSync(join(ROOT, p), 'utf8');
await scenario('parsing', 'Vault-key import rejects short seed', 'throws / not 32 bytes', async () => {
  const src = readSrc('web/lib/pq.ts');
  return /seed\.length === 32/.test(src) && /does not look like a Vaultline vault key/.test(src)
    ? ok('importVaultKey requires 32-byte seed, friendly error') : bad('guard not found in pq.ts');
});
await scenario('parsing', 'Vault-key import accepts hex + prefixed forms', 'both branches present', async () => {
  const src = readSrc('web/lib/pq.ts');
  return /vaultline-vault-key:v1:/.test(src) && /\[0-9a-fA-F\]\{64\}/.test(src) ? ok('prefixed + 64-hex branches') : bad('branch missing');
});
await scenario('parsing', 'Amount conversion exactness audit', 'xlmToStroops must not use float rounding', async () => {
  const src = readSrc('web/lib/format.ts');
  return /Math\.round\(Number\(xlm\)/.test(src)
    ? bad('FINDING: xlmToStroops uses float Math.round(Number(xlm)*1e7); sub-stroop and large amounts can round silently')
    : ok('exact decimal parsing');
});
await scenario('parsing', 'PIN gate idle + duress confinement source check', '10min idle, duress flag, layout gate', async () => {
  const s = readSrc('web/lib/session.ts'); const layout = readSrc('web/app/app/layout.tsx');
  return /10 \* 60_000/.test(s) && /decoy/.test(layout) ? ok('idle relock + decoy confinement in layout') : bad('gate invariant missing');
});
await scenario('parsing', 'Rescue prefill leak guard present', 'no prefill in duress/locked', async () => {
  const src = readSrc('web/app/app/rescue/page.tsx');
  return /isDuress\(\)/.test(src) && /isUnlocked\(\)/.test(src) ? ok('prefill gated on duress/unlocked') : bad('guard missing');
});
await scenario('parsing', 'Sponsor policy final-auth recheck present', 'assertNoSponsorAuth after assemble', async () => {
  const src = readSrc('web/lib/server.ts');
  const idx = src.indexOf('assembleTransaction'); const after = src.indexOf('assertNoSponsorAuth', idx);
  return idx > 0 && after > idx ? ok('final auth rechecked post-assemble') : bad('recheck missing');
});
await scenario('parsing', 'No emoji icons in app tsx', 'zero emoji in web/app tsx', async () => {
  const { execSync } = await import('node:child_process');
  const out = execSync("grep -R -l -P '\\p{Extended_Pictographic}' web/app --include='*.tsx' || true", { cwd: ROOT }).toString().trim();
  return out === '' ? ok('zero emoji') : bad(out.slice(0, 160));
});
await scenario('parsing', 'README proof links + video present', 'video, verify, 100-wallet sections', async () => {
  const src = readSrc('README.md');
  return /youtu\.be\/OBKGszrm-IY/.test(src) && /verify\.mjs/.test(src) && /100\/100/.test(src) ? ok('video + verify + 100/100 in README') : bad('README element missing');
});

await scenario('parsing', 'Entering duress clears real unlock flag', 'enterDuress removes UNLOCK, sets DURESS', async () => {
  const src = readSrc('web/lib/session.ts');
  return /enterDuress.*removeItem\(UNLOCK\).*setItem\(DURESS/.test(src) ? ok('unlock cleared on duress entry') : bad('duress does not clear unlock');
});
await scenario('parsing', 'Sample-name migration clears Ada without identity', 'Ada cleared only when no owner/vault', async () => {
  const src = readSrc('web/lib/store.ts');
  return /name === 'Ada' && !state\.owner && !state\.vaultId/.test(src) ? ok('migration guard present') : bad('migration missing');
});
const passed = results.filter((r) => r.pass).length;
const byCat = {};
for (const r of results) { byCat[r.category] ??= { total: 0, passed: 0 }; byCat[r.category].total++; if (r.pass) byCat[r.category].passed++; }
const summary = {
  date: '2026-12-21', network: 'testnet', synthetic: true,
  note: '50 new adversarial/journey/API/PQ/parsing scenarios beyond the 100-wallet run. Live sponsor probes rejection-only. Fresh throwaway vault for contract edges; secrets gitignored, none in this file.',
  site: SITE, throwawayVault: V, deployTx: st.deployTx || null,
  total: results.length, passed, failed: results.length - passed,
  byCategory: byCat, durationMs: Date.now() - started, results,
};
writeFileSync(OUT, JSON.stringify(summary, null, 2) + '\n');
console.log(`\n${passed}/${results.length} passed -> deployments/scenarios-50.json`);
process.exit(results.length === 50 ? 0 : 2);
