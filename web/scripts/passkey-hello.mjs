// Vaultline passkey hello-world proof — Stellar TESTNET only, local only.
//
// Proves, without a human biometric ceremony, that an OpenZeppelin smart
// account (C-address, smart-account-kit) can be the Vaultline vault `owner`
// and authorize vault calls through `owner.require_auth()`:
//
//   createWallet (shared deployer, autoSubmit:false)
//     -> relayerPayload {func, auth} submitted by our own sponsor G account
//        (this is exactly what a relayer/channel account would do; no
//        relayer key or service is involved)
//     -> connectWallet({fresh:true})  (kit verifies a fresh WebAuthn
//        assertion: challenge, origin, rpId hash, UP|UV flags, P-256 sig)
//     -> deploy a fresh vault from the Phase 1 wasm hash
//     -> init(owner = smart account, ...)   [owner auth entry, passkey-signed]
//     -> fund smart account (friendbot attempt, SAC transfer fallback)
//     -> deposit 500 XLM / spend 15 XLM / request 400 XLM hold / cancel hold
//        [every owner auth entry signed via kit.signAuthEntry, rule 0]
//
// The "passkey" is a SOFTWARE P-256 authenticator implemented below with
// node:crypto and injected through smart-account-kit's documented
// `webAuthn: {startRegistration, startAuthentication}` test hook. It produces
// byte-shaped WebAuthn responses (clientDataJSON, authenticatorData with
// UP|UV flags, DER ECDSA signature over
// authenticatorData || sha256(clientDataJSON)), so the kit and the on-chain
// WebAuthn verifier see the same bytes a platform authenticator would emit.
// It does NOT prove a real Face ID / fingerprint ceremony, RP ID behaviour
// on the production domain, or indexer discovery on a fresh device.
//
// Secrets (sponsor/recipient secret keys, software-authenticator private
// key, ML-DSA seed) live ONLY in gitignored scripts/.local/passkey-hello.json
// (chmod 600). Public results go to deployments/passkey-hello.json.
// The script is resumable: completed steps are recorded in the local state
// file and skipped on re-run, so a failure mid-sequence does not redeploy
// everything. Delete scripts/.local/passkey-hello.json to start over with
// fresh accounts (testnet only; the old ones are abandoned).
//
// Run:  node scripts/passkey-hello.mjs   (from web/, deps installed)

import {
  createHash, createPrivateKey, createPublicKey, generateKeyPairSync,
  randomBytes, sign as cryptoSign,
} from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  Address, BASE_FEE, Keypair, Networks, Operation, StrKey, TransactionBuilder,
  authorizeEntry, hash, nativeToScVal, rpc, scValToNative, xdr,
} from '@stellar/stellar-sdk';
import { MemoryStorage, SmartAccountKit } from 'smart-account-kit';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';

// --- constants (testnet) ----------------------------------------------------
const RPC_URL = 'https://soroban-testnet.stellar.org';
const NETWORK_PASSPHRASE = Networks.TESTNET; // "Test SDF Network ; September 2015"
const NATIVE_SAC = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const VAULT_WASM_HASH = '87daf667ea6e2b95aa85aaa797a1683ff47d286a1f01bd20cc28e879d625f6c1';
// stellar-accounts v0.8.0 account wasm (preimage-v1 auth digest scheme).
const ACCOUNT_WASM_HASH = 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1';
// Older canonical account build (legacy-concat), also accepted by the kit.
const LEGACY_ACCOUNT_WASM_HASH = '1b5f4534a76322da2ad7c745f6900857a6802b0ca79850c35a03561df997785a';
const WEBAUTHN_VERIFIER = 'CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F';
const ED25519_VERIFIER = 'CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4';
const RP_ID = 'localhost';
const ORIGIN = 'http://localhost:3100';
const STROOPS = 10_000_000n;
const DAILY_LIMIT = 1000n * STROOPS;
const HOLD_SECS = 120;

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const STATE_PATH = join(ROOT, 'scripts', '.local', 'passkey-hello.json');
const RESULTS_PATH = join(ROOT, 'deployments', 'passkey-hello.json');

const sha256 = (data) => createHash('sha256').update(data).digest();
const b64url = (buf) => Buffer.from(buf).toString('base64url');
const hex = (bytes) => Buffer.from(bytes).toString('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function jsonSafe(value) {
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Uint8Array) return hex(value);
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, jsonSafe(v)]));
  }
  return value;
}

// --- local secret state (gitignored scripts/.local/, chmod 600) -------------
mkdirSync(dirname(STATE_PATH), { recursive: true });
let state = existsSync(STATE_PATH) ? JSON.parse(readFileSync(STATE_PATH, 'utf8')) : {};
state.txs ??= {};
function saveState() {
  writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), { mode: 0o600 });
  chmodSync(STATE_PATH, 0o600);
}
function ensureKeypair(field) {
  if (!state[field]) {
    const kp = Keypair.random();
    state[field] = { publicKey: kp.publicKey(), secret: kp.secret() };
    saveState();
  }
  return Keypair.fromSecret(state[field].secret);
}
const sponsor = ensureKeypair('sponsor');
const recipient = ensureKeypair('recipient');
if (!state.pqSeedHex) { state.pqSeedHex = hex(randomBytes(32)); saveState(); }
if (!state.vaultSaltHex) { state.vaultSaltHex = hex(randomBytes(32)); saveState(); }
const pq = ml_dsa65.keygen(Uint8Array.from(Buffer.from(state.pqSeedHex, 'hex')));

// --- software P-256 authenticator (test double for a platform passkey) ------
class SoftwareAuthenticator {
  constructor() {
    if (state.authenticator) {
      this.privateKey = createPrivateKey({
        key: Buffer.from(state.authenticator.privateKeyPkcs8B64, 'base64'),
        format: 'der', type: 'pkcs8',
      });
      this.credentialIdBytes = Buffer.from(state.authenticator.credentialId, 'base64url');
      this.counter = state.authenticator.counter ?? 0;
    } else {
      const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      this.privateKey = privateKey;
      this.credentialIdBytes = randomBytes(32);
      this.counter = 0;
      state.authenticator = {
        privateKeyPkcs8B64: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
        credentialId: b64url(this.credentialIdBytes),
        counter: 0,
      };
      saveState();
    }
    this.credentialId = b64url(this.credentialIdBytes);
    const publicKey = createPublicKey(this.privateKey);
    this.spkiDer = publicKey.export({ type: 'spki', format: 'der' });
    const jwk = publicKey.export({ format: 'jwk' });
    this.rawPublicKey = Buffer.concat([
      Buffer.from([0x04]),
      Buffer.from(jwk.x, 'base64url'),
      Buffer.from(jwk.y, 'base64url'),
    ]);
  }

  clientData(type, challenge) {
    // Field order matches what browsers emit.
    return Buffer.from(JSON.stringify({ type, challenge, origin: ORIGIN, crossOrigin: false }), 'utf8');
  }

  async startRegistration({ optionsJSON }) {
    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: 'public-key',
      authenticatorAttachment: 'platform',
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64url(this.clientData('webauthn.create', optionsJSON.challenge)),
        // Dummy attestation: the kit only needs response.publicKey (SPKI),
        // which extractPublicKeyFromAttestation accepts. Nothing on-chain
        // ever sees the attestation object.
        attestationObject: b64url(Buffer.from([0xa0])),
        publicKey: b64url(this.spkiDer),
        publicKeyAlgorithm: -7, // ES256
        transports: ['internal'],
      },
    };
  }

  async startAuthentication({ optionsJSON }) {
    const allowed = optionsJSON.allowCredentials ?? [];
    if (allowed.length && !allowed.some((c) => c.id === this.credentialId)) {
      throw new Error('software authenticator: allowCredentials does not include our credential');
    }
    this.counter += 1;
    state.authenticator.counter = this.counter;
    saveState();
    const rpId = optionsJSON.rpId ?? RP_ID;
    const counterBuf = Buffer.alloc(4);
    counterBuf.writeUInt32BE(this.counter >>> 0);
    const authenticatorData = Buffer.concat([
      sha256(Buffer.from(rpId, 'utf8')),
      Buffer.from([0x05]), // flags: UP (0x01) | UV (0x04)
      counterBuf,
    ]);
    const clientDataJSON = this.clientData('webauthn.get', optionsJSON.challenge);
    const signedBytes = Buffer.concat([authenticatorData, sha256(clientDataJSON)]);
    const signature = cryptoSign('sha256', signedBytes, {
      key: this.privateKey, dsaEncoding: 'der',
    });
    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: 'public-key',
      authenticatorAttachment: 'platform',
      clientExtensionResults: {},
      response: {
        authenticatorData: b64url(authenticatorData),
        clientDataJSON: b64url(clientDataJSON),
        signature: b64url(signature),
        userHandle: null,
      },
    };
  }
}
const authenticator = new SoftwareAuthenticator();

// --- Stellar RPC helpers ------------------------------------------------------
const server = new rpc.Server(RPC_URL);

async function friendbot(publicKey) {
  const res = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(publicKey)}`);
  const body = await res.text();
  const already = body.includes('createAccountAlreadyExist') || body.includes('already funded');
  return { ok: res.ok || already, status: res.status, alreadyExisted: already, detail: body.slice(0, 300) };
}

async function buildTx(operation) {
  const account = await server.getAccount(sponsor.publicKey());
  return new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(operation)
    .setTimeout(120)
    .build();
}

function describeAuthTree(invocation, depth = 0) {
  const fn = invocation.function;
  let what;
  if (fn.type === 'sorobanAuthorizedFunctionTypeContractFn') {
    const args = fn.contractFn;
    what = `${Address.fromScAddress(args.contractAddress).toString()}.${args.functionName.toString()}(${args.args.map((a) => JSON.stringify(jsonSafe(scValToNative(a)))).join(', ')})`;
  } else {
    what = fn.type;
  }
  const lines = [`${'  '.repeat(depth)}${what}`];
  for (const sub of invocation.subInvocations) lines.push(describeAuthTree(sub, depth + 1));
  return lines.join('\n');
}

function simulationError(label, sim) {
  const lines = [];
  for (const e of (sim.events ?? []).slice(-6)) {
    try {
      const body = e.event.body.value; // ContractEventV0 {topics, data}
      const topics = body.topics.map((t) => JSON.stringify(jsonSafe(scValToNative(t)))).join(', ');
      lines.push(`event[${topics}] data=${JSON.stringify(jsonSafe(scValToNative(body.data)))}`);
    } catch { /* diagnostics are best-effort */ }
  }
  return new Error(`${label}: simulation failed: ${sim.error}${lines.length ? `\n  ${lines.join('\n  ')}` : ''}`);
}

/**
 * Submit {func, auth} with the sponsor as source/fee payer — the relayer
 * route, done by hand. Re-simulates with the signed auth entries present
 * (enforcing mode; also gives the true footprint/fees for the large WebAuthn
 * signatures, same as the kit's resimulateAndAssemble), assembles, signs
 * the envelope with the sponsor, sends and polls.
 */
async function submitFuncAuth(label, func, auth) {
  if (state.txs[label]) return state.txs[label];
  const tx = await buildTx(Operation.invokeHostFunction({ func, auth }));
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw simulationError(label, sim);
  // assembleTransaction keeps our signed auth entries when present.
  const prepared = rpc.assembleTransaction(
    TransactionBuilder.fromXdr(tx.toXdr(), NETWORK_PASSPHRASE), sim,
  ).build();
  prepared.sign(sponsor);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === 'ERROR') {
    throw new Error(`${label}: send failed: ${sent.errorResult?.toXdr('base64')}`);
  }
  // Record the hash before polling so a crash here is resumable.
  state.pendingTx = { label, hash: sent.hash, feeStroops: Number(prepared.fee) };
  saveState();
  return pollAndRecord(label, sent.hash, Number(prepared.fee));
}

async function pollAndRecord(label, txHash, feeStroops) {
  let got;
  for (let i = 0; i < 60; i++) {
    got = await server.getTransaction(txHash);
    if (got.status !== 'NOT_FOUND') break;
    await sleep(2000);
  }
  if (got.status !== 'SUCCESS') {
    delete state.pendingTx;
    saveState();
    const diag = got.diagnosticEventsXdr?.length
      ? ` diagnosticEvents=${got.diagnosticEventsXdr.length}` : '';
    throw new Error(`${label}: tx ${txHash} status ${got.status}${diag} resultXdr=${got.resultXdr?.toXdr('base64') ?? 'none'}`);
  }
  const record = {
    hash: txHash,
    feeStroops: feeStroops ?? null,
    ledger: got.ledger,
    returnValue: got.returnValue ? jsonSafe(scValToNative(got.returnValue)) : null,
  };
  state.txs[label] = record;
  delete state.pendingTx;
  saveState();
  console.log(`${label}: ${txHash} fee=${record.feeStroops} stroops ledger=${record.ledger}`);
  return record;
}

// Resume a tx that was sent but not yet recorded when a previous run died.
if (state.pendingTx && !state.txs[state.pendingTx.label]) {
  console.log(`resuming pending ${state.pendingTx.label}: ${state.pendingTx.hash}`);
  await pollAndRecord(state.pendingTx.label, state.pendingTx.hash, state.pendingTx.feeStroops);
}

// Auth-entry signing dispatch, filled in once the kit is connected.
let kit = null;
let smartAccountId = state.smartAccountId ?? null;

function authEntryAddress(entry) {
  switch (entry.credentials.type) {
    case 'sorobanCredentialsSourceAccount':
      return null;
    case 'sorobanCredentialsAddress':
      return Address.fromScAddress(entry.credentials.address.address).toString();
    case 'sorobanCredentialsAddressV2':
      return Address.fromScAddress(entry.credentials.addressV2.address).toString();
    case 'sorobanCredentialsAddressWithDelegates':
      return Address.fromScAddress(
        entry.credentials.addressWithDelegates.addressCredentials.address,
      ).toString();
    default:
      throw new Error(`unknown credentials type ${entry.credentials.type}`);
  }
}

async function signAuthEntries(label, entries, latestLedger) {
  const signed = [];
  for (const entry of entries) {
    const address = authEntryAddress(entry);
    if (address === null) {
      signed.push(entry); // source-account credentials: envelope signature covers it
    } else if (address === smartAccountId) {
      // One context rule ID per auth context (invocation node in the tree),
      // or __check_auth traps with #3014 ContextRuleIdsLengthMismatch.
      // E.g. deposit has two contexts (vault.deposit + SAC.transfer), so it
      // needs [0, 0]; init/spend/request/cancel have one, so [0]. Rule 0 is
      // the wallet's Default rule, which matches every context.
      const countContexts = (inv) => 1 + inv.subInvocations.reduce((n, s) => n + countContexts(s), 0);
      const contextRuleIds = Array(countContexts(entry.rootInvocation)).fill(0);
      signed.push(await kit.signAuthEntry(entry, { contextRuleIds }));
    } else if (address === sponsor.publicKey()) {
      signed.push(await authorizeEntry(entry, sponsor, latestLedger + 720, NETWORK_PASSPHRASE));
    } else {
      throw new Error(`${label}: unexpected auth entry for ${address}`);
    }
  }
  return signed;
}

/** Simulate a contract call, sign its auth entries, submit via sponsor. */
async function callContract(label, contractId, method, args) {
  if (state.txs[label]) return state.txs[label];
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({
    contractAddress: Address.fromString(contractId).toScAddress(),
    functionName: method,
    args,
  }));
  const tx = await buildTx(Operation.invokeHostFunction({ func, auth: [] }));
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw simulationError(label, sim);
  const entries = sim.result?.auth ?? [];
  console.log(`${label}: auth entries [${entries.map((e) => authEntryAddress(e) ?? 'source-account').join(', ')}]`);
  for (const e of entries) console.log(describeAuthTree(e.rootInvocation));
  const signed = await signAuthEntries(label, entries, sim.latestLedger);
  return submitFuncAuth(label, func, signed);
}

/** Read-only simulation; returns the native return value. */
async function readContract(contractId, method, args = []) {
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({
    contractAddress: Address.fromString(contractId).toScAddress(),
    functionName: method,
    args,
  }));
  const tx = await buildTx(Operation.invokeHostFunction({ func, auth: [] }));
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw simulationError(`read ${method}`, sim);
  return scValToNative(sim.result.retval);
}

const scAddress = (a) => new Address(a).toScVal();
const scBytes = (b) => nativeToScVal(Buffer.from(b), { type: 'bytes' });
const scI128 = (n) => nativeToScVal(BigInt(n), { type: 'i128' });
const scU64 = (n) => nativeToScVal(BigInt(n), { type: 'u64' });
const scU32 = (n) => nativeToScVal(n, { type: 'u32' });
const scVecAddress = (arr) => nativeToScVal(arr.map((a) => new Address(a)), { type: 'vec' });

function deriveContractId(deployerPublicKey, saltBytes) {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
    networkId: hash(Buffer.from(NETWORK_PASSPHRASE, 'utf8')),
    contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
      new xdr.ContractIdPreimageFromAddress({
        address: Address.fromString(deployerPublicKey).toScAddress(),
        salt: saltBytes,
      }),
    ),
  }));
  return StrKey.encodeContract(hash(preimage.toXdr()));
}

// --- public results (written incrementally, incl. on failure) ----------------
const results = {
  network: 'testnet',
  rpcUrl: RPC_URL,
  networkPassphrase: NETWORK_PASSPHRASE,
  note: 'Software P-256 authenticator injected via smart-account-kit webAuthn test hook; '
    + 'no human biometric ceremony. Sponsor G account submitted {func, auth} payloads '
    + 'in place of a relayer. Testnet only, no real funds.',
  rpId: RP_ID,
  origin: ORIGIN,
  accountWasmHash: ACCOUNT_WASM_HASH,
  acceptedWasmHashes: [ACCOUNT_WASM_HASH, LEGACY_ACCOUNT_WASM_HASH],
  webauthnVerifierAddress: WEBAUTHN_VERIFIER,
  ed25519VerifierAddress: ED25519_VERIFIER,
  vaultWasmHash: VAULT_WASM_HASH,
  nativeSac: NATIVE_SAC,
  sponsor: sponsor.publicKey(),
  recipient: recipient.publicKey(),
  credentialId: authenticator.credentialId,
  credentialPublicKeyHex: hex(authenticator.rawPublicKey),
  smartAccount: smartAccountId,
  vault: state.vaultId ?? null,
  dailyLimitStroops: DAILY_LIMIT.toString(),
  holdSecs: HOLD_SECS,
  pqPublicKeyHex: hex(pq.publicKey),
  txs: state.txs,
  status: 'running',
  ranAt: new Date().toISOString(),
};
function writeResults() {
  results.smartAccount = smartAccountId;
  results.vault = state.vaultId ?? null;
  results.txs = state.txs;
  results.updatedAt = new Date().toISOString();
  writeFileSync(RESULTS_PATH, JSON.stringify(results, null, 2) + '\n');
}

async function main() {
  console.log('sponsor  ', sponsor.publicKey());
  console.log('recipient', recipient.publicKey());
  for (const kp of [sponsor, recipient]) {
    const fb = await friendbot(kp.publicKey());
    if (!fb.ok) throw new Error(`friendbot ${kp.publicKey()}: ${fb.status} ${fb.detail}`);
  }
  console.log('friendbot funded sponsor + recipient');

  // 1. Smart account via kit, shared deployer, relayerPayload route.
  const storage = new MemoryStorage();
  kit = new SmartAccountKit({
    rpcUrl: RPC_URL,
    networkPassphrase: NETWORK_PASSPHRASE,
    accountWasmHash: ACCOUNT_WASM_HASH,
    acceptedWasmHashes: [ACCOUNT_WASM_HASH, LEGACY_ACCOUNT_WASM_HASH],
    acceptedBirthWasmHashes: [ACCOUNT_WASM_HASH, LEGACY_ACCOUNT_WASM_HASH],
    webauthnVerifierAddress: WEBAUTHN_VERIFIER,
    ed25519VerifierAddress: ED25519_VERIFIER,
    rpId: RP_ID,
    allowedOrigins: [ORIGIN],
    storage,
    webAuthn: authenticator,
    timeoutInSeconds: 120,
  });
  console.log('kit deployer (shared default):', kit.deployerPublicKey);

  if (!state.txs.smartAccountDeploy) {
    const created = await kit.createWallet('Vaultline', 'hello@vaultline.test', { autoSubmit: false });
    smartAccountId = created.contractId;
    state.smartAccountId = smartAccountId;
    saveState();
    console.log('smart account (predicted):', smartAccountId);
    if (!created.relayerPayload) {
      throw new Error('createWallet returned no relayerPayload (expected shared-deployer route)');
    }
    const func = xdr.HostFunction.fromXdr(created.relayerPayload.func, 'base64');
    const auth = created.relayerPayload.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64'));
    const deployTx = await submitFuncAuth('smartAccountDeploy', func, auth);
    // The kit normally records creation hash/ledger in submitDeploymentTx
    // after ITS OWN submission. We submitted the payload ourselves (the
    // relayer route), so record the same facts here; connectWallet then
    // verifies birth against the on-chain creation transaction itself
    // (wasm hash, constructor-args hash, primary signer), not our word.
    await storage.update(created.credentialId, {
      deploymentStatus: 'deployed',
      deploymentTransactionHash: deployTx.hash,
      creationTransactionHash: deployTx.hash,
      creationLedger: deployTx.ledger,
    });
    const stored = await storage.get(created.credentialId);
    state.storedCredential = { ...stored, publicKey: hex(stored.publicKey) };
    saveState();
  } else {
    if (!state.storedCredential) throw new Error('smartAccountDeploy recorded but storedCredential snapshot missing');
    await storage.save({
      ...state.storedCredential,
      publicKey: Uint8Array.from(Buffer.from(state.storedCredential.publicKey, 'hex')),
    });
    console.log('smart account (resumed):', smartAccountId);
  }
  writeResults();

  // Fresh connect: forces a new WebAuthn assertion + kit-side verification
  // (challenge, origin, rpId hash, UP|UV, signature vs on-chain signer key),
  // plus birth verification and live context-rule-0 signer check.
  const connected = await kit.connectWallet({
    credentialId: authenticator.credentialId,
    contractId: smartAccountId,
    fresh: true,
  });
  if (!connected || connected.contractId !== smartAccountId) {
    throw new Error(`connectWallet returned ${JSON.stringify(connected)}`);
  }
  console.log('connectWallet (fresh assertion) ok:', connected.contractId);
  results.connectWalletFresh = true;
  const storedAfterConnect = await storage.get(authenticator.credentialId);
  if (storedAfterConnect) {
    state.storedCredential = { ...storedAfterConnect, publicKey: hex(storedAfterConnect.publicKey) };
    saveState();
  }

  // 2. Fresh vault from the Phase 1 wasm hash, sponsor as deployer.
  if (!state.txs.vaultDeploy) {
    const salt = Buffer.from(state.vaultSaltHex, 'hex');
    const predicted = deriveContractId(sponsor.publicKey(), salt);
    const op = Operation.createCustomContract({
      address: new Address(sponsor.publicKey()),
      wasmHash: Buffer.from(VAULT_WASM_HASH, 'hex'),
      salt,
    });
    const tx = await buildTx(op);
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw simulationError('vaultDeploy', sim);
    const signed = await signAuthEntries('vaultDeploy', sim.result?.auth ?? [], sim.latestLedger);
    // SDK 17 Operation.* returns an xdr.Operation ({body}), not the parsed
    // {type, func, auth} shape a built transaction exposes.
    const deployTx = await submitFuncAuth('vaultDeploy', op.body.value.hostFunction, signed);
    state.vaultId = deployTx.returnValue;
    if (state.vaultId !== predicted) {
      throw new Error(`vault id mismatch: deployed ${state.vaultId}, predicted ${predicted}`);
    }
    saveState();
  }
  const vaultId = state.vaultId;
  console.log('vault:', vaultId);
  writeResults();

  // 3. Init with the smart account as owner (owner auth entry passkey-signed).
  await callContract('vaultInit', vaultId, 'init', [
    scAddress(smartAccountId),
    scAddress(NATIVE_SAC),
    scI128(DAILY_LIMIT),
    scU64(HOLD_SECS),
    scBytes(pq.publicKey),
    scVecAddress([]),
    scBytes(sha256(Buffer.from(NETWORK_PASSPHRASE, 'utf8'))),
  ]);
  writeResults();

  // 4. Fund the smart account: try friendbot on the C address first
  //    (kit docs say friendbot cannot fund contracts directly), fall back
  //    to a native SAC transfer from the sponsor.
  if (!state.friendbotSmartAccount) {
    state.friendbotSmartAccount = await friendbot(smartAccountId);
    saveState();
  }
  results.friendbotSmartAccount = {
    ok: state.friendbotSmartAccount.ok,
    status: state.friendbotSmartAccount.status,
    alreadyExisted: state.friendbotSmartAccount.alreadyExisted,
    txHash: state.friendbotSmartAccount.detail?.match(/"hash":\s*"([0-9a-f]{64})"/)?.[1] ?? null,
  };
  console.log('friendbot(smart account):', JSON.stringify(state.friendbotSmartAccount));
  let smartBalance = await readContract(NATIVE_SAC, 'balance', [scAddress(smartAccountId)]);
  console.log('smart account SAC balance (stroops):', smartBalance.toString());
  if (smartBalance < 600n * STROOPS && !state.txs.fundSmartAccount) {
    await callContract('fundSmartAccount', NATIVE_SAC, 'transfer', [
      scAddress(sponsor.publicKey()),
      scAddress(smartAccountId),
      scI128(1000n * STROOPS),
    ]);
    smartBalance = await readContract(NATIVE_SAC, 'balance', [scAddress(smartAccountId)]);
    console.log('smart account SAC balance after funding (stroops):', smartBalance.toString());
  }
  writeResults();

  // 5-7. Deposit / spend / request+cancel, all owner-authorized.
  await callContract('vaultDeposit', vaultId, 'deposit', [
    scAddress(smartAccountId), scI128(500n * STROOPS),
  ]);
  writeResults();
  await callContract('vaultSpend', vaultId, 'spend', [
    scAddress(recipient.publicKey()), scI128(15n * STROOPS),
  ]);
  writeResults();
  const requestTx = await callContract('vaultRequest', vaultId, 'request', [
    scAddress(recipient.publicKey()), scI128(400n * STROOPS),
  ]);
  const holdId = Number(requestTx.returnValue);
  state.holdId = holdId;
  saveState();
  results.holdId = holdId;
  console.log('hold id:', holdId);
  writeResults();
  await callContract('vaultCancel', vaultId, 'cancel', [
    scU32(holdId), scAddress(smartAccountId),
  ]);
  writeResults();

  // Reads.
  const config = await readContract(vaultId, 'config');
  const balance = await readContract(vaultId, 'balance');
  const spentToday = await readContract(vaultId, 'spent_today');
  const hold = await readContract(vaultId, 'hold', [scU32(holdId)]);
  const sacBalances = {
    smartAccount: (await readContract(NATIVE_SAC, 'balance', [scAddress(smartAccountId)])).toString(),
    vault: (await readContract(NATIVE_SAC, 'balance', [scAddress(vaultId)])).toString(),
    recipient: (await readContract(NATIVE_SAC, 'balance', [scAddress(recipient.publicKey())])).toString(),
  };
  results.reads = {
    config: jsonSafe(config),
    balanceStroops: balance.toString(),
    spentTodayStroops: spentToday.toString(),
    hold: jsonSafe(hold),
    sacBalancesStroops: sacBalances,
  };
  console.log('config:', JSON.stringify(results.reads.config));
  console.log('vault balance (stroops):', balance.toString(), 'spent_today:', spentToday.toString());
  console.log('hold:', JSON.stringify(results.reads.hold));
  console.log('SAC balances (stroops):', JSON.stringify(sacBalances));

  // Bonus, non-fatal: does the default indexer discover this wallet by
  // credential id yet? (Fresh-device discovery depends on this; the connect
  // above used local storage + on-chain birth verification, not the indexer.)
  try {
    const discovered = await kit.discoverContractsByCredential(authenticator.credentialId);
    results.indexerDiscovery = {
      contracts: (discovered ?? []).map((c) => c.contract_id ?? c.contractId ?? jsonSafe(c)),
    };
  } catch (err) {
    results.indexerDiscovery = { error: String(err?.message ?? err) };
  }
  console.log('indexer discovery:', JSON.stringify(results.indexerDiscovery));

  results.status = 'complete';
  writeResults();
  console.log('wrote', RESULTS_PATH);
}

try {
  await main();
} catch (err) {
  results.status = 'failed';
  results.error = String(err?.stack ?? err);
  try { writeResults(); } catch { /* keep original error */ }
  console.error(err);
  process.exit(1);
}
