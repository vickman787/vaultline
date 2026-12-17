'use client';
import { use, useEffect, useState } from 'react';
import { Dial } from '@/components/Dial';
import { TopBar } from '@/components/Shell';
import { Icon } from '@/components/Icons';
import { useVault } from '@/components/useVault';
import { VaultKeyImport } from '@/components/VaultKeyImport';
import { explorerTx } from '@/lib/config';
import { fmtUsdFromStroops, fmtXlm, shortAddr } from '@/lib/format';
import { ACTION, buildPqMessage, pqKeygen, pqSign } from '@/lib/pq';
import { friendlyError, getConfig, invoke, vaultArgs } from '@/lib/vault';

export default function HoldDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const holdId = Number(id);
  const v = useVault();
  const hold = v.holds.find((h) => h.id === holdId);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [seed, setSeed] = useState<Uint8Array | null>(null);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t); }, []);

  if (!hold) return <main className="phone"><TopBar title="Transfer on hold" back="/app/holds" />
    <p className="muted">{v.loading ? 'Reading hold from chain…' : `Hold #${holdId} not found on this vault.`}</p></main>;

  const total = Number(hold.unlock_at - hold.created) || 1;
  const leftSecs = Math.max(0, Number(hold.unlock_at) - Math.floor(now / 1000));
  const fraction = hold.status === 0 ? leftSecs / total : 0;
  const hh = String(Math.floor(leftSecs / 3600)).padStart(2, '0');
  const mm = String(Math.floor((leftSecs % 3600) / 60)).padStart(2, '0');
  const ss = String(leftSecs % 60).padStart(2, '0');
  const cancelled = hold.status === 2;
  const holdTo = hold.to;
  const holdAmount = hold.amount;

  async function act(kind: 'cancel' | 'execute' | 'release' | 'cancelPq') {
    setBusy(kind); setErr('');
    try {
      let r;
      if (kind === 'cancel') {
        const by = v.state.owner;
        if (!by) throw new Error('Connect the owner or guardian wallet on this device to cancel.');
        r = await invoke(v.vaultId, 'cancel', [vaultArgs.scU32(holdId), vaultArgs.scAddr(by)]);
      } else if (kind === 'cancelPq') {
        if (!seed) throw new Error('Load the vault key first.');
        const cfg = await getConfig(v.vaultId);
        const { secretKey } = pqKeygen(seed);
        // cancel_pq signs over the hold's recipient and amount, like release.
        const msg = await buildPqMessage({
          vaultId: v.vaultId, action: ACTION.cancel, nonce: cfg.pq_nonce,
          to: holdTo, amount: holdAmount, holdId,
        });
        r = await invoke(v.vaultId, 'cancel_pq', [vaultArgs.scU32(holdId), vaultArgs.scU64(cfg.pq_nonce), vaultArgs.scBytes(pqSign(msg, secretKey))]);
      } else if (kind === 'execute') {
        r = await invoke(v.vaultId, 'execute', [vaultArgs.scU32(holdId)]);
      } else {
        if (!seed) throw new Error('Load the vault key first.');
        const cfg = await getConfig(v.vaultId);
        const { secretKey } = pqKeygen(seed);
        // The contract signs over the hold's recipient and amount too
        // (release_pq: Some(&hold.to), hold.amount, hold_id). Omitting
        // them made ML-DSA verification fail in the UI.
        const msg = await buildPqMessage({
          vaultId: v.vaultId, action: ACTION.release, nonce: cfg.pq_nonce,
          to: holdTo, amount: holdAmount, holdId,
        });
        r = await invoke(v.vaultId, 'release_pq', [vaultArgs.scU32(holdId), vaultArgs.scU64(cfg.pq_nonce), vaultArgs.scBytes(pqSign(msg, secretKey))]);
      }
      setDone(r.hash); await v.refresh();
    } catch (e) { setErr(friendlyError(e)); } finally { setBusy(''); }
  }

  return (
    <main className="phone">
      <TopBar title="Transfer on hold" back="/app/holds" />
      <div style={{ display: 'flex', justifyContent: 'center', position: 'relative', margin: '10px 0 6px' }}>
        <Dial size={230} fractionLeft={fraction} cancelled={cancelled} inner={false} />
        <div style={{ position: 'absolute', top: '36%', textAlign: 'center' }}>
          <div className="grotesk" style={{ fontSize: 38, fontWeight: 600 }}>
            {cancelled ? 'Cancelled' : hold.status === 1 ? 'Released' : `${hh}:${mm}:${ss}`}
          </div>
          <div className="muted small">{cancelled ? 'money stayed in your vault' : hold.status === 1 ? 'money sent' : 'until release'}</div>
        </div>
      </div>
      <div style={{ textAlign: 'center', marginBottom: 20 }}>
        <div className="grotesk" style={{ fontSize: 36, fontWeight: 600 }}>{fmtUsdFromStroops(hold.amount)}</div>
        <div className="muted">to {shortAddr(hold.to)} · {fmtXlm(hold.amount)} · releases {new Date(Number(hold.unlock_at) * 1000).toLocaleString()}</div>
      </div>
      <section className="card" style={{ padding: '6px 18px' }}>
        {(v.config?.guardians.length ? v.config.guardians : []).map((g) => (
          <div className="row" key={g}><span className="mint"><Icon name="check" size={18} /></span> Guardian {shortAddr(g)} can cancel
            <span className="muted small" style={{ marginLeft: 'auto' }}>On-chain</span></div>
        ))}
        <div className="row"><span className="mint"><Icon name="lock" size={18} /></span> Money stays in your vault until release</div>
      </section>
      {err && <div className="err">{err}</div>}
      {done && <div className="ok">Done. <a href={explorerTx(done)} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>View transaction</a></div>}
      <div style={{ flex: 1 }} />
      {hold.status === 0 && leftSecs > 0 && (
        <>
          <button className="btn btn-outline-amber" disabled={!!busy} onClick={() => act('cancel')}>
            {busy === 'cancel' ? 'Cancelling…' : 'Cancel this transfer'}</button>
          <button className="btn" style={{ marginTop: 12 }} onClick={() => setShowKey(!showKey)}>Use vault key</button>
          {showKey && <div style={{ marginTop: 16 }}>
            {!seed ? <VaultKeyImport onSeed={setSeed} /> : (<>
              <button className="btn btn-mint" disabled={!!busy} onClick={() => act('release')}>
                {busy === 'release' ? 'Releasing…' : 'Release now with vault key'}</button>
              <button className="btn btn-outline-amber" style={{ marginTop: 12 }} disabled={!!busy} onClick={() => act('cancelPq')}>
                {busy === 'cancelPq' ? 'Cancelling…' : 'Cancel with vault key'}</button>
            </>)}
          </div>}
        </>
      )}
      {hold.status === 0 && leftSecs === 0 && (<>
        <button className="btn btn-mint" disabled={!!busy} onClick={() => act('execute')}>
          {busy === 'execute' ? 'Releasing…' : 'Execute — send now'}</button>
        <button className="btn" style={{ marginTop: 12 }} onClick={() => setShowKey(!showKey)}>Cancel with vault key</button>
        {showKey && <div style={{ marginTop: 16 }}>
          {!seed ? <VaultKeyImport onSeed={setSeed} /> :
            <button className="btn btn-outline-amber" disabled={!!busy} onClick={() => act('cancelPq')}>
              {busy === 'cancelPq' ? 'Cancelling…' : 'Cancel with vault key'}</button>}
        </div>}
      </>)}
      <p className="footnote">Demo holds last 2 minutes; production holds last 24 hours. Anyone can execute after unlock, nobody can execute early or during lockdown.</p>
    </main>
  );
}
