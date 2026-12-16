import { DEMO_USD_PER_XLM, STROOPS } from './config';
export const xlmToStroops = (xlm: number | string) => BigInt(Math.round(Number(xlm) * 10_000_000));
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
