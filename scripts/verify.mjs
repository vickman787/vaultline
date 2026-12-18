// Vaultline evidence check. No keys, no funds, nothing submitted.
// Re-reads the deployment records in this repo and checks them against
// Stellar testnet (Soroban RPC simulation + Horizon) and the live site.
//
//   npm install   # once, for @stellar/stellar-sdk
//   node scripts/verify.mjs
//
// Exit code 0 only if every check passes.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Account, BASE_FEE, Contract, Networks, TransactionBuilder, rpc, scValToNative,
} from '@stellar/stellar-sdk';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const testnet = readJson('deployments/testnet.json');
const stress = readJson('deployments/stress-100.json');
const passkey = readJson('deployments/passkey-hello.json');

const RPC_URL = process.env.VAULTLINE_RPC_URL || testnet.rpcUrl || 'https://soroban-testnet.stellar.org';
const HORIZON = process.env.VAULTLINE_HORIZON_URL || 'https://horizon-testnet.stellar.org';
const SITE = process.env.VAULTLINE_SITE_URL || 'https://vaultline.verdiktlabs.site';
const server = new rpc.Server(RPC_URL);

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) { passed += 1; console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ''}`); }
  else { failed += 1; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function simulateRead(contractId, method) {
  // Any existing account works as the simulation source; nothing is signed.
  const source = testnet.demo.owner;
  let account;
  try { account = await server.getAccount(source); } catch { account = new Account(source, '0'); }
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(contractId).call(method))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  return scValToNative(sim.result.retval);
}

async function txSuccessful(hash) {
  const res = await fetch(`${HORIZON}/transactions/${hash}`);
  if (!res.ok) return { ok: false, detail: `Horizon HTTP ${res.status}` };
  const body = await res.json();
  return { ok: body.successful === true, detail: `ledger ${body.ledger}, fee ${body.fee_charged} stroops` };
}

console.log('Vaultline verify — testnet only, no keys, read-only\n');

console.log('Deployment records');
check('network is testnet', testnet.network === 'testnet' && stress.network === 'testnet');
check('demo vault id recorded', /^C[A-Z2-7]{55}$/.test(testnet.vaultContractId), testnet.vaultContractId);
check('spike contract id recorded', /^C[A-Z2-7]{55}$/.test(testnet.spikeContractId), testnet.spikeContractId);
check('spike tampered signature rejected (recorded)', testnet.spike.tamperedSignatureRejected === true);
check('spike wrong context rejected (recorded)', testnet.spike.wrongContextRejected === true);

console.log('\nLive site');
try {
  const res = await fetch(SITE, { redirect: 'follow' });
  const text = await res.text();
  check('live site returns 200', res.status === 200, `${SITE} -> ${res.status}`);
  check('live site serves Vaultline', /vaultline/i.test(text));
} catch (e) {
  check('live site returns 200', false, String(e.message || e));
  check('live site serves Vaultline', false, 'unreachable');
}

console.log('\nDemo vault on chain (RPC simulation, unsigned)');
try {
  const health = await server.getHealth();
  check('Soroban RPC healthy', health.status === 'healthy', `latest ledger ${health.latestLedger}`);
} catch (e) {
  check('Soroban RPC healthy', false, String(e.message || e));
}
try {
  const config = await simulateRead(testnet.vaultContractId, 'config');
  check('config() owner matches record', config.owner === testnet.demo.owner, config.owner);
  check('config() guardian matches record',
    Array.isArray(config.guardians) && config.guardians.includes(testnet.demo.guardian),
    (config.guardians || []).join(', ') || 'none');
  check('config() daily limit matches record',
    BigInt(config.daily_limit) === BigInt(testnet.demo.dailyLimitStroops),
    `${config.daily_limit} stroops`);
  check('config() hold seconds matches record',
    Number(config.hold_secs) === testnet.demo.holdSecs, `${config.hold_secs}s demo hold`);
  const pqLen = config.pq_pubkey?.length ?? 0;
  check('config() ML-DSA-65 public key is 1,952 bytes', pqLen === 1952, `${pqLen} bytes`);
  const balance = await simulateRead(testnet.vaultContractId, 'balance');
  check('balance() reads on chain', BigInt(balance) >= 0n, `${balance} stroops (${Number(balance) / 1e7} XLM)`);
  const spent = await simulateRead(testnet.vaultContractId, 'spent_today');
  check('spent_today() reads on chain', BigInt(spent) >= 0n, `${spent} stroops`);
} catch (e) {
  check('demo vault simulation', false, String(e.message || e));
}

console.log('\nProof transactions on Horizon (successful = true)');
const proofTxs = [
  ['spike ML-DSA verify', testnet.spike.verifyTx],
  ['vault deploy', testnet.vaultDeployTx],
  ...Object.entries(testnet.demo.txs).map(([name, tx]) => [`demo ${name}`, tx.hash]),
  ...Object.entries(passkey.txs).map(([name, tx]) => [`passkey ${name}`, tx.hash]),
];
for (const [name, hash] of proofTxs) {
  try {
    const { ok, detail } = await txSuccessful(hash);
    check(`${name} ${hash.slice(0, 8)}…`, ok, detail);
  } catch (e) {
    check(`${name} ${hash.slice(0, 8)}…`, false, String(e.message || e));
  }
}

console.log('\n100-wallet scenario run (deployments/stress-100.json)');
const scenarios = Object.values(stress.scenarios);
check('100 wallets, 100 passed, 0 failed',
  stress.walletCount === 100 && stress.passed === 100 && stress.failed === 0,
  `${stress.passed}/${stress.walletCount} passed`);
check('17 scenarios, assignments sum to 100',
  scenarios.length === 17 && scenarios.reduce((a, s) => a + s.assigned, 0) === 100,
  `${scenarios.length} scenarios`);
check('every scenario fully passed',
  scenarios.every((s) => s.passed === s.assigned && s.failed === 0));
check('submitted transactions recorded', stress.submittedTxs === 458, `${stress.submittedTxs} txs`);
check('expected-failure simulations recorded', stress.expectedFailureSimulations === 81,
  `${stress.expectedFailureSimulations} simulations`);
check('fees add up',
  Math.abs(stress.totalFeesStroops / 1e7 - stress.totalFeesXlm) < 1e-9,
  `${stress.totalFeesXlm} XLM total`);
check('every wallet has a vault address',
  Array.isArray(stress.wallets) && stress.wallets.length === 100
    && stress.wallets.every((w) => /^C[A-Z2-7]{55}$/.test(w.vault || w.vaultId || '')));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
