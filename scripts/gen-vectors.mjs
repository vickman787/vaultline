// Generate test-vectors/pq_msg.json — the shared Rust/JS contract for the
// PQ signed-message format. The seed below is a TEST-ONLY key, published
// on purpose so both sides can reproduce signatures. Never use it live.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ACTION, NETWORK_PASSPHRASE, ROOT, buildPqMessage, guardiansExtraHash, hex,
  pqKeygen, pqSign, rotateExtraHash, sha256,
} from './lib.mjs';

const seed = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
const { publicKey, secretKey } = pqKeygen(seed);
const seed2 = Uint8Array.from({ length: 32 }, (_, i) => 0xa0 + i);
const { publicKey: publicKey2 } = pqKeygen(seed2);

const vaultId = 'CDRM2BAVNH4KFSDZQZNBAQID3PBHODP2K4WVV6FLEQNB6WS6NJEGF7IK';
const to = 'GA5NVBGAV22IVJ6JH5TF3H2YQM7NETYFAH2OIYVHZBMLD7HCL5XJJWKC';
const guardian1 = 'GBMPFGIOIWNJQM5PHVOKNLF3U6SKXNGTKNRIAHSPEN54ME2BHNYNXFYK';
const guardian2 = to;

const cases = [
  { name: 'withdraw', action: ACTION.withdraw, nonce: 0, to, amount: '4000000000', holdId: 0, extraHash: null },
  { name: 'release', action: ACTION.release, nonce: 1, to, amount: '4000000000', holdId: 3, extraHash: null },
  { name: 'end_lockdown', action: ACTION.endLockdown, nonce: 2, to: '', amount: '0', holdId: 0, extraHash: null },
  {
    name: 'set_guardians', action: ACTION.setGuardians, nonce: 3, to: '', amount: '0', holdId: 0,
    guardians: [guardian1, guardian2], extraHash: hex(guardiansExtraHash([guardian1, guardian2])),
  },
  { name: 'set_daily_limit', action: ACTION.setDailyLimit, nonce: 4, to: '', amount: '2000000000', holdId: 0, extraHash: null },
  {
    name: 'rotate_pq_key', action: ACTION.rotatePqKey, nonce: 5, to: '', amount: '0', holdId: 0,
    newPublicKeyHex: hex(publicKey2), extraHash: hex(rotateExtraHash(publicKey2)),
  },
  { name: 'cancel', action: ACTION.cancel, nonce: 6, to, amount: '4000000000', holdId: 3, extraHash: null },
];

for (const c of cases) {
  const msg = buildPqMessage({
    vaultId, action: c.action, nonce: c.nonce, to: c.to,
    amount: BigInt(c.amount), holdId: c.holdId,
    extraHash: c.extraHash ? Buffer.from(c.extraHash, 'hex') : null,
  });
  c.messageHex = hex(msg);
  c.signatureHex = hex(pqSign(msg, secretKey));
}

const out = {
  description: 'Vaultline PQ signed-message test vectors. TEST-ONLY seed, published on purpose.',
  context: 'VAULTLINE-v1',
  networkPassphrase: NETWORK_PASSPHRASE,
  networkIdHex: hex(sha256(Buffer.from(NETWORK_PASSPHRASE, 'utf8'))),
  vaultId,
  seedHex: hex(seed),
  publicKeyHex: hex(publicKey),
  cases,
};
writeFileSync(join(ROOT, 'test-vectors/pq_msg.json'), JSON.stringify(out, null, 2) + '\n');
console.log('wrote test-vectors/pq_msg.json', cases.map((c) => c.name).join(', '));
