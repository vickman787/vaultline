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
  pin?: { salt: string; hash: string };
  duressPin?: { salt: string; hash: string };
  // Pre-signed lockdown authorization, armed while the owner is present
  // (Settings) so the duress PIN can submit it silently: no passkey prompt
  // in front of a robber, and no dependence on that prompt being approved.
  // It can only ever call lockdown(72h) on this vault; submitting it early
  // locks the vault, which the vault key can lift. Single-use (auth nonce).
  lockdownArm?: { vaultId: string; func: string; auth: string[]; expiresLedger: number };
  looksFine: Record<string, boolean>;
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
export async function hashPin(pin: string, saltHex?: string) {
  const salt = saltHex ? Uint8Array.from(saltHex.match(/.{1,2}/g)!.map((h) => parseInt(h, 16)))
    : crypto.getRandomValues(new Uint8Array(16));
  const data = new Uint8Array([...salt, ...new TextEncoder().encode(pin)]);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data as BufferSource));
  const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return { salt: hex(salt), hash: hex(hash) };
}
export async function pinMatches(pin: string, stored?: { salt: string; hash: string }) {
  if (!stored) return false;
  return (await hashPin(pin, stored.salt)).hash === stored.hash;
}
