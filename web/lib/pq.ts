// ML-DSA vault key helpers. buildPqMessage MUST stay byte-identical to
// scripts/lib.mjs and contracts/vault/src/lib.rs (test-vectors/pq_msg.json).
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { NETWORK_PASSPHRASE } from './config';

export const PQ_CONTEXT = new TextEncoder().encode('VAULTLINE-v1');
export const ACTION = { withdraw: 1, release: 2, endLockdown: 3, setGuardians: 4, setDailyLimit: 5, rotatePqKey: 6, cancel: 7 } as const;

export async function sha256(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data as BufferSource));
}
export const toHex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
export const fromHex = (s: string) => new Uint8Array((s.trim().replace(/^0x/, '').match(/.{1,2}/g) || []).map((h) => parseInt(h, 16)));
export const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const fromB64url = (s: string) => {
  const t = s.trim().replace(/-/g, '+').replace(/_/g, '/');
  return new Uint8Array([...atob(t + '='.repeat((4 - (t.length % 4)) % 4))].map((c) => c.charCodeAt(0)));
};

export async function buildPqMessage(opts: {
  vaultId: string; action: number; nonce: bigint | number; to?: string;
  amount?: bigint; holdId?: number; extraHash?: Uint8Array | null; networkPassphrase?: string;
}): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [
    enc.encode('VAULTLINE-v1'),
    await sha256(enc.encode(opts.networkPassphrase || NETWORK_PASSPHRASE)),
    enc.encode(opts.vaultId),
    new Uint8Array([opts.action]),
  ];
  const nonce = new Uint8Array(8);
  new DataView(nonce.buffer).setBigUint64(0, BigInt(opts.nonce));
  parts.push(nonce);
  if (opts.to) parts.push(enc.encode(opts.to));
  const amount = new Uint8Array(16);
  let v = BigInt(opts.amount ?? 0n);
  if (v < 0n) v = (1n << 128n) + v;
  for (let i = 15; i >= 0; i--) { amount[i] = Number(v & 0xffn); v >>= 8n; }
  parts.push(amount);
  const hold = new Uint8Array(4);
  new DataView(hold.buffer).setUint32(0, (opts.holdId ?? 0) >>> 0);
  parts.push(hold);
  if (opts.extraHash) parts.push(opts.extraHash);
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

export function pqKeygen(seed?: Uint8Array) {
  const s = seed ?? crypto.getRandomValues(new Uint8Array(32));
  if (s.length !== 32) throw new Error('Vault key seed must be 32 bytes');
  const keys = ml_dsa65.keygen(s);
  return { seed: s, publicKey: keys.publicKey, secretKey: keys.secretKey };
}
export const pqSign = (message: Uint8Array, secretKey: Uint8Array) =>
  ml_dsa65.sign(message, secretKey, { context: PQ_CONTEXT });

/**
 * Vault-key export format (QR + file + paste all carry the same string):
 *   vaultline-vault-key:v1:<base64url(32-byte seed)>
 * The seed re-derives the full ML-DSA-65 keypair. Anyone holding it can
 * move vault funds above the limit — treat it like cash.
 */
export const exportVaultKey = (seed: Uint8Array) => `vaultline-vault-key:v1:${b64url(seed)}`;
export function importVaultKey(text: string): Uint8Array {
  const t = text.trim();
  const m = t.match(/vaultline-vault-key:v1:([A-Za-z0-9_-]+)/);
  if (m) { const seed = fromB64url(m[1]); if (seed.length === 32) return seed; }
  try { const j = JSON.parse(t); if (j.seed) return importVaultKey(String(j.seed)); } catch { /* not json */ }
  if (/^[0-9a-fA-F]{64}$/.test(t)) return fromHex(t);
  throw new Error('That does not look like a Vaultline vault key (expected vaultline-vault-key:v1:…)');
}
