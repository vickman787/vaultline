// Per-tab session flags for the PIN gate. sessionStorage: cleared when the tab closes.
const UNLOCK = 'vaultline:unlockedAt';
const DURESS = 'vaultline:duress';
const IDLE_MS = 10 * 60_000; // re-ask PIN after 10 min idle
const safe = <T,>(f: () => T, d: T) => { try { return f(); } catch { return d; } };
export const isUnlocked = () => safe(() => Date.now() - Number(sessionStorage.getItem(UNLOCK) || 0) < IDLE_MS, false);
export const touchUnlock = () => safe(() => sessionStorage.setItem(UNLOCK, String(Date.now())), undefined);
export const lockNow = () => safe(() => sessionStorage.removeItem(UNLOCK), undefined);
export const isDuress = () => safe(() => sessionStorage.getItem(DURESS) === '1', false);
export const enterDuress = () => safe(() => { sessionStorage.removeItem(UNLOCK); sessionStorage.setItem(DURESS, '1'); }, undefined);
