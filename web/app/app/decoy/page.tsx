'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AppHeader, BottomNav } from '@/components/Shell';
import { Icon } from '@/components/Icons';
import { DAILY_LIMIT_XLM } from '@/lib/config';
import { fmtUsdFromStroops, greeting, xlmToStroops } from '@/lib/format';
import { displayName, loadState } from '@/lib/store';
import { getTokenBalance } from '@/lib/vault';
// Decoy home (design 08): normal layout, no Vault card, no guardians row,
// different bottom nav. Balance is the real decoy account balance.
export default function Decoy() {
  const [state] = useState(loadState);
  const [balance, setBalance] = useState<bigint | null>(null);
  useEffect(() => {
    if (state.decoy) getTokenBalance(state.decoy.address).then(setBalance);
  }, [state.decoy]);
  // No decoy on this device (duress PIN never set, or storage cleared):
  // say so instead of loading forever. In real use the duress PIN setup
  // in Settings creates the decoy before this screen is reachable.
  if (!state.decoy) {
    return (
      <main className="phone">
        <AppHeader />
        <h1 style={{ fontSize: 30 }}>No decoy wallet yet</h1>
        <section className="card" style={{ marginTop: 20 }}>
          <p className="muted" style={{ lineHeight: 1.6 }}>
            This device has no decoy wallet. Set a duress PIN in Keys &amp; settings
            and Vaultline will create a small decoy account for it.
          </p>
          <Link className="btn btn-mint" style={{ marginTop: 16 }} href="/app/settings">Open Keys &amp; settings</Link>
        </section>
        <BottomNav decoy />
      </main>
    );
  }
  return (
    <main className="phone">
      <AppHeader />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div><div className="muted small">{greeting()}</div><h1 style={{ fontSize: 30 }}>{displayName(state)}</h1></div>
        <span className="avatar" style={{ background: '#5B3A2E' }}>{displayName(state).slice(0, 2).toUpperCase()}</span>
      </div>
      <section className="card" style={{ marginTop: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}><span className="muted">Spending · available today</span><span className="muted"><Icon name="eye" size={20} /></span></div>
        <div className="grotesk" style={{ fontSize: 46, fontWeight: 600, marginTop: 10 }}>
          {balance !== null ? fmtUsdFromStroops(balance < xlmToStroops(DAILY_LIMIT_XLM) ? balance : xlmToStroops(DAILY_LIMIT_XLM)) : '…'}
        </div>
        <div className="bar"><div style={{ width: `${balance !== null ? Math.max(0, Math.min(100, Number((balance * 100n) / xlmToStroops(DAILY_LIMIT_XLM)))) : 0}%` }} /></div>
        <div className="muted small">Daily limit {fmtUsdFromStroops(xlmToStroops(DAILY_LIMIT_XLM))} · resets at midnight</div>
      </section>
      <div className="actions">
        <Link className="action primary" href="/app/decoy/send"><span className="ico"><Icon name="send" size={22} /></span>Send</Link>
        <Link className="action" href="/app/decoy/receive"><span className="ico mint"><Icon name="receive" size={22} /></span>Receive</Link>
        <Link className="action" href="/app/decoy/receive"><span className="ico mint"><Icon name="plus" size={22} /></span>Add money</Link>
      </div>
      <h2 style={{ fontSize: 17, margin: '18px 0 6px' }}>Recent</h2>
      <p className="muted small">No recent activity on this account.</p>
      <BottomNav decoy />
    </main>
  );
}
