'use client';
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { TopBar } from '@/components/Shell';
import { Icon } from '@/components/Icons';
import { useVault } from '@/components/useVault';
import { fmtUsdFromStroops, fmtXlm } from '@/lib/format';
export default function Receive() {
  const v = useVault();
  const [qr, setQr] = useState('');
  const [copied, setCopied] = useState('');
  useEffect(() => { QRCode.toDataURL(v.vaultId, { width: 300, margin: 1 }).then(setQr); }, [v.vaultId]);
  const deposits = v.events.filter((e) => e.type === 'deposit');
  return (
    <main className="phone">
      <TopBar title="Receive" />
      <section className="card" style={{ textAlign: 'center' }}>
        <div className="qrbox">{qr && <img src={qr} alt="Vault deposit address QR" width={260} height={260} />}</div>
        <p className="grotesk" style={{ margin: '18px 0', wordBreak: 'break-all', fontSize: 14 }}>{v.vaultId}</p>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <button className="btn btn-mint" onClick={async () => {
            const url = `${location.origin}/app/receive`;
            if (navigator.share) await navigator.share({ title: 'Vaultline vault', text: v.vaultId, url }).catch(() => undefined);
            else { await navigator.clipboard?.writeText(v.vaultId); setCopied('Address copied'); }
          }}>Share link</button>
          <button className="btn" onClick={async () => { await navigator.clipboard?.writeText(v.vaultId); setCopied('Address copied'); }}>Copy</button>
        </div>
        {copied && <div className="ok">{copied}</div>}
      </section>
      <div style={{ marginTop: 22, display: 'grid', gap: 18 }}>
        {([
          ['deposit', 'Pay the vault directly', 'Send testnet XLM to this contract address, or use Add money on Home to deposit from your everyday account.'],
          ['lock', 'Deposits are locked by the rules', 'Once inside, money above the daily limit needs the vault key or a guardian-cancellable hold to leave.'],
          ['eye', 'Honest privacy note', 'This is one public deposit address. Private one-time stealth addresses are not shipped yet, so we do not claim them.'],
        ] as const).map(([ico, t, d]) => (
          <div key={t} style={{ display: 'flex', gap: 14 }}>
            <span className="avatar" style={{ background: 'var(--mint-bg)', borderRadius: 14, color: 'var(--mint)' }}><Icon name={ico} size={20} /></span>
            <div><strong>{t}</strong><p className="muted small" style={{ lineHeight: 1.55, marginTop: 4 }}>{d}</p></div>
          </div>
        ))}
      </div>
      <div className="card" style={{ marginTop: 26, textAlign: 'center' }}>
        <span className="mint" style={{ fontWeight: 600 }}>{deposits.length} deposits</span>
        <span className="muted"> recorded on this vault</span>
        {v.balance !== null && <div className="muted small" style={{ marginTop: 6 }}>Vault balance {fmtUsdFromStroops(v.balance)} · {fmtXlm(v.balance)}</div>}
      </div>
    </main>
  );
}
