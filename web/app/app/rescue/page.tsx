'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { StrKey } from '@stellar/stellar-sdk';
import { TopBar } from '@/components/Shell';
import { VaultKeyImport } from '@/components/VaultKeyImport';
import { RecipientNotice, recipientReady, useRecipientCheck } from '@/components/RecipientCheck';
import { explorerTx } from '@/lib/config';
import { fmtUsdFromStroops, fmtXlm, shortAddr } from '@/lib/format';
import { ACTION, buildPqMessage, pqKeygen, pqSign } from '@/lib/pq';
import { isDuress, isUnlocked } from '@/lib/session';
import { loadState } from '@/lib/store';
import {
  friendlyError, getBalance, getConfig, getHolds, invoke, vaultArgs,
  type Hold, type VaultConfig,
} from '@/lib/vault';

// Rescue (Fix 3d): lost phone, new device, no passkey. The vault ID plus
// the offline vault key are enough: cancel any pending hold (cancel_pq)
// and move the whole balance to a safe address (withdraw_pq). The sponsor
// pays the fees; the ML-DSA signature is the only authorization, checked
// on-chain. This route is OPEN in the PIN gate on purpose.
export default function Rescue() {
  const [vaultId, setVaultId] = useState('');
  const [seed, setSeed] = useState<Uint8Array | null>(null);
  const [config, setConfig] = useState<VaultConfig | null>(null);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [holds, setHolds] = useState<Hold[]>([]);
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [done, setDone] = useState<{ label: string; hash: string }[]>([]);

  // Prefill only when it can't leak the real vault: no PIN on this device,
  // or this tab is already unlocked with the real PIN. Never in duress.
  // (Rescue sits outside the PIN gate, so an unconditional prefill would
  // show the real balance and holds behind the decoy with no PIN at all.)
  useEffect(() => {
    const s = loadState();
    if (!s.vaultId || isDuress()) return;
    if (!s.pin || isUnlocked()) setVaultId(s.vaultId);
  }, []);

  const id = vaultId.trim();
  const idValid = StrKey.isValidContract(id);
  const pending = holds.filter((h) => h.status === 0);
  const recipient = useRecipientCheck(to);
  const canSendToRecipient = recipientReady(recipient) && recipient.address === to.trim();

  const refresh = useCallback(async () => {
    if (!StrKey.isValidContract(id)) { setConfig(null); setBalance(null); setHolds([]); return; }
    const [c, b, h] = await Promise.all([getConfig(id), getBalance(id), getHolds(id)]);
    setConfig(c); setBalance(b); setHolds(h);
  }, [id]);

  useEffect(() => {
    if (!idValid) return;
    refresh().catch((e) => setErr(friendlyError(e)));
  }, [idValid, refresh]);

  async function signAndInvoke(
    label: string, method: string,
    build: (nonce: bigint) => Promise<{ args: Parameters<typeof invoke>[2] }>,
  ) {
    if (!seed) throw new Error('Load the vault key first.');
    const cfg = await getConfig(id); // fresh nonce, never a stale page copy
    const { args } = await build(cfg.pq_nonce);
    const r = await invoke(id, method, args);
    setDone((d) => [{ label, hash: r.hash }, ...d]);
    await refresh();
    return r;
  }

  async function cancelHold(hold: Hold) {
    setBusy(`cancel-${hold.id}`); setErr('');
    try {
      await signAndInvoke(`Hold #${hold.id} cancelled`, 'cancel_pq', async (nonce) => {
        const { secretKey } = pqKeygen(seed!);
        // cancel_pq signs over the hold's recipient and amount, like release.
        const msg = await buildPqMessage({
          vaultId: id, action: ACTION.cancel, nonce,
          to: hold.to, amount: hold.amount, holdId: hold.id,
        });
        return { args: [vaultArgs.scU32(hold.id), vaultArgs.scU64(nonce), vaultArgs.scBytes(pqSign(msg, secretKey))] };
      });
    } catch (e) { setErr(friendlyError(e)); } finally { setBusy(''); }
  }

  async function withdrawAll() {
    setBusy('withdraw'); setErr('');
    try {
      const dest = to.trim();
      if (!StrKey.isValidEd25519PublicKey(dest) && !StrKey.isValidContract(dest)) {
        throw new Error('That does not look like a Stellar address. Safe addresses start with G or C and are 56 characters.');
      }
      if (!canSendToRecipient) {
        throw new Error('Check the safe address first. Rescue will not move funds to a never-funded G-account, because that transfer would fail.');
      }
      const bal = await getBalance(id);
      if (bal <= 0n) throw new Error('This vault is empty, there is nothing to move.');
      await signAndInvoke('Everything moved to your safe address', 'withdraw_pq', async (nonce) => {
        const { secretKey } = pqKeygen(seed!);
        const msg = await buildPqMessage({
          vaultId: id, action: ACTION.withdraw, nonce, to: dest, amount: bal,
        });
        return { args: [vaultArgs.scAddr(dest), vaultArgs.scI128(bal), vaultArgs.scU64(nonce), vaultArgs.scBytes(pqSign(msg, secretKey))] };
      });
      setTo(''); setSeed(null);
    } catch (e) { setErr(friendlyError(e)); } finally { setBusy(''); }
  }

  return (
    <main className="phone">
      <TopBar title="Rescue your vault" back="/" />
      <span className="chip chip-mint">No phone needed · vault key only</span>
      <h1 style={{ fontSize: 34, lineHeight: 1.15, margin: '22px 0 12px' }}>Lost your phone?</h1>
      <p className="muted" style={{ lineHeight: 1.6 }}>
        Your money is not on the phone. With your <strong style={{ color: 'var(--text)' }}>vault ID</strong> and
        your <strong style={{ color: 'var(--text)' }}>vault key</strong> (the paper QR or file you saved away
        from the phone) you can stop any pending transfer and move everything to a safe address, from any device.
        No passkey, no PIN. Vaultline pays the network fee.</p>

      <section className="card" style={{ marginTop: 22 }}>
        <strong>1 · Your vault ID</strong>
        <label className="lbl" htmlFor="rescue-vault">Vault ID (starts with C)</label>
        <input id="rescue-vault" className="input" value={vaultId}
          onChange={(e) => { setVaultId(e.target.value); setErr(''); }}
          placeholder="C…" autoComplete="off" autoCapitalize="none" spellCheck={false} />
        {!vaultId && <p className="muted small" style={{ marginTop: 10 }}>
          Type your vault ID. You saved it with your vault key, and it is also in Settings once you unlock Vaultline.</p>}
        {vaultId && !idValid && <p className="muted small" style={{ marginTop: 10 }}>
          That does not look like a vault ID yet. It is 56 characters and starts with C.
          You saved it with your vault key, and it is also in Settings on your old device.</p>}
        {config && balance !== null && (
          <p className="muted small" style={{ marginTop: 12, lineHeight: 1.6 }}>
            Vault found. Balance <strong style={{ color: 'var(--text)' }}>{fmtUsdFromStroops(balance)} · {fmtXlm(balance)}</strong>
            {Number(config.lockdown_until) * 1000 > Date.now() ? ' · locked down (the vault key still works)' : ''}
            {' · '}{pending.length} pending hold{pending.length === 1 ? '' : 's'}.</p>
        )}
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <strong>2 · Your vault key</strong>
        <p className="muted small" style={{ margin: '8px 0 14px', lineHeight: 1.55 }}>
          Scan the paper QR, upload the key file, or paste it. The key is used on this device only
          and is never stored or sent anywhere.</p>
        {!seed ? <VaultKeyImport onSeed={setSeed} /> :
          <p className="ok" style={{ margin: 0 }}>Vault key loaded for this rescue only.</p>}
      </section>

      {config && (
        <section className="card" style={{ marginTop: 16 }}>
          <strong>3 · Stop pending transfers</strong>
          {pending.length === 0
            ? <p className="muted small" style={{ marginTop: 10 }}>No pending holds. Nothing is on its way out.</p>
            : pending.map((h) => (
              <div key={h.id} style={{ marginTop: 14, background: 'var(--ink-2)', border: '1px solid var(--line)', borderRadius: 14, padding: '12px 14px' }}>
                <strong>{fmtUsdFromStroops(h.amount)}</strong>
                <span className="muted small"> · {fmtXlm(h.amount)} to {shortAddr(h.to)} · hold #{h.id}
                  {' · releases '}{new Date(Number(h.unlock_at) * 1000).toLocaleString()}</span>
                <button className="btn btn-outline-amber" style={{ marginTop: 12 }}
                  disabled={!seed || !!busy} onClick={() => cancelHold(h)}>
                  {busy === `cancel-${h.id}` ? 'Cancelling…' : 'Cancel with vault key'}</button>
              </div>
            ))}
          {!seed && pending.length > 0 && <p className="muted small" style={{ marginTop: 10 }}>Load the vault key above to cancel.</p>}
        </section>
      )}

      {config && balance !== null && (
        <section className="card" style={{ marginTop: 16 }}>
          <strong>4 · Move everything to a safe address</strong>
          <p className="muted small" style={{ margin: '8px 0 0', lineHeight: 1.55 }}>
            Sends the full balance ({fmtUsdFromStroops(balance)} · {fmtXlm(balance)}) out of the vault
            in one vault-key withdrawal. Use a wallet only you control.</p>
          <label className="lbl" htmlFor="rescue-to">Safe address (G… or C…)</label>
          <input id="rescue-to" className="input" value={to} onChange={(e) => setTo(e.target.value)}
            placeholder="G… or C… address" autoComplete="off" autoCapitalize="none" spellCheck={false} />
          <RecipientNotice check={recipient} action="move your rescued funds" />
          <button className="btn btn-mint" style={{ marginTop: 16 }}
            disabled={!seed || !to.trim() || !canSendToRecipient || balance <= 0n || !!busy} onClick={withdrawAll}>
            {busy === 'withdraw' ? 'Moving…' : 'Move everything with vault key'}</button>
          {!seed && <p className="muted small" style={{ marginTop: 10 }}>Load the vault key above to move funds.</p>}
        </section>
      )}

      {err && <div className="err">{err}</div>}
      {done.map((d) => (
        <div className="ok" key={d.hash}>{d.label}.{' '}
          <a href={explorerTx(d.hash)} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>View transaction</a></div>
      ))}
      <p className="footnote" style={{ marginTop: 22 }}>
        Anyone holding the vault key can do this, which is why it lives away from your phone.
        Still have your phone? <Link href="/app" style={{ textDecoration: 'underline' }}>Open Vaultline</Link> instead.</p>
    </main>
  );
}
