// Verify web-lib encoding assumptions against the live testnet vault:
// simulate config/holds/spent_today/balance with SDK 17 (the web SDK),
// and check the PQ message builder against test-vectors/pq_msg.json.
import { readFileSync } from 'node:fs';
import { Account, BASE_FEE, Contract, Networks, TransactionBuilder, nativeToScVal, rpc, scValToNative } from '@stellar/stellar-sdk';
import { createHash } from 'node:crypto';

const VAULT = process.env.VAULT_ID || 'CABDDLMMOBAW56OC3L2VRFUQ4UZDAT743BHOD2CPRWUPDACYP2JOVVAS';
const server = new rpc.Server('https://soroban-testnet.stellar.org');
async function read(method, args = []) {
  const tx = new TransactionBuilder(new Account('GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', '0'),
    { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(VAULT).call(method, ...args)).setTimeout(60).build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`${method}: ${sim.error}`);
  return scValToNative(sim.result.retval);
}
const config = await read('config');
console.log('config.owner', config.owner);
console.log('config.daily_limit', String(config.daily_limit), 'hold_secs', String(config.hold_secs),
  'guardians', config.guardians, 'pq_nonce', String(config.pq_nonce), 'lockdown_until', String(config.lockdown_until));
console.log('balance', String(await read('balance')));
console.log('spent_today', String(await read('spent_today')));
const holds = await read('holds', [nativeToScVal(0, { type: 'u32' }), nativeToScVal(50, { type: 'u32' })]);
console.log('holds', holds.map((h) => `#${h.id} ${h.status} ${h.amount} -> ${h.to}`).join(' | ') || 'none');
const latest = await server.getLatestLedger();
// getEvents returns empty pages with a cursor when startLedger is old;
// paginate until the cursor stops moving (same as web/lib/vault.ts).
const found = [];
let cursor;
for (let page = 0; page < 8; page++) {
  const res = await server.getEvents(cursor
    ? { cursor, filters: [{ type: 'contract', contractIds: [VAULT] }], limit: 50 }
    : { startLedger: Math.max(1, latest.sequence - 40000), filters: [{ type: 'contract', contractIds: [VAULT] }], limit: 50 });
  found.push(...res.events);
  if (!res.cursor || res.cursor === cursor) break;
  cursor = res.cursor;
}
console.log('events', found.map((e) => String(scValToNative(e.topic[0]))).join(', ') || 'none in window');

// PQ vector: rebuild with the same algorithm as web/lib/pq.ts
const vectors = JSON.parse(readFileSync(new URL('../../test-vectors/pq_msg.json', import.meta.url), 'utf8'));
// Rebuild each case message byte-for-byte (web/lib/pq.ts algorithm) and
// compare against the pinned hex. Layout: context || sha256(passphrase)
// || vaultId || action u8 || nonce u64BE || to? || amount i128BE
// || holdId u32BE || extraHash?
const networkId = createHash('sha256').update(vectors.networkPassphrase).digest();
if (networkId.toString('hex') !== vectors.networkIdHex) throw new Error('networkId mismatch');
let checked = 0;
for (const c of vectors.cases) {
  const parts = [Buffer.from(vectors.context), networkId, Buffer.from(vectors.vaultId),
    Buffer.from([c.action])];
  const nonce = Buffer.alloc(8); nonce.writeBigUInt64BE(BigInt(c.nonce)); parts.push(nonce);
  if (c.to) parts.push(Buffer.from(c.to));
  let amt = BigInt(c.amount); if (amt < 0n) amt += 1n << 128n;
  parts.push(Buffer.from(amt.toString(16).padStart(32, '0'), 'hex'));
  const hid = Buffer.alloc(4); hid.writeUInt32BE(c.holdId); parts.push(hid);
  if (c.extraHash) parts.push(Buffer.from(c.extraHash, 'hex'));
  const hex = Buffer.concat(parts).toString('hex');
  if (hex !== c.messageHex) throw new Error(`pq vector ${c.name} mismatch`);
  checked++;
}
console.log('pq vectors byte-identical:', checked, '/', vectors.cases.length);
console.log('check-chain OK');
