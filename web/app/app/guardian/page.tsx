'use client';
import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Keypair } from '@stellar/stellar-sdk';
import { AppHeader, BottomNav } from '@/components/Shell';
import { useVault } from '@/components/useVault';
import { explorerTx } from '@/lib/config';
import { fmtUsdFromStroops, shortAddr, timeAgo } from '@/lib/format';
import { connectPasskeyWallet, getKit, passkeySupported, recordWalletBirth } from '@/lib/passkey';
import { loadState, saveState } from '@/lib/store';
import { friendlyError, invoke, submitFunc, vaultArgs } from '@/lib/vault';

function GuardianInner() {
  const params = useSearchParams();
  const linkedVault = params.get('vault') || undefined;
  const v = useVault(linkedVault);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');
  const [vaultInput, setVaultInput] = useState(linkedVault || '');
  const [watchCopied, setWatchCopied] = useState(false);
  const [addrCopied, setAddrCopied] = useState(false);
  const pending = v.holds.filter((h) => h.status === 0);
  const lockdownActive = v.config !== null && Number(v.config.lockdown_until) > Math.floor(Date.now() / 1000);
  const lockdownEvent = lockdownActive ? v.events.find((e) => e.type === 'lockdown') : undefined;
  const me = v.state.owner;
  const amGuardian = !!(me && v.config?.guardians.includes(me));

  useEffect(() => {
    if (linkedVault && !loadState().guardianVaults.includes(linkedVault)) {
      saveState({ guardianVaults: [...loadState().guardianVaults, linkedVault] });
    }
  }, [linkedVault]);

  async function connectPasskey() {
    setBusy('connect'); setErr('');
    try {
      if (!passkeySupported()) throw new Error('Passkeys need https/localhost and a device authenticator. Use the demo guardian account on this device instead.');
      const kit = getKit();
      const restored = await kit.connectWallet().catch(() => null);
      if (restored?.contractId) {
        saveState({ mode: 'passkey', owner: restored.contractId, credentialId: restored.credentialId });
      } else {
        const created = await kit.createWallet('Vaultline Guardian', 'Guardian', { autoSubmit: false });
        saveState({ mode: 'passkey', owner: created.contractId, credentialId: created.credentialId });
        if (created.relayerPayload) {
          const deployed = await submitFunc(created.relayerPayload.func, created.relayerPayload.auth);
          await recordWalletBirth(created.credentialId, deployed.hash, deployed.ledger);
        }
        await connectPasskeyWallet(created.credentialId, created.contractId);
      }
      location.reload();
    } catch (e) { setErr(friendlyError(e)); } finally { setBusy(''); }
  }
  function demoGuardian() {
    if (!loadState().demoSecret) {
      const kp = Keypair.random();
      saveState({ mode: 'demo-g', owner: kp.publicKey(), demoSecret: kp.secret() });
    }
    location.reload();
  }
  async function cancel(holdId: number) {
    if (!me) return;
    setBusy(`cancel-${holdId}`); setErr('');
    try {
      const r = await invoke(v.vaultId, 'cancel', [vaultArgs.scU32(holdId), vaultArgs.scAddr(me)]);
      setDone(r.hash); await v.refresh();
    } catch (e) { setErr(friendlyError(e)); } finally { setBusy(''); }
  }

  return (
    <main className="phone">
      <AppHeader />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div>
          <div className="muted small">Guardian view</div>
          <h1 style={{ fontSize: 30 }}>Guarding {v.config ? '1 vault' : '…'}</h1>
        </div>
        <span className="avatar">{(me || 'GU').slice(0, 2)}</span>
      </div>

      <section className="card" style={{ marginTop: 18 }}>
        <strong>Your guardian address</strong>
        <p className="muted small" style={{ margin: '8px 0', wordBreak: 'break-all' }}>
          {me || 'Not connected on this device yet.'}
          {me && <> · {amGuardian ? <span className="mint">listed on this vault ✓</span> : <span className="amber">not listed on this vault</span>}</>}
        </p>
        {!me && <>
          <button className="btn btn-mint" onClick={connectPasskey} disabled={!!busy}>Connect with passkey</button>
          <button className="btn btn-ghost" onClick={demoGuardian}>Use demo guardian account (testnet)</button>
        </>}
        {me && <button className="btn" onClick={async () => {
          await navigator.clipboard?.writeText(me);
          setAddrCopied(true); setTimeout(() => setAddrCopied(false), 2000);
        }}>{addrCopied ? 'Address copied' : 'Copy my address to share'}</button>}
        {me && v.config && me === v.config.owner && (
          <p className="muted small" style={{ marginTop: 12, lineHeight: 1.55 }}>
            This is your own vault. To add or remove guardians, go to{' '}
            <Link className="mint" href="/app/settings#guardians">Keys &amp; settings, Guardians</Link>.
            Saving a change there needs your vault key.</p>
        )}
        {me && !amGuardian && v.config && me !== v.config.owner && (
          <p className="muted small" style={{ marginTop: 12, lineHeight: 1.55 }}>
            You are watching this vault, but you are <strong style={{ color: 'var(--text)' }}>not
            a guardian yet</strong>. The watch link only lets you see pending holds, it does not
            give you cancel power. Send your address above to the vault owner. Once they add it
            in Settings and save with their vault key, this page will show you as listed and you
            can cancel held transfers.</p>
        )}
        {!me && (
          <p className="muted small" style={{ marginTop: 12, lineHeight: 1.55 }}>
            This is a guardian watch link: it shows this vault&apos;s pending holds, which are
            public chain data. It does not make you a guardian. Connect above to get your
            guardian address, send it to the owner, and they add you in Settings with their
            vault key. Only then can you cancel.</p>
        )}
        <label className="lbl" htmlFor="vault">Vault to watch</label>
        <div style={{ display: 'flex', gap: 10 }}>
          <input id="vault" className="input" value={vaultInput} onChange={(e) => setVaultInput(e.target.value)} placeholder="C…" />
          <button className="btn" style={{ width: 'auto' }} onClick={() => { location.href = `/app/guardian?vault=${vaultInput.trim()}`; }}>Watch</button>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 16, background: 'var(--ink-2)', border: '1px solid var(--line)', borderRadius: 14, padding: '10px 12px' }}>
          <span className="muted small" style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            Vault <strong style={{ color: 'var(--text)' }}>{shortAddr(v.vaultId)}</strong>
          </span>
          <button className="chip chip-mint" style={{ border: 'none', cursor: 'pointer', flex: 'none', minHeight: 36 }}
            onClick={async () => {
              await navigator.clipboard?.writeText(`${location.origin}/app/guardian?vault=${v.vaultId}`);
              setWatchCopied(true); setTimeout(() => setWatchCopied(false), 2000);
            }}>{watchCopied ? 'Copied' : 'Copy guardian watch link'}</button>
        </div>
        <p className="footnote">The watch link lets anyone open this guardian view and see pending
          holds. It does not make them a guardian, only guardians the owner adds in Settings
          with the vault key can cancel.</p>
      </section>

      {lockdownEvent && (
        <div className="card" style={{ marginTop: 16, background: 'var(--amber-bg)', borderColor: 'var(--amber)' }}>
          <div className="eyebrow amber" style={{ marginBottom: 8 }}>● VAULT LOCKED DOWN</div>
          <p>This vault was locked down {timeAgo(lockdownEvent.at)}. Check on the owner. Holds cannot execute during lockdown.</p>
        </div>
      )}
      {err && <div className="err">{err}</div>}
      {done && <div className="ok">Transfer cancelled. <a href={explorerTx(done)} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>View transaction</a></div>}

      {pending.length === 0 && <p className="muted" style={{ marginTop: 24 }}>{v.loading ? 'Checking for held transfers…' : 'No held transfers need a look right now.'}</p>}
      {pending.map((h) => {
        const leftSecs = Math.max(0, Number(h.unlock_at) - Math.floor(Date.now() / 1000));
        const multiple = v.config && v.config.daily_limit > 0n ? Number(h.amount / v.config.daily_limit) : 0;
        const seenBefore = v.events.some((e) => e.type === 'spend' && String(e.data.to) === h.to);
        const fine = v.state.looksFine[`${v.vaultId}:${h.id}`];
        return (
          <section key={h.id} className="card" style={{ marginTop: 18, background: 'var(--amber-bg)', borderColor: 'var(--amber)' }}>
            <div className="eyebrow amber" style={{ marginBottom: 14 }}>● NEEDS A LOOK</div>
            <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
              <span className="avatar" style={{ background: '#5B3A2E' }}>{shortAddr(v.config?.owner).slice(0, 2)}</span>
              <div><strong>Owner started a big transfer</strong><br />
                <span className="muted small">{timeAgo(Number(h.created))} · hold #{h.id}</span></div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, margin: '18px 0' }}>
              <div className="card" style={{ background: 'rgba(0,0,0,.25)' }}><div className="muted small">Amount</div>
                <div className="grotesk" style={{ fontSize: 26 }}>{fmtUsdFromStroops(h.amount)}</div></div>
              <div className="card" style={{ background: 'rgba(0,0,0,.25)' }}><div className="muted small">Releases in</div>
                <div className="grotesk" style={{ fontSize: 26 }}>{Math.floor(leftSecs / 3600)}h {Math.floor((leftSecs % 3600) / 60)}m</div></div>
            </div>
            <ul style={{ marginLeft: 18, lineHeight: 1.7 }} className="muted">
              <li>To {seenBefore ? 'a recipient paid before' : <><strong style={{ color: 'var(--text)' }}>a new recipient</strong> never paid from this vault</>} ({shortAddr(h.to)})</li>
              <li>{multiple > 0 ? `${multiple}× the daily spending limit` : 'Above the daily spending limit'}</li>
              <li>Started {new Date(Number(h.created) * 1000).toLocaleTimeString()}</li>
            </ul>
            <p className="muted small" style={{ margin: '16px 0' }}>You can only stop this transfer. You can never move or see the rest of the owner&apos;s money.</p>
            {fine ? <div className="ok">You marked this as fine. It will release when the hold ends.</div> : <>
              <button className="btn btn-amber" disabled={!amGuardian || !!busy} onClick={() => cancel(h.id)}>
                {busy === `cancel-${h.id}` ? 'Cancelling…' : amGuardian ? 'Cancel transfer' : 'Connect a listed guardian to cancel'}</button>
              <button className="btn btn-ghost" onClick={() => saveState({ looksFine: { ...loadState().looksFine, [`${v.vaultId}:${h.id}`]: true } })}>
                Looks fine, let it through</button>
            </>}
          </section>
        );
      })}
      <BottomNav />
    </main>
  );
}
export default function Guardian() {
  return <Suspense fallback={<main className="phone"><p className="muted">Loading guardian view…</p></main>}><GuardianInner /></Suspense>;
}
