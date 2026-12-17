// Shared helpers for Vaultline scripts (spike, demo, test vectors).
// The PQ message builder here MUST stay byte-identical to the Rust
// implementation in contracts/vault/src/lib.rs (`pq_message`).
// test-vectors/pq_msg.json pins the format for both sides.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import {
  Address, BASE_FEE, Contract, Keypair, Networks, TransactionBuilder,
  nativeToScVal, rpc, scValToNative,
} from '@stellar/stellar-sdk';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL || 'https://soroban-testnet.stellar.org';
export const NETWORK_PASSPHRASE = Networks.TESTNET; // "Test SDF Network ; September 2015"
// Native XLM SAC on testnet, derived with:
//   stellar contract id asset --asset native --network testnet
export const NATIVE_SAC = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
export const PQ_CONTEXT = new TextEncoder().encode('VAULTLINE-v1');
export const STROOPS = 10_000_000n; // 1 XLM

export const ACTION = {
  withdraw: 1,
  release: 2,
  endLockdown: 3,
  setGuardians: 4,
  setDailyLimit: 5,
  rotatePqKey: 6,
  cancel: 7,
};

export const sha256 = (data) => createHash('sha256').update(data).digest();
export const hex = (bytes) => Buffer.from(bytes).toString('hex');
export const fromHex = (s) => new Uint8Array(Buffer.from(s, 'hex'));

/**
 * Brief §5.4 message, with one documented extension: a trailing 32-byte
 * `extraHash` binds set_guardians / rotate_pq_key to their new values
 * (otherwise a signature for one guardian set could be replayed to install
 * a different set). For all other actions extraHash is empty.
 *
 * msg = "VAULTLINE-v1" || sha256(network_passphrase) || vault_id (strkey utf8)
 *     || action_tag u8 || nonce u64 BE || to (strkey utf8 or empty)
 *     || amount i128 BE || hold_id u32 BE || extra_hash (32B or empty)
 */
export function buildPqMessage({ vaultId, action, nonce, to = '', amount = 0n, holdId = 0, extraHash = null, networkPassphrase = NETWORK_PASSPHRASE }) {
  const parts = [];
  parts.push(Buffer.from('VAULTLINE-v1', 'utf8'));
  parts.push(sha256(Buffer.from(networkPassphrase, 'utf8')));
  parts.push(Buffer.from(vaultId, 'utf8'));
  parts.push(Buffer.from([action]));
  const nonceBuf = Buffer.alloc(8);
  nonceBuf.writeBigUInt64BE(BigInt(nonce));
  parts.push(nonceBuf);
  if (to) parts.push(Buffer.from(to, 'utf8'));
  const amountBuf = Buffer.alloc(16);
  let v = BigInt(amount);
  if (v < 0n) v = (1n << 128n) + v;
  for (let i = 15; i >= 0; i--) { amountBuf[i] = Number(v & 0xffn); v >>= 8n; }
  parts.push(amountBuf);
  const holdBuf = Buffer.alloc(4);
  holdBuf.writeUInt32BE(holdId >>> 0);
  parts.push(holdBuf);
  if (extraHash) parts.push(Buffer.from(extraHash));
  return new Uint8Array(Buffer.concat(parts));
}

export const guardiansExtraHash = (guardians) => sha256(Buffer.from(guardians.join(','), 'utf8'));
export const rotateExtraHash = (newPublicKey) => sha256(Buffer.from(newPublicKey));

export function pqKeygen(seed = randomBytes(32)) {
  const keys = ml_dsa65.keygen(new Uint8Array(seed));
  return { seed: new Uint8Array(seed), ...keys };
}

export function pqSign(message, secretKey) {
  return ml_dsa65.sign(message, secretKey, { context: PQ_CONTEXT });
}

// --- local secret storage (gitignored, testnet only) -----------------------
const localDir = join(ROOT, 'scripts', '.local');
export function loadLocal(name, create) {
  mkdirSync(localDir, { recursive: true });
  const path = join(localDir, name);
  if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf8'));
  const value = create();
  writeFileSync(path, JSON.stringify(value, null, 2), { mode: 0o600 });
  chmodSync(path, 0o600);
  return value;
}

// --- Stellar RPC ------------------------------------------------------------
export const server = new rpc.Server(RPC_URL);

export async function friendbot(publicKey) {
  const res = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) {
    const body = await res.text();
    if (!body.includes('createAccountAlreadyExist') && !body.includes('already funded')) {
      throw new Error(`friendbot ${res.status}: ${body.slice(0, 300)}`);
    }
  }
}

export const scAddress = (a) => new Address(a).toScVal();
export const scBytes = (b) => nativeToScVal(Buffer.from(b), { type: 'bytes' });
export const scI128 = (n) => nativeToScVal(BigInt(n), { type: 'i128' });
export const scU64 = (n) => nativeToScVal(BigInt(n), { type: 'u64' });
export const scU32 = (n) => nativeToScVal(n, { type: 'u32' });
export const scVecAddress = (arr) => nativeToScVal(arr.map((a) => new Address(a)), { type: 'vec' });

/** Simulate only; returns the simulation response (throws nothing). */
export async function simulate({ source, contractId, method, args = [] }) {
  const account = await server.getAccount(source.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(120)
    .build();
  return server.simulateTransaction(tx);
}

/**
 * Invoke a contract method, sign with `source` (fee payer; also the auth
 * signer when the contract requires the source's auth), submit and wait.
 * Returns { hash, fee, returnValue, txSize, cpuInstructions }.
 */
export async function invoke({ source, contractId, method, args = [], label = method }) {
  return sendOperation(source, new Contract(contractId).call(method, ...args), label);
}

export async function sendOperation(source, operation, label = 'tx') {
  const account = await server.getAccount(source.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(operation)
    .setTimeout(120)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`${label}: simulation failed: ${sim.error}`);
  }
  const prepared = rpc.assembleTransaction(tx, sim).build();
  prepared.sign(source);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === 'ERROR') throw new Error(`${label}: send failed: ${JSON.stringify(sent.errorResult)}`);
  let got;
  for (let i = 0; i < 60; i++) {
    got = await server.getTransaction(sent.hash);
    if (got.status !== 'NOT_FOUND') break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (got.status !== 'SUCCESS') {
    throw new Error(`${label}: tx ${sent.hash} status ${got.status}`);
  }
  const result = {
    label,
    hash: sent.hash,
    feeStroops: Number(prepared.fee),
    txSizeBytes: prepared.toEnvelope().toXDR().length,
    cpuInstructions: sim.transactionData?.build?.().resources?.().instructions?.() ?? null,
    minResourceFee: sim.minResourceFee ? Number(sim.minResourceFee) : null,
    returnValue: got.returnValue ? scValToNative(got.returnValue) : null,
    ledger: got.ledger,
  };
  console.log(`${label}: ${result.hash} fee=${result.feeStroops} stroops size=${result.txSizeBytes}B cpu=${result.cpuInstructions}`);
  return result;
}

/** Simulate a read and return the native return value. */
export async function readCall({ source, contractId, method, args = [] }) {
  const sim = await simulate({ source, contractId, method, args });
  if (rpc.Api.isSimulationError(sim)) throw new Error(`${method}: simulation failed: ${sim.error}`);
  return scValToNative(sim.result.retval);
}
export const isSimulationError = (sim) => rpc.Api.isSimulationError(sim);

export function readDeployments() {
  const path = join(ROOT, 'deployments', 'testnet.json');
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
}

export function writeDeployments(data) {
  const path = join(ROOT, 'deployments', 'testnet.json');
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n');
}

export { Keypair };
