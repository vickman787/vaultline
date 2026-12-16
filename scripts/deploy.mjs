// Deploy spike + vault wasm to Stellar testnet via the JS SDK.
// (The stellar CLI does not honour this VM's egress proxy; the SDK does,
// and this path also works for judges running the demo anywhere.)
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Address, Operation } from '@stellar/stellar-sdk';
import {
  Keypair, NATIVE_SAC, ROOT, friendbot, hex, loadLocal, readDeployments,
  sendOperation, sha256, writeDeployments,
} from './lib.mjs';

const payer = loadLocal('deployer.json', () => {
  const kp = Keypair.random();
  return { publicKey: kp.publicKey(), secret: kp.secret() };
});
await friendbot(payer.publicKey);
const source = Keypair.fromSecret(payer.secret);
console.log('deployer:', payer.publicKey);

async function deployWasm(name, file) {
  const wasm = readFileSync(join(ROOT, 'target/wasm32v1-none/release', file));
  const upload = await sendOperation(
    source, Operation.uploadContractWasm({ wasm }), `${name} upload`,
  );
  const wasmHash = Buffer.from(upload.returnValue);
  console.log(`${name} wasm hash: ${hex(wasmHash)} (${wasm.length} bytes, local sha256 ${hex(sha256(wasm))})`);
  const salt = Buffer.from(crypto.getRandomValues(new Uint8Array(32)));
  const create = await sendOperation(
    source,
    Operation.createCustomContract({ address: new Address(source.publicKey()), wasmHash, salt }),
    `${name} deploy`,
  );
  const contractId = create.returnValue; // scValToNative gives the C... address
  console.log(`${name} contract: ${contractId}`);
  return { contractId, wasmHash: hex(wasmHash), uploadTx: upload.hash, deployTx: create.hash };
}

const spike = await deployWasm('spike', 'spike_mldsa.wasm');
const vault = await deployWasm('vault', 'vault.wasm');

const prev = readDeployments();
writeDeployments({
  ...prev,
  network: 'testnet',
  rpcUrl: 'https://soroban-testnet.stellar.org',
  networkPassphrase: 'Test SDF Network ; September 2015',
  nativeSac: NATIVE_SAC,
  deployer: payer.publicKey,
  spikeContractId: spike.contractId,
  spikeWasmHash: spike.wasmHash,
  spikeUploadTx: spike.uploadTx,
  spikeDeployTx: spike.deployTx,
  vaultContractId: vault.contractId,
  vaultWasmHash: vault.wasmHash,
  vaultUploadTx: vault.uploadTx,
  vaultDeployTx: vault.deployTx,
  deployedAt: new Date().toISOString(),
});
console.log('wrote deployments/testnet.json');
