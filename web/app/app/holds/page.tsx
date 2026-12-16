'use client';
import Link from 'next/link';
import { BottomNav, TopBar } from '@/components/Shell';
import { useVault } from '@/components/useVault';
import { fmtUsdFromStroops, shortAddr } from '@/lib/format';
import { HOLD_STATUS } from '@/lib/vault';
export default function Holds() {
  const v = useVault();
  return (
    <main className="phone">
      <TopBar title="Holds" />
      {v.holds.length === 0 && <p className="muted">{v.loading ? 'Reading holds…' : 'No holds yet. Send over your daily limit to start one.'}</p>}
      {v.holds.map((h) => (
        <Link key={h.id} href={`/app/holds/${h.id}`} className="card" style={{ display: 'block', marginBottom: 12,
          borderColor: h.status === 2 ? 'var(--amber)' : h.status === 0 ? 'var(--mint-deep)' : undefined }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <strong>Hold #{h.id} · {fmtUsdFromStroops(h.amount)}</strong>
            <span className={h.status === 2 ? 'amber' : 'mint'}>{HOLD_STATUS[h.status]}</span>
          </div>
          <div className="muted small" style={{ marginTop: 6 }}>to {shortAddr(h.to)} · unlocks {new Date(Number(h.unlock_at) * 1000).toLocaleString()}</div>
        </Link>
      ))}
      <BottomNav />
    </main>
  );
}
