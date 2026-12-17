// Vaultline testnet demo sequence (brief §1 story, contract level).
// Owner/guardian/recipient are friendbot-funded testnet accounts; secrets
// stay in gitignored scripts/.local/. Amounts are XLM (stroops on-chain).
// Set DEMO_WAIT_EXECUTE=1 to also wait out the 120s demo hold and execute it.
import {
  ACTION, Keypair, NATIVE_SAC, NETWORK_PASSPHRASE, STROOPS, buildPqMessage,
  friendbot, hex, invoke, loadLocal, pqKeygen, pqSign, readDeployments,
  scAddress, scBytes, scI128, scU32, scU64, scVecAddress, sha256, simulate,
  writeDeployments,
} from './lib.mjs';
import { rpc, scValToNative } from '@stellar/stellar-sdk';

const deployments = readDeployments();
const vaultId = deployments.vaultContractId;
if (!vaultId) throw new Error('run scripts/deploy.sh first');

const accounts = loadLocal('demo-accounts.json', () => {
  const make = () => { const kp = Keypair.random(); return { publicKey: kp.publicKey(), secret: kp.secret() }; };
  return { owner: make(), guardian: make(), recipient: make() };
});
const seedRec = loadLocal('demo-pq-seed.json', () => ({
  seedHex: hex(crypto.getRandomValues(new Uint8Array(32))),
}));
const pq = pqKeygen(Uint8Array.from(Buffer.from(seedRec.seedHex, 'hex')));

for (const a of Object.values(accounts)) await friendbot(a.publicKey);
const owner = Keypair.fromSecret(accounts.owner.secret);
const guardian = Keypair.fromSecret(accounts.guardian.secret);
const recipient = Keypair.fromSecret(accounts.recipient.secret);
console.log('vault', vaultId);
console.log('owner', accounts.owner.publicKey);
console.log('guardian', accounts.guardian.publicKey);
console.log('recipient', accounts.recipient.publicKey);

const txs = {};
const call = async (label, source, method, args) => {
  const r = await invoke({ source, contractId: vaultId, method, args, label });
  txs[label] = { hash: r.hash, feeStroops: r.feeStroops, txSizeBytes: r.txSizeBytes, cpuInstructions: r.cpuInstructions };
  return r;
};
const read = async (method, args = []) => {
  const sim = await simulate({ source: owner, contractId: vaultId, method, args });
  if (rpc.Api.isSimulationError(sim)) throw new Error(`${method}: ${sim.error}`);
  return scValToNative(sim.result.retval);
};

// 1. Init (once per deployed vault; redeploy for a fresh vault).
let config = await read('config').catch(() => null);
if (!config) {
  await call('init', owner, 'init', [
    scAddress(accounts.owner.publicKey),
    scAddress(NATIVE_SAC),
    scI128(100n * STROOPS), // daily limit 100 XLM
    scU64(120), // demo hold: 2 minutes (24h in production)
    scBytes(pq.publicKey),
    scVecAddress([accounts.guardian.publicKey]),
    scBytes(sha256(Buffer.from(NETWORK_PASSPHRASE, 'utf8'))),
  ]);
  config = await read('config');
} else {
  console.log('vault already initialized, reusing (owner', config.owner, ')');
  if (config.owner !== accounts.owner.publicKey) {
    throw new Error('vault owner is not the demo owner; run scripts/deploy.sh for a fresh vault');
  }
}

// 2. Deposit 1,000 XLM.
await call('deposit', owner, 'deposit', [scAddress(accounts.owner.publicKey), scI128(1000n * STROOPS)]);
console.log('vault balance (stroops):', (await read('balance')).toString());

// 3. Spend 15 XLM under the daily limit (passkey/owner auth in the app).
await call('spend', owner, 'spend', [scAddress(accounts.recipient.publicKey), scI128(15n * STROOPS)]);

// 4. Over-limit 400 XLM -> hold; guardian cancels it.
const hold1 = await call('holdCreated', owner, 'request', [scAddress(accounts.recipient.publicKey), scI128(400n * STROOPS)]);
console.log('hold id', hold1.returnValue);
await call('guardianCancel', guardian, 'cancel', [scU32(hold1.returnValue), scAddress(accounts.guardian.publicKey)]);

// 4b. Third hold, cancelled with the vault key alone (cancel_pq, Fix 3):
//     no phone, no guardian. Fee payer is the recipient.
const holdPq = await call('holdPqCreated', owner, 'request', [scAddress(accounts.recipient.publicKey), scI128(400n * STROOPS)]);
{
  const cfg0 = await read('config');
  const n0 = Number(cfg0.pq_nonce);
  const cancelMsg = buildPqMessage({
    vaultId, action: ACTION.cancel, nonce: n0,
    to: accounts.recipient.publicKey, amount: 400n * STROOPS, holdId: holdPq.returnValue,
  });
  await call('cancelPq', recipient, 'cancel_pq', [
    scU32(holdPq.returnValue), scU64(n0), scBytes(pqSign(cancelMsg, pq.secretKey)),
  ]);
  const cancelled = await read('hold', [scU32(holdPq.returnValue)]);
  console.log('cancel_pq hold status:', cancelled.status);
  if (cancelled.status !== 'Cancelled' && cancelled.status !== 2) throw new Error('cancel_pq did not cancel');
}

// 5. Second hold, left to mature for the execute proof.
const hold2 = await call('hold2Created', owner, 'request', [scAddress(accounts.recipient.publicKey), scI128(400n * STROOPS)]);
const hold2State = await read('hold', [scU32(hold2.returnValue)]);
console.log('hold2 unlock_at', hold2State.unlock_at.toString());

// 6. Instant 400 XLM withdrawal authorized only by the ML-DSA vault key.
//    Fee payer is the recipient: the PQ signature is the authorization.
config = await read('config');
let nonce = Number(config.pq_nonce);
const withdrawMsg = buildPqMessage({
  vaultId, action: ACTION.withdraw, nonce,
  to: accounts.recipient.publicKey, amount: 400n * STROOPS, holdId: 0,
});
await call('pqWithdraw', recipient, 'withdraw_pq', [
  scAddress(accounts.recipient.publicKey), scI128(400n * STROOPS),
  scU64(nonce), scBytes(pqSign(withdrawMsg, pq.secretKey)),
]);
nonce += 1;

// 7. Lockdown (duress path): spend must fail, then vault key ends it.
await call('lockdown', owner, 'lockdown', [scU64(300)]);
const lockedSpend = await simulate({
  source: owner, contractId: vaultId, method: 'spend',
  args: [scAddress(accounts.recipient.publicKey), scI128(STROOPS)],
});
console.log('spend during lockdown rejected:', Boolean(lockedSpend.error));
if (!lockedSpend.error) throw new Error('spend during lockdown unexpectedly succeeded');
const endMsg = buildPqMessage({ vaultId, action: ACTION.endLockdown, nonce });
await call('endLockdown', recipient, 'end_lockdown', [
  scU64(nonce), scBytes(pqSign(endMsg, pq.secretKey)),
]);
nonce += 1;

// 8. Optionally wait out the demo hold and execute it (anyone may).
if (process.env.DEMO_WAIT_EXECUTE === '1') {
  const unlockAt = Number(hold2State.unlock_at) * 1000;
  const waitMs = Math.max(0, unlockAt - Date.now()) + 5000;
  console.log(`waiting ${Math.ceil(waitMs / 1000)}s for hold2 to mature...`);
  await new Promise((r) => setTimeout(r, waitMs));
  await call('holdExecuted', guardian, 'execute', [scU32(hold2.returnValue)]);
}

console.log('final vault balance (stroops):', (await read('balance')).toString());
console.log('spent today (stroops):', (await read('spent_today')).toString());
console.log('holds:', JSON.stringify(await read('holds', [scU32(0), scU32(10)]),
  (k, v) => (typeof v === 'bigint' ? v.toString() : v)));

deployments.demo = {
  vaultContractId: vaultId,
  owner: accounts.owner.publicKey,
  guardian: accounts.guardian.publicKey,
  recipient: accounts.recipient.publicKey,
  pqPublicKeyHex: hex(pq.publicKey),
  dailyLimitStroops: (100n * STROOPS).toString(),
  holdSecs: 120,
  txs,
  ranAt: new Date().toISOString(),
};
writeDeployments(deployments);
console.log('demo txs recorded in deployments/testnet.json');
for (const [label, t] of Object.entries(txs)) {
  console.log(`${label}: https://stellar.expert/explorer/testnet/tx/${t.hash}`);
}
