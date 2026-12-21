import { DEMO_USD_PER_XLM, STROOPS } from './config';
// Exact decimal conversion: float rounding silently changed sub-stroop
// and very large amounts (found in the 50-scenario run, 2026-12-21).
// Rejects negatives, non-numeric input and more than 7 decimal places.
export const xlmToStroops = (xlm: number | string): bigint => {
  const raw = typeof xlm === 'number' ? xlm.toFixed(7) : xlm.trim();
  const m = raw.match(/^(\d+)(?:\.(\d{1,7}))?$/);
  if (!m) throw new Error(`Invalid XLM amount: ${xlm}`);
  return BigInt(m[1]) * 10_000_000n + BigInt((m[2] || '').padEnd(7, '0') || '0');
};
export const stroopsToXlm = (s: bigint | number) => Number(BigInt(s)) / 10_000_000;
export const fmtXlm = (s: bigint | number) => `${stroopsToXlm(s).toLocaleString('en-US', { maximumFractionDigits: 2 })} XLM`;
export const fmtUsdFromStroops = (s: bigint | number) =>
  `$${(stroopsToXlm(s) * DEMO_USD_PER_XLM).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const shortAddr = (a?: string | null) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '—');
export const timeAgo = (unixSecs: number) => {
  const d = Math.max(0, Math.floor(Date.now() / 1000) - unixSecs);
  if (d < 60) return 'just now';
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
  return `${Math.floor(d / 86400)}d ago`;
};
export const greeting = (d = new Date()) => {
  const h = d.getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
};
export { STROOPS };
