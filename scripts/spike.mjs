// §5.5 ML-DSA-65 spike: sign with @noble/post-quantum, verify on testnet
// via the CAP-87 host function, and confirm a tampered signature fails.
import {
  Keypair, PQ_CONTEXT, friendbot, hex, invoke, loadLocal, pqKeygen, pqSign,
  readDeployments, scBytes, simulate, writeDeployments,
} from './lib.mjs';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';

const deployments = readDeployments();
if (!deployments.spikeContractId) throw new Error('run scripts/deploy.sh first');

// Fee payer (testnet only; secret stays in gitignored scripts/.local).
const payer = loadLocal('spike-payer.json', () => {
  const kp = Keypair.random();
  return { publicKey: kp.publicKey(), secret: kp.secret() };
});
await friendbot(payer.publicKey);
const source = Keypair.fromSecret(payer.secret);

// Vault key from a stored seed (gitignored), so the spike is repeatable.
const seedRec = loadLocal('spike-pq-seed.json', () => ({
  seedHex: hex(crypto.getRandomValues(new Uint8Array(32))),
}));
const seed = Uint8Array.from(Buffer.from(seedRec.seedHex, 'hex'));
const { publicKey, secretKey } = pqKeygen(seed);
console.log(`pk=${publicKey.length}B sk=${secretKey.length}B`);

const message = new TextEncoder().encode('Vaultline ML-DSA spike: verify me on testnet');
const signature = pqSign(message, secretKey);
console.log(`sig=${signature.length}B localVerify=${ml_dsa65.verify(signature, message, publicKey, { context: PQ_CONTEXT })}`);

const args = [scBytes(publicKey), scBytes(message), scBytes(signature), scBytes(PQ_CONTEXT)];
const ok = await invoke({
  source, contractId: deployments.spikeContractId, method: 'verify', args, label: 'spike verify',
});
if (ok.returnValue !== true) throw new Error(`unexpected return ${ok.returnValue}`);

// Tampered signature must fail simulation (host panics on invalid sig).
const bad = Uint8Array.from(signature);
bad[100] ^= 0xff;
const badSim = await simulate({
  source, contractId: deployments.spikeContractId, method: 'verify',
  args: [scBytes(publicKey), scBytes(message), scBytes(bad), scBytes(PQ_CONTEXT)],
});
const tamperedFailed = Boolean(badSim.error);
console.log(`tampered signature simulation failed as expected: ${tamperedFailed}`);
if (!tamperedFailed) throw new Error('tampered signature unexpectedly verified');

// Wrong context must also fail.
const wrongCtxSim = await simulate({
  source, contractId: deployments.spikeContractId, method: 'verify',
  args: [scBytes(publicKey), scBytes(message), scBytes(signature), scBytes(new TextEncoder().encode('WRONG'))],
});
console.log(`wrong-context simulation failed as expected: ${Boolean(wrongCtxSim.error)}`);
if (!wrongCtxSim.error) throw new Error('wrong context unexpectedly verified');

deployments.spike = {
  contractId: deployments.spikeContractId,
  verifyTx: ok.hash,
  feeStroops: ok.feeStroops,
  txSizeBytes: ok.txSizeBytes,
  cpuInstructions: ok.cpuInstructions,
  minResourceFee: ok.minResourceFee,
  ledger: ok.ledger,
  context: 'VAULTLINE-v1',
  publicKeyHex: hex(publicKey),
  message: new TextDecoder().decode(message),
  tamperedSignatureRejected: true,
  wrongContextRejected: true,
  verifiedAt: new Date().toISOString(),
};
writeDeployments(deployments);
console.log('SPIKE GO: ML-DSA-65 verified on testnet', ok.hash);
