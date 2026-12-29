'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { TopBar } from '@/components/Shell';
import { Icon } from '@/components/Icons';
import { useVault } from '@/components/useVault';
import { VaultKeyImport } from '@/components/VaultKeyImport';
import { RecipientNotice, recipientReady, useRecipientCheck } from '@/components/RecipientCheck';
import { explorerTx } from '@/lib/config';
import { fmtUsdFromStroops, fmtXlm, xlmToStroops } from '@/lib/format';
import { ACTION, buildPqMessage, pqKeygen, pqSign } from '@/lib/pq';
import { friendlyError, getConfig, invoke, vaultArgs } from '@/lib/vault';

export default function Send() {
  const v = useVault();
  const router = useRouter();
  const [to, setTo] = useState('');
  const [xlm, setXlm] = useState('');
  const [sheet, setSheet] = useState(false);
  const [choice, setChoice] = useState<'hold' | 'pq'>('hold');
  const [seed, setSeed] = useState<Uint8Array | null>(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');
  const amount = (() => { try { return xlmToStroops(xlm || '0'); } catch { return 0n; } })();
  const limitLeft = v.config && v.spent !== null
    ? (v.config.daily_limit > v.spent ? v.config.daily_limit - v.spent : 0n) : null;
  // Available today is also capped by the vault balance (empty vault = $0).
  const available = limitLeft !== null && v.balance !== null
    ? (limitLeft < v.balance ? limitLeft : v.balance) : null;
  const over = limitLeft !== null && amount > limitLeft;
  const insufficient = v.balance !== null && amount > v.balance;
  const recipient = useRecipientCheck(to);
  const canSendToRecipient = recipientReady(recipient) && recipient.address === to.trim();

  async function doSpend() {
    if (!canSendToRecipient) { setErr('Check the recipient address first. Vaultline will not send to a never-funded G-account.'); return; }
    setBusy('spend'); setErr('');
    try {
      const r = await invoke(v.vaultId, 'spend', [vaultArgs.scAddr(to.trim()), vaultArgs.scI128(amount)]);
      setDone(r.hash);
    } catch (e) { setErr(friendlyError(e)); } finally { setBusy(''); }
  }
  async function doHold() {
    if (!canSendToRecipient) { setErr('Check the recipient address first. A hold to a never-funded G-account could not execute.'); return; }
    setBusy('hold'); setErr('');
    try {
      const r = await invoke(v.vaultId, 'request', [vaultArgs.scAddr(to.trim()), vaultArgs.scI128(amount)]);
      const id = r.returnValue !== undefined ? Number(r.returnValue) : null;
      if (id !== null && !Number.isNaN(id)) router.push(`/app/holds/${id}`);
      else { setDone(r.hash); setSheet(false); }
    } catch (e) { setErr(friendlyError(e)); } finally { setBusy(''); }
  }
  async function doPq() {
    if (!seed) return;
    if (!canSendToRecipient) { setErr('Check the recipient address first. Vaultline will not send to a never-funded G-account.'); return; }
    setBusy('pq'); setErr('');
    try {
      const cfg = await getConfig(v.vaultId);
      const { secretKey } = pqKeygen(seed);
      const msg = await buildPqMessage({ vaultId: v.vaultId, action: ACTION.withdraw, nonce: cfg.pq_nonce, to: to.trim(), amount });
      const sig = pqSign(msg, secretKey);
      const r = await invoke(v.vaultId, 'withdraw_pq', [
        vaultArgs.scAddr(to.trim()), vaultArgs.scI128(amount), vaultArgs.scU64(cfg.pq_nonce), vaultArgs.scBytes(sig),
      ]);
      setDone(r.hash); setSheet(false); setSeed(null);
    } catch (e) { setErr(friendlyError(e)); } finally { setBusy(''); }
  }

  return (
    <main className="phone">
      <TopBar title="Send" />
      {v.isDemoVault && <div className="ok">Demo vault, not your money: read-only here. <a href="/app/onboard" style={{ textDecoration: 'underline' }}>Set up your own vault</a> to send.</div>}
      <label className="lbl" htmlFor="to">Recipient address</label>
      <input id="to" className="input" value={to} onChange={(e) => setTo(e.target.value)} placeholder="G… or C…" autoComplete="off" />
      <div className="muted small" style={{ marginTop: 8 }}>{to ? 'Recipient check' : 'Paste a Stellar testnet address'}</div>
      <RecipientNotice check={recipient} />
      <label className="lbl" htmlFor="amt">Amount (XLM)</label>
      <input id="amt" className="input grotesk" style={{ fontSize: 34, textAlign: 'center', padding: 22 }}
        inputMode="decimal" value={xlm} onChange={(e) => setXlm(e.target.value)} placeholder="0" />
      <p className="muted" style={{ textAlign: 'center', marginTop: 10 }}>
        ≈ {fmtUsdFromStroops(amount)} at the $0.10 demo rate
        {available !== null && <> · {fmtUsdFromStroops(available)} available today</>}
      </p>
      {insufficient && amount > 0n && (
        <div className="err">Your vault holds {fmtXlm(v.balance ?? 0n)} ({fmtUsdFromStroops(v.balance ?? 0n)}), so this amount cannot be sent yet. Add money on the Home screen first.</div>
      )}
      {err && <div className="err">{err}</div>}
      {done && <div className="ok">Sent. <a href={explorerTx(done)} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>View transaction</a></div>}
      <div style={{ flex: 1 }} />
      <button className="btn btn-mint" disabled={!to || !canSendToRecipient || amount <= 0n || !!busy || v.isDemoVault || insufficient}
        onClick={() => (over ? setSheet(true) : doSpend())}>
        {busy === 'spend' ? 'Sending…' : over ? 'Continue' : `Send ${fmtXlm(amount)}`}
      </button>
      <p className="footnote">Under the daily limit this sends straight away with your everyday key.
        Over the limit, you choose a hold or the vault key. Nothing on this phone can make a hold shorter.</p>

      {sheet && (
        <div className="sheet" role="dialog" aria-label="Over limit options">
          <div className="grab" />
          <h2 style={{ fontSize: 26 }}>This is over today&apos;s limit</h2>
          <p className="muted" style={{ margin: '12px 0 6px', lineHeight: 1.55 }}>
            You have {available !== null ? fmtUsdFromStroops(available) : '—'} available to spend today. To send {fmtUsdFromStroops(amount)}, choose how to unlock the vault.</p>
          <button className={`option ${choice === 'hold' ? 'selected' : ''}`} onClick={() => setChoice('hold')}>
            <span className="ico"><Icon name="clock" size={22} /></span>
            <span><strong>24-hour hold</strong> <span className="chip chip-mint">Safest</span><br />
              <span className="muted small">Demo: releases in 2 minutes. You or a guardian can cancel until then.</span></span>
          </button>
          <button className={`option ${choice === 'pq' ? 'selected' : ''}`} onClick={() => setChoice('pq')}>
            <span className="ico"><Icon name="qr" size={22} /></span>
            <span><strong>Scan vault key</strong><br />
              <span className="muted small">Sends now. Uses the quantum-safe key you keep away from this phone.</span></span>
          </button>
          {choice === 'pq' && !seed && <VaultKeyImport onSeed={setSeed} />}
          {choice === 'pq' && seed && <div className="ok">Vault key loaded. It stays in memory for this send only.</div>}
          <p className="muted small" style={{ margin: '14px 0', display: 'flex', gap: 8, alignItems: 'flex-start' }}><span className="mint" style={{ marginTop: 1 }}><Icon name="shield" size={16} /></span><span>If someone is forcing you, nothing on this phone can make the hold shorter.</span></p>
          {err && <div className="err">{err}</div>}
          <button className="btn btn-mint" disabled={!!busy || !canSendToRecipient || (choice === 'pq' && !seed)}
            onClick={choice === 'hold' ? doHold : doPq}>
            {busy ? 'Working…' : choice === 'hold' ? 'Start hold (demo: 2 minutes)' : 'Send now with vault key'}
          </button>
          <button className="btn btn-ghost" onClick={() => setSheet(false)}>Not now</button>
        </div>
      )}
    </main>
  );
}
