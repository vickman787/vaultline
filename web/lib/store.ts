// Device-local state. No vault secrets are stored except the clearly
// labelled testnet "demo G-account" key (desktop/judge fallback) and the
// decoy account key; the ML-DSA seed and passkey never touch storage.
export type IdentityMode = 'passkey' | 'demo-g';
export interface VaultlineState {
  name: string;
  mode?: IdentityMode;
  owner?: string;          // C-address (passkey) or G-address (demo)
  credentialId?: string;
  demoSecret?: string;     // testnet-only demo G key, this device only
  vaultId?: string;
  guardianVaults: string[];
  decoy?: { address: string; secret: string };
  pin?: PinRecord;
  duressPin?: PinRecord;
  pinAttempts?: { failures: number; lockedUntil: number };
  // Pre-signed lockdown authorization, armed while the owner is present
  // (Settings) so the duress PIN can submit it silently: no passkey prompt
  // in front of a robber, and no dependence on that prompt being approved.
  // It can only ever call lockdown(72h) on this vault; submitting it early
  // locks the vault, which the vault key can lift. Single-use (auth nonce).
  lockdownArm?: { vaultId: string; func: string; auth: string[]; expiresLedger: number };
  looksFine: Record<string, boolean>;
}
export interface PinRecord {
  salt: string;
  hash: string;
  // Absent on records written before 2026-12-28 (single-round SHA-256).
  // Those still verify once, then migrate to PBKDF2 on successful unlock.
  algo?: 'pbkdf2-sha256';
  iterations?: number;
}
const KEY = 'vaultline:v1';
export const emptyState: VaultlineState = { name: '', guardianVaults: [], looksFine: {} };
export function loadState(): VaultlineState {
  if (typeof window === 'undefined') return emptyState;
  try {
    const state = { ...emptyState, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
    // Migration: early builds defaulted the name to the design mockups'
    // sample person ("Ada") and persisted it on any save. Clear that
    // default unless this device actually set up an identity/vault, in
    // which case the user may genuinely have typed that name themselves.
    if (state.name === 'Ada' && !state.owner && !state.vaultId) state.name = '';
    return state;
  } catch { return emptyState; }
}
/** Name to greet with: the user's own, or a neutral fallback. Never a sample persona. */
export const displayName = (s: VaultlineState) => s.name.trim() || 'Welcome';
export function saveState(patch: Partial<VaultlineState>): VaultlineState {
  const next = { ...loadState(), ...patch };
  localStorage.setItem(KEY, JSON.stringify(next));
  window.dispatchEvent(new Event('vaultline-state'));
  return next;
}
const PIN_ITERATIONS = 210_000;
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (h: string) => Uint8Array.from(h.match(/.{1,2}/g)!.map((x) => parseInt(x, 16)));
function sameHex(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function legacyHashPin(pin: string, saltHex: string) {
  const data = new Uint8Array([...unhex(saltHex), ...new TextEncoder().encode(pin)]);
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', data as BufferSource)));
}
/** Slow KDF for new PIN records: PBKDF2-HMAC-SHA-256, 210k iterations.
 *  Two records are checked per unlock (duress, then real), so this is
 *  tuned to stay well under a second on a phone while making offline
 *  guessing from extracted storage ~5 orders of magnitude slower than
 *  the old single SHA-256 (security regression R42, 2026-12-28). */
export async function hashPin(pin: string, saltHex?: string): Promise<PinRecord> {
  const salt = saltHex ? unhex(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: PIN_ITERATIONS, hash: 'SHA-256' }, key, 256);
  return { salt: hex(salt), hash: hex(new Uint8Array(bits)), algo: 'pbkdf2-sha256', iterations: PIN_ITERATIONS };
}
export async function verifyPin(pin: string, stored?: PinRecord):
  Promise<{ matches: boolean; upgraded?: PinRecord }> {
  if (!stored) return { matches: false };
  if (stored.algo === 'pbkdf2-sha256') {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: unhex(stored.salt) as BufferSource,
        iterations: stored.iterations || PIN_ITERATIONS, hash: 'SHA-256' }, key, 256);
    return { matches: sameHex(hex(new Uint8Array(bits)), stored.hash) };
  }
  // Legacy single-round SHA-256: verify, then hand back a PBKDF2 record
  // for the caller to persist, so migration needs no PIN reset.
  const matches = sameHex(await legacyHashPin(pin, stored.salt), stored.hash);
  return matches ? { matches, upgraded: await hashPin(pin) } : { matches };
}
export async function pinMatches(pin: string, stored?: PinRecord) {
  return (await verifyPin(pin, stored)).matches;
}
// Progressive lockout after wrong PINs, persisted so closing the tab
// does not reset it. First 3 failures are free (typos); then 5s,
// doubling to a 5-minute cap. A correct PIN, real or duress, is never
// delayed beyond an already-running lockout, and success resets it.
export function pinLockoutRemainingMs(state: VaultlineState, now = Date.now()) {
  return Math.max(0, (state.pinAttempts?.lockedUntil || 0) - now);
}
export function recordPinFailure(state: VaultlineState, now = Date.now()) {
  const failures = (state.pinAttempts?.failures || 0) + 1;
  const delayMs = failures <= 3 ? 0 : Math.min(300_000, 5_000 * 2 ** (failures - 4));
  const pinAttempts = { failures, lockedUntil: delayMs ? now + delayMs : 0 };
  saveState({ pinAttempts });
  return { ...pinAttempts, delayMs };
}
export function clearPinFailures() {
  if (loadState().pinAttempts) saveState({ pinAttempts: undefined });
}
