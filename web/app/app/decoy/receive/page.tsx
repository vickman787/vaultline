'use client';
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { TopBar, BottomNav } from '@/components/Shell';
import { Icon } from '@/components/Icons';
import { loadState } from '@/lib/store';

export default function DecoyReceive() {
  const [state] = useState(loadState);
  const address = state.decoy?.address || '';
  const [qr, setQr] = useState('');
  const [copied, setCopied] = useState('');
  useEffect(() => {
    if (address) QRCode.toDataURL(address, { width: 300, margin: 1 }).then(setQr).catch(() => undefined);
  }, [address]);
  return (
    <main className="phone">
      <TopBar title="Receive" back="/app/decoy" />
      <section className="card" style={{ textAlign: 'center' }}>
        <div className="qrbox">{qr && <img src={qr} alt="Your address QR" width={260} height={260} />}</div>
        <p className="grotesk" style={{ margin: '18px 0', wordBreak: 'break-all', fontSize: 14 }}>{address}</p>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <button className="btn btn-mint" onClick={async () => {
            if (navigator.share) await navigator.share({ title: 'My address', text: address }).catch(() => undefined);
            else { await navigator.clipboard?.writeText(address); setCopied('Address copied'); }
          }}>Share</button>
          <button className="btn" onClick={async () => { await navigator.clipboard?.writeText(address); setCopied('Address copied'); }}>Copy</button>
        </div>
        {copied && <div className="ok">{copied}</div>}
      </section>
      <div style={{ marginTop: 22, display: 'grid', gap: 18 }}>
        {([
          ['deposit', 'Add money', 'Send testnet XLM to this address and it shows up here.'],
          ['eye', 'Check the address', 'Always confirm the full address before sending. Transfers cannot be undone.'],
        ] as const).map(([ico, t, d]) => (
          <div key={t} style={{ display: 'flex', gap: 14 }}>
            <span className="avatar" style={{ background: 'var(--mint-bg)', borderRadius: 14, color: 'var(--mint)' }}><Icon name={ico} size={20} /></span>
            <div><strong>{t}</strong><p className="muted small" style={{ lineHeight: 1.55, marginTop: 4 }}>{d}</p></div>
          </div>
        ))}
      </div>
      <BottomNav decoy />
    </main>
  );
}
