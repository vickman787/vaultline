// JS PQ message bytes must match test-vectors/pq_msg.json exactly,
// the same vectors the Rust contract test checks. 7 cases, incl. cancel (7).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildPqMessage, hex } from './lib.mjs';

const v = JSON.parse(readFileSync(new URL('../test-vectors/pq_msg.json', import.meta.url), 'utf8'));

test('pq vectors cover all 7 actions including cancel', () => {
  assert.equal(v.cases.length, 7);
  assert.ok(v.cases.some((c) => c.name === 'cancel' && c.action === 7));
});

for (const c of v.cases) {
  test(`pq message bytes: ${c.name}`, () => {
    const msg = buildPqMessage({
      vaultId: v.vaultId,
      action: c.action,
      nonce: c.nonce,
      to: c.to || '',
      amount: BigInt(c.amount),
      holdId: c.holdId,
      extraHash: c.extraHash ? Buffer.from(c.extraHash, 'hex') : null,
      networkPassphrase: v.networkPassphrase,
    });
    assert.equal(hex(msg), c.messageHex);
  });
}
