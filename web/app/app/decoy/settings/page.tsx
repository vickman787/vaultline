'use client';
import { useState } from 'react';
import { TopBar, BottomNav } from '@/components/Shell';
import { Icon } from '@/components/Icons';
import { displayName, loadState } from '@/lib/store';

export default function DecoySettings() {
  const [state] = useState(loadState);
  const [notify, setNotify] = useState(true);
  const [help, setHelp] = useState(false);
  return (
    <main className="phone">
      <TopBar title="Settings" back="/app/decoy" />
      <section className="card">
        <div className="row">
          <span className="avatar" style={{ background: '#5B3A2E' }}>{displayName(state).slice(0, 2).toUpperCase()}</span>
          <div><strong>{displayName(state)}</strong><div className="muted small">This device</div></div>
        </div>
        <div className="row">
          <span className="avatar" style={{ background: 'var(--mint-bg)', borderRadius: 14, color: 'var(--mint)' }}><Icon name="bell" size={20} /></span>
          <div style={{ flex: 1 }}><strong>Notifications</strong><div className="muted small">Activity on this account</div></div>
          <button className={notify ? 'btn btn-mint' : 'btn'} style={{ minHeight: 40, padding: '8px 16px' }}
            aria-pressed={notify} onClick={() => setNotify(!notify)}>{notify ? 'On' : 'Off'}</button>
        </div>
        <div className="row">
          <span className="avatar" style={{ background: 'var(--mint-bg)', borderRadius: 14, color: 'var(--mint)' }}><Icon name="help" size={20} /></span>
          <div style={{ flex: 1 }}><strong>Help</strong><div className="muted small">Sending and receiving</div></div>
          <button className="btn" style={{ minHeight: 40, padding: '8px 16px' }}
            aria-expanded={help} onClick={() => setHelp(!help)}>{help ? 'Close' : 'Open'}</button>
        </div>
        {help && (
          <p className="muted small" style={{ lineHeight: 1.6, marginTop: 12 }}>
            To receive money, open Receive and share your address. To send, open Send,
            paste the other person&apos;s address, enter an amount and confirm. Transfers
            usually arrive within a few seconds and cannot be undone, so check the
            address carefully first.
          </p>
        )}
      </section>
      <BottomNav decoy />
    </main>
  );
}
