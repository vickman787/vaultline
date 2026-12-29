'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import QRCode from 'qrcode';
import { Address, Keypair, StrKey, nativeToScVal } from '@stellar/stellar-sdk';
import { BottomNav, TopBar } from '@/components/Shell';
import { useVault } from '@/components/useVault';
import { VaultKeyImport } from '@/components/VaultKeyImport';
import { explorerContract, explorerTx, NATIVE_SAC } from '@/lib/config';
import { fmtUsdFromStroops, fmtXlm, shortAddr, xlmToStroops } from '@/lib/format';
import { ACTION, buildPqMessage, exportVaultKey, pqKeygen, pqSign, sha256 } from '@/lib/pq';
import { touchUnlock } from '@/lib/session';
import { hashPin, loadState, saveState } from '@/lib/store';
import { armLockdown, friendlyError, getConfig, getTokenBalance, invoke, lockdownArmStatus, sponsorAddress, vaultArgs } from '@/lib/vault';

export default function Settings() {
  const v = useVault();
  const [pin, setPin] = useState('');
  const [duress, setDuress] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [seed, setSeed] = useState<Uint8Array | null>(null);
  const [busy, setBusy] = useState('');
  // Guardian draft: null = showing the on-chain list untouched. Edits
  // build a draft; nothing changes on-chain until the vault key signs.
  const [draft, setDraft] = useState<string[] | null>(null);
  const [newGuardian, setNewGuardian] = useState('');
  const [copied, setCopied] = useState('');
  const [armState, setArmState] = useState<'armed' | 'missing' | 'expiring' | ''>('');
  const [limitInput, setLimitInput] = useState('');
  const [limitSeed, setLimitSeed] = useState<Uint8Array | null>(null);
  const [confirmLimit, setConfirmLimit] = useState(false);
  const [newSeed, setNewSeed] = useState<Uint8Array | null>(null);
  const [newQr, setNewQr] = useState('');
  const [savedNewKey, setSavedNewKey] = useState(false);
  const [rotateSeed, setRotateSeed] = useState<Uint8Array | null>(null);
  const [confirmRotate, setConfirmRotate] = useState(false);
  // Config must be this device's own vault before editing: on first load
  // useVault briefly reads the demo vault, and a draft seeded from that
  // list would carry demo guardians into a real save.
  const configReady = !!v.config && !v.isDemoVault && !!v.state.owner
    && v.config.owner === v.state.owner;
  const currentGuardians = configReady ? v.config!.guardians : [];
  const shownGuardians = draft ?? currentGuardians;
  const guardiansDirty = draft !== null
    && (draft.length !== currentGuardians.length || draft.some((g, i) => g !== currentGuardians[i]));

  useEffect(() => { lockdownArmStatus().then(setArmState).catch(() => undefined); }, [msg]);
  async function rearm() {
    setBusy('arm'); setErr(''); setMsg('');
    try {
      if (!await armLockdown()) throw new Error('Set up your vault on this device first, then arm the silent lockdown.');
      setArmState('armed');
      setMsg('Silent lockdown armed. The duress PIN will now lock your vault with no fingerprint prompt.');
    } catch (e) { setErr(friendlyError(e)); } finally { setBusy(''); }
  }

  // Home "Manage" lands here: /app/settings#guardians
  useEffect(() => {
    if (location.hash === '#guardians') {
      document.getElementById('guardians')?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [v.config]);

  function copyText(text: string, label: string) {
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(label); setTimeout(() => setCopied(''), 2000);
    }).catch(() => undefined);
  }
  function addGuardian() {
    setErr(''); setMsg('');
    const addr = newGuardian.trim();
    if (!StrKey.isValidEd25519PublicKey(addr) && !StrKey.isValidContract(addr)) {
      return setErr('That does not look like a Stellar address. Guardian addresses start with G or C and are 56 characters.');
    }
    if (addr === v.config?.owner || addr === v.state.owner) {
      return setErr('That is your own wallet address. A guardian must be someone else, so they can stop a transfer you were forced to start.');
    }
    if (shownGuardians.includes(addr)) return setErr('That guardian is already on the list.');
    if (shownGuardians.length >= 3) return setErr('At most 3 guardians. Remove one before adding another.');
    setDraft([...shownGuardians, addr]);
    setNewGuardian('');
  }
  function removeGuardian(addr: string) {
    setErr(''); setMsg('');
    setDraft(shownGuardians.filter((g) => g !== addr));
  }
  async function saveGuardians() {
    if (!seed || !guardiansDirty || !draft) return;
    setBusy('guardians'); setErr(''); setMsg('');
    try {
      // Fresh config: the PQ nonce must be current, and if the on-chain
      // list moved since this page loaded, stop instead of overwriting.
      const cfg = await getConfig(v.vaultId);
      if (cfg.guardians.join(',') !== currentGuardians.join(',')) {
        await v.refresh();
        throw new Error('The guardian list changed on-chain since this page loaded. Review the current list and try again.');
      }
      const { secretKey } = pqKeygen(seed);
      // extra_hash binds the signature to this exact new list
      // (sha256 of comma-joined strkeys, as the contract computes it).
      const extraHash = await sha256(new TextEncoder().encode(draft.join(',')));
      const msgBytes = await buildPqMessage({
        vaultId: v.vaultId, action: ACTION.setGuardians, nonce: cfg.pq_nonce, extraHash,
      });
      const r = await invoke(v.vaultId, 'set_guardians', [
        nativeToScVal(draft.map((g) => new Address(g))),
        vaultArgs.scU64(cfg.pq_nonce),
        vaultArgs.scBytes(pqSign(msgBytes, secretKey)),
      ]);
      // Confirm the chain now shows the new list before claiming success.
      const after = await getConfig(v.vaultId);
      if (after.guardians.join(',') !== draft.join(',')) {
        throw new Error('Transaction submitted but the guardian list has not updated yet. Refresh in a few seconds to check.');
      }
      setDraft(null); setSeed(null);
      setMsg(`Guardians updated. Tx ${r.hash}`);
      await v.refresh();
    } catch (e) { setErr(friendlyError(e)); } finally { setBusy(''); }
  }


  async function saveDailyLimit() {
    if (!limitSeed || !confirmLimit) return;
    setBusy('limit'); setErr(''); setMsg('');
    try {
      const newLimit = xlmToStroops(limitInput.trim());
      if (newLimit <= 0n) throw new Error('Daily limit must be above zero.');
      const cfg = await getConfig(v.vaultId);
      if (newLimit === cfg.daily_limit) throw new Error('That is already your daily limit.');
      const { secretKey } = pqKeygen(limitSeed);
      const msgBytes = await buildPqMessage({
        vaultId: v.vaultId, action: ACTION.setDailyLimit, nonce: cfg.pq_nonce, amount: newLimit,
      });
      const r = await invoke(v.vaultId, 'set_daily_limit', [
        vaultArgs.scI128(newLimit), vaultArgs.scU64(cfg.pq_nonce),
        vaultArgs.scBytes(pqSign(msgBytes, secretKey)),
      ]);
      const after = await getConfig(v.vaultId);
      if (after.daily_limit !== newLimit || after.pq_nonce !== cfg.pq_nonce + 1n) {
        throw new Error('Transaction submitted but the daily limit has not updated yet. Refresh in a few seconds to check.');
      }
      setLimitSeed(null); setLimitInput(''); setConfirmLimit(false);
      setMsg(`Daily limit updated to ${fmtXlm(newLimit)}. Tx ${r.hash}`);
      await v.refresh();
    } catch (e) { setErr(friendlyError(e)); } finally { setBusy(''); }
  }

  function generateReplacementKey() {
    const { seed: replacement } = pqKeygen();
    setNewSeed(replacement); setSavedNewKey(false); setConfirmRotate(false); setErr(''); setMsg('');
    QRCode.toDataURL(exportVaultKey(replacement), { width: 280, margin: 1 }).then(setNewQr).catch(() => setNewQr(''));
  }
  function downloadReplacementKey() {
    if (!newSeed) return;
    const blob = new Blob([JSON.stringify({
      app: 'Vaultline', kind: 'vault-key', version: 1, seed: exportVaultKey(newSeed),
      warning: 'Anyone holding this can move vault funds above the daily limit. Keep it away from your phone.',
    }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'vaultline-vault-key-new.json'; a.click();
    URL.revokeObjectURL(a.href);
  }
  async function rotateVaultKey() {
    if (!newSeed || !rotateSeed || !savedNewKey || !confirmRotate) return;
    setBusy('rotate'); setErr(''); setMsg('');
    try {
      const cfg = await getConfig(v.vaultId);
      const current = pqKeygen(rotateSeed);
      const replacement = pqKeygen(newSeed);
      if (cfg.pq_pubkey && Buffer.from(cfg.pq_pubkey).equals(Buffer.from(replacement.publicKey))) {
        throw new Error('That replacement key is already the vault key. Generate a different one.');
      }
      // extra_hash binds the old key's signature to this exact new public key.
      const extraHash = await sha256(replacement.publicKey);
      const msgBytes = await buildPqMessage({
        vaultId: v.vaultId, action: ACTION.rotatePqKey, nonce: cfg.pq_nonce, extraHash,
      });
      const r = await invoke(v.vaultId, 'rotate_pq_key', [
        vaultArgs.scBytes(replacement.publicKey), vaultArgs.scU64(cfg.pq_nonce),
        vaultArgs.scBytes(pqSign(msgBytes, current.secretKey)),
      ]);
      const after = await getConfig(v.vaultId);
      const keyMatches = !!after.pq_pubkey
        && Buffer.from(after.pq_pubkey).equals(Buffer.from(replacement.publicKey));
      if (!keyMatches || after.pq_nonce !== cfg.pq_nonce + 1n) {
        throw new Error('Transaction submitted but the vault key rotation has not updated yet. Keep both keys until you refresh and confirm.');
      }
      setNewSeed(null); setNewQr(''); setRotateSeed(null);
      setSavedNewKey(false); setConfirmRotate(false);
      setMsg(`Vault key rotated. The old key no longer works. Keep the new key away from this phone. Tx ${r.hash}`);
      await v.refresh();
    } catch (e) { setErr(friendlyError(e)); } finally { setBusy(''); }
  }

  async function savePins() {
    setErr(''); setMsg('');
    if (pin && !/^\d{4,8}$/.test(pin)) return setErr('PIN must be 4–8 digits.');
    if (duress && !/^\d{4,8}$/.test(duress)) return setErr('Duress PIN must be 4–8 digits.');
    if (pin && duress && pin === duress) return setErr('Duress PIN must be different from your PIN.');
    touchUnlock(); // before the slow decoy setup: don't lock this tab out
    const patch: Record<string, unknown> = {};
    if (pin) patch.pin = await hashPin(pin);
    if (duress) patch.duressPin = await hashPin(duress);
    // Decoy account: small testnet G-account shown after duress PIN.
    if (duress && !loadState().decoy) {
      const kp = Keypair.random();
      patch.decoy = { address: kp.publicKey(), secret: kp.secret() };
      saveState(patch); // decoy key must be stored before it can sign the trim transfer
      await fetch('/api/friendbot', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address: kp.publicKey() }) }).catch(() => undefined);
      // Friendbot gives far more than a decoy should show: sweep the excess
      // to the sponsor, leaving a small believable balance (~62 XLM).
      try {
        const bal = await getTokenBalance(kp.publicKey());
        const keep = xlmToStroops(62);
        if (bal > keep + xlmToStroops(10)) {
          await invoke(NATIVE_SAC, 'transfer', [vaultArgs.scAddr(kp.publicKey()), vaultArgs.scAddr(await sponsorAddress()), vaultArgs.scI128(bal - keep)]);
        }
      } catch { /* decoy still works with a larger balance */ }
    }
    saveState(patch);
    // Arm the silent lockdown now, while the owner is present: pre-sign the
    // lockdown authorization so the duress PIN submits it with no passkey
    // prompt. If arming fails, say so plainly instead of claiming silence.
    let armNote = '';
    if ((duress || loadState().duressPin) && loadState().vaultId && loadState().owner) {
      try { armNote = await armLockdown() ? ' Silent lockdown armed: the duress PIN locks your vault with no fingerprint prompt.' : ''; }
      catch { armNote = ' Silent lockdown could not be armed just now; use the Arm button below before relying on the duress PIN.'; }
    }
    setMsg('PINs saved on this device (slow salted hashes only). Vaultline will now ask for your PIN when it opens.' + armNote);
    setPin(''); setDuress('');
  }
  async function endLockdown() {
    if (!seed) return;
    setBusy('end'); setErr('');
    try {
      const cfg = await getConfig(v.vaultId);
      const { secretKey } = pqKeygen(seed);
      const msgBytes = await buildPqMessage({ vaultId: v.vaultId, action: ACTION.endLockdown, nonce: cfg.pq_nonce });
      const r = await invoke(v.vaultId, 'end_lockdown', [vaultArgs.scU64(cfg.pq_nonce), vaultArgs.scBytes(pqSign(msgBytes, secretKey))]);
      setSeed(null);
      setMsg(`Lockdown lifted. Tx ${r.hash}`); await v.refresh();
    } catch (e) { setErr(friendlyError(e)); } finally { setBusy(''); }
  }
  const locked = v.config ? Number(v.config.lockdown_until) * 1000 > Date.now() : false;

  return (
    <main className="phone">
      <TopBar title="Keys & settings" />
      <span className="chip chip-mint">Testnet demo · holds last 2 minutes</span>
      <section className="card" style={{ marginTop: 18 }}>
        <strong>Everyday key</strong>
        <p className="muted small" style={{ marginTop: 8, lineHeight: 1.6, wordBreak: 'break-all' }}>
          {v.state.owner ? `${v.state.mode === 'passkey' ? 'Passkey smart account' : 'Demo G-account (testnet, this device)'} · ${v.state.owner}` : 'Not set up on this device.'}
        </p>
        <strong style={{ display: 'block', marginTop: 18 }}>Vault</strong>
        <p className="muted small" style={{ marginTop: 8, wordBreak: 'break-all' }}>
          <a className="mint" href={explorerContract(v.vaultId)} target="_blank" rel="noreferrer">{v.vaultId}</a>
          {v.isDemoVault ? ' (demo vault, not yours)' : ''}
        </p>
        {!v.isDemoVault && (<>
          <button className="btn" style={{ marginTop: 12 }} onClick={() => copyText(v.vaultId, 'vaultId')}>
            {copied === 'vaultId' ? 'Vault ID copied' : 'Copy vault ID'}</button>
          <p className="muted small" style={{ marginTop: 10, lineHeight: 1.55 }}>
            Save this with your vault key. You need both to rescue your money from another device
            if this phone is lost. <Link className="mint" href="/app/rescue">Open rescue</Link></p>
        </>)}
        <p className="muted small" style={{ marginTop: 10 }}>
          Guardians: {!v.isDemoVault && !configReady ? 'reading…'
            : (v.isDemoVault ? v.config?.guardians ?? [] : currentGuardians).length
              ? (v.isDemoVault ? v.config!.guardians : currentGuardians).map(shortAddr).join(', ')
              : 'none listed'}
          {' · '}<a className="mint" href="#guardians">Manage below</a>
        </p>
      </section>

      <section className="card" id="guardians" style={{ marginTop: 16, scrollMarginTop: 16 }}>
        <strong>Guardians</strong>
        <p className="muted small" style={{ marginTop: 8, lineHeight: 1.55 }}>
          Guardians watch big transfers that are on hold and can cancel them. They can never
          move or spend your money. Up to 3 people you trust.</p>
        {v.isDemoVault ? (
          <p className="muted small" style={{ marginTop: 10, lineHeight: 1.55 }}>
            This is the shared demo vault, read-only. Create your own wallet to add guardians.</p>
        ) : !configReady ? (
          <p className="muted small" style={{ marginTop: 10 }}>Reading your vault from chain…</p>
        ) : (<>
          {shownGuardians.length === 0 && (
            <p className="muted small" style={{ marginTop: 12 }}>No guardians yet. A held transfer can still be cancelled by you, but nobody else is watching.</p>
          )}
          {shownGuardians.map((g) => (
            <div key={g} style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12, background: 'var(--ink-2)', border: '1px solid var(--line)', borderRadius: 14, padding: '10px 12px' }}>
              <span className="avatar" style={{ flex: 'none' }}>{g.slice(0, 2)}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <strong style={{ fontSize: 15 }}>{shortAddr(g)}</strong>
                {draft !== null && !currentGuardians.includes(g) && <span className="amber small"> · new, not saved yet</span>}
                <br /><span className="muted small" style={{ wordBreak: 'break-all' }}>{g}</span>
              </span>
              <button className="chip chip-mint" style={{ border: 'none', cursor: 'pointer', flex: 'none', minHeight: 44 }}
                onClick={() => copyText(g, g)}>{copied === g ? 'Copied' : 'Copy'}</button>
              <button className="chip" style={{ border: 'none', cursor: 'pointer', flex: 'none', minHeight: 44, background: 'var(--amber-bg)', color: 'var(--amber)' }}
                onClick={() => removeGuardian(g)}>Remove</button>
            </div>
          ))}
          {draft !== null && currentGuardians.some((g) => !draft.includes(g)) && (
            <p className="amber small" style={{ marginTop: 10 }}>
              Removed, not saved yet: {currentGuardians.filter((g) => !draft.includes(g)).map(shortAddr).join(', ')}</p>
          )}

          <label className="lbl" htmlFor="new-guardian">Add a guardian address</label>
          <div style={{ display: 'flex', gap: 10 }}>
            <input id="new-guardian" className="input" value={newGuardian}
              onChange={(e) => setNewGuardian(e.target.value)}
              placeholder="G… or C…" autoComplete="off" autoCapitalize="none" spellCheck={false} />
            <button className="btn btn-mint" style={{ width: 'auto', flex: 'none' }}
              onClick={addGuardian} disabled={!newGuardian.trim()}>Add</button>
          </div>
          <div style={{ marginTop: 16, background: 'var(--ink-2)', border: '1px solid var(--line)', borderRadius: 14, padding: '12px 14px' }}>
            <strong style={{ fontSize: 15 }}>How to add a guardian</strong>
            <p className="muted small" style={{ marginTop: 8, lineHeight: 1.55 }}>
              The guardian watch link lets someone open your vault&apos;s guardian view and see
              pending holds. It does <strong style={{ color: 'var(--text)' }}>not</strong> make
              them a guardian: they can only cancel once you add their address here and save
              with your vault key. Anyone with the link can view holds, that is public chain
              data, but only listed guardians can cancel.</p>
            <ol className="muted small" style={{ margin: '8px 0 0 18px', lineHeight: 1.65 }}>
              <li>Send them the guardian watch link below.</li>
              <li>They tap Connect with passkey (or the demo guardian account) and copy their guardian address.</li>
              <li>They send that address to you. Paste it above, tap Add, then save with your vault key.</li>
            </ol>
            <button className="btn" style={{ marginTop: 12 }}
              onClick={() => copyText(`${location.origin}/app/guardian?vault=${v.vaultId}`, 'watch')}>
              {copied === 'watch' ? 'Watch link copied' : 'Copy guardian watch link'}</button>
          </div>

          {guardiansDirty && (
            <div style={{ marginTop: 18, borderTop: '1px solid var(--line)', paddingTop: 16 }}>
              <strong>Save with your vault key</strong>
              <p className="muted small" style={{ margin: '8px 0 14px', lineHeight: 1.55 }}>
                Changing guardians needs the vault key, never just this phone. That way a thief
                with your unlocked phone cannot replace your guardians with themselves.
                The key is used on this device only and is never stored or sent anywhere.</p>
              {!seed ? <VaultKeyImport onSeed={setSeed} idPrefix="guardian-key" /> : (
                <p className="muted small" style={{ marginBottom: 12 }}>Vault key loaded for this change only.</p>
              )}
              <button className="btn btn-mint" style={{ marginTop: 14 }} disabled={!seed || !!busy} onClick={saveGuardians}>
                {busy === 'guardians' ? 'Saving guardians…' : 'Save guardians with vault key'}</button>
              <button className="btn btn-ghost" style={{ marginTop: 8 }} disabled={!!busy}
                onClick={() => { setDraft(null); setSeed(null); setErr(''); }}>Cancel changes</button>
            </div>
          )}
        </>)}
      </section>


      <section className="card" id="vault-key-settings" style={{ marginTop: 16, scrollMarginTop: 16 }}>
        <strong>Daily limit & vault key</strong>
        <p className="muted small" style={{ marginTop: 8, lineHeight: 1.55 }}>
          These changes need the vault key you keep away from this phone. A thief with your
          unlocked phone cannot raise the limit or replace the vault key. Keys are used on
          this device only, never stored or sent anywhere, and are cleared after each change.</p>
        {v.isDemoVault ? (
          <p className="muted small" style={{ marginTop: 10, lineHeight: 1.55 }}>
            This is the shared demo vault, read-only. Create your own wallet to change its limit or rotate its vault key.</p>
        ) : !configReady ? (
          <p className="muted small" style={{ marginTop: 10 }}>Reading your vault from chain…</p>
        ) : (<>
          <div style={{ marginTop: 18, borderTop: '1px solid var(--line)', paddingTop: 16 }}>
            <strong style={{ fontSize: 15 }}>Change daily spending limit</strong>
            <p className="muted small" style={{ marginTop: 8, lineHeight: 1.55 }}>
              Current limit: <strong style={{ color: 'var(--text)' }}>{fmtXlm(v.config!.daily_limit)} · {fmtUsdFromStroops(v.config!.daily_limit)}</strong> at the $0.10 demo rate.
              Raising it lets this phone spend more each day before a hold or vault key is needed.</p>
            <label className="lbl" htmlFor="daily-limit">New daily limit (XLM)</label>
            <input id="daily-limit" className="input" inputMode="decimal" value={limitInput}
              onChange={(e) => { setLimitInput(e.target.value); setConfirmLimit(false); }}
              placeholder="For example 500" autoComplete="off" />
            {limitInput.trim() && (() => {
              try {
                const parsed = xlmToStroops(limitInput.trim());
                return <p className="muted small" style={{ marginTop: 10 }}>New limit will be {fmtXlm(parsed)} · {fmtUsdFromStroops(parsed)} at the demo rate.</p>;
              } catch {
                return <p className="amber small" style={{ marginTop: 10 }}>Enter a positive XLM amount with at most 7 decimal places.</p>;
              }
            })()}
            <div style={{ marginTop: 14 }}>
              {!limitSeed ? <VaultKeyImport onSeed={setLimitSeed} idPrefix="limit-key" /> : (
                <p className="muted small">Vault key loaded for this limit change only.</p>
              )}
            </div>
            <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginTop: 16, minHeight: 44, lineHeight: 1.45 }}>
              <input type="checkbox" checked={confirmLimit} onChange={(e) => setConfirmLimit(e.target.checked)}
                style={{ width: 22, height: 22, flex: 'none' }} />
              <span>I understand this changes how much this phone can spend each day without a hold or the vault key.</span>
            </label>
            <button className="btn btn-mint" style={{ marginTop: 12 }}
              disabled={!limitSeed || !confirmLimit || !limitInput.trim() || !!busy} onClick={saveDailyLimit}>
              {busy === 'limit' ? 'Updating daily limit…' : 'Save daily limit with vault key'}</button>
            {(limitSeed || limitInput) && (
              <button className="btn btn-ghost" style={{ marginTop: 8 }} disabled={!!busy}
                onClick={() => { setLimitSeed(null); setLimitInput(''); setConfirmLimit(false); }}>Cancel limit change</button>
            )}
          </div>

          <div style={{ marginTop: 22, borderTop: '1px solid var(--line)', paddingTop: 16 }}>
            <strong style={{ fontSize: 15 }}>Rotate vault key</strong>
            <p className="muted small" style={{ marginTop: 8, lineHeight: 1.55 }}>
              Use this if your paper QR or key file may have been seen or copied. Generate and
              save the new key first, then sign the rotation with the current key. The moment
              rotation lands, the old key stops working. There is no undo.</p>
            {!newSeed ? (
              <button className="btn" style={{ marginTop: 14 }} disabled={!!busy} onClick={generateReplacementKey}>
                Generate new vault key</button>
            ) : (<>
              <div style={{ display: 'flex', gap: 16, alignItems: 'center', marginTop: 16 }}>
                <div className="qrbox" style={{ padding: 10 }}>{newQr && <img src={newQr} alt="New vault key QR code" width={132} height={132} />}</div>
                <p className="muted" style={{ lineHeight: 1.55 }}>Save this new key <strong style={{ color: 'var(--text)' }}>away from this phone</strong> before rotating. Do not screenshot it into the same photo library as your old key.</p>
              </div>
              <button className="btn btn-mint" style={{ marginTop: 16 }} onClick={downloadReplacementKey}>Save new vault key</button>
              <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginTop: 16, minHeight: 44, lineHeight: 1.45 }}>
                <input type="checkbox" checked={savedNewKey} onChange={(e) => setSavedNewKey(e.target.checked)}
                  style={{ width: 22, height: 22, flex: 'none' }} />
                <span>I have saved the new vault key away from this phone.</span>
              </label>
              <strong style={{ display: 'block', marginTop: 14, fontSize: 15 }}>Current vault key</strong>
              <p className="muted small" style={{ margin: '8px 0 12px', lineHeight: 1.55 }}>
                Scan, upload, or paste the current key. It signs this one rotation and is then cleared.</p>
              {!rotateSeed ? <VaultKeyImport onSeed={setRotateSeed} idPrefix="rotate-current-key" /> : (
                <p className="muted small">Current vault key loaded for this rotation only.</p>
              )}
              <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginTop: 16, minHeight: 44, lineHeight: 1.45 }}>
                <input type="checkbox" checked={confirmRotate} onChange={(e) => setConfirmRotate(e.target.checked)}
                  style={{ width: 22, height: 22, flex: 'none' }} />
                <span>I understand the old vault key will stop working immediately and this cannot be undone.</span>
              </label>
              <button className="btn btn-mint" style={{ marginTop: 12 }}
                disabled={!savedNewKey || !rotateSeed || !confirmRotate || !!busy} onClick={rotateVaultKey}>
                {busy === 'rotate' ? 'Rotating vault key…' : 'Rotate vault key now'}</button>
              <button className="btn btn-ghost" style={{ marginTop: 8 }} disabled={!!busy}
                onClick={() => { setNewSeed(null); setNewQr(''); setRotateSeed(null); setSavedNewKey(false); setConfirmRotate(false); }}>
                Cancel rotation</button>
            </>)}
          </div>
        </>)}
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <strong>App PIN & duress PIN</strong>
        <p className="muted small" style={{ marginTop: 8, lineHeight: 1.55 }}>
          Your normal PIN opens Vaultline. Your duress PIN opens a small decoy wallet and silently
          locks the real vault on-chain for 72 hours. Guardians see the lockdown event.</p>
        <label className="lbl" htmlFor="pin">App PIN {v.state.pin ? '(set)' : ''}</label>
        <input id="pin" className="input" inputMode="numeric" type="password" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="4–8 digits" />
        <label className="lbl" htmlFor="duress">Duress PIN {v.state.duressPin ? '(set)' : ''}</label>
        <input id="duress" className="input" inputMode="numeric" type="password" value={duress} onChange={(e) => setDuress(e.target.value)} placeholder="Different from app PIN" />
        <button className="btn btn-mint" style={{ marginTop: 18 }} onClick={savePins}>Save PINs</button>
        {v.state.duressPin && v.state.vaultId && armState && armState !== 'armed' && (
          <div className="err" style={{ marginTop: 14 }}>
            {armState === 'expiring'
              ? 'Your silent lockdown authorization expires within a week. Re-arm it so the duress PIN keeps working with no fingerprint prompt.'
              : 'Silent lockdown is not armed on this device. Arm it now, while you are here, so the duress PIN locks your vault with no fingerprint prompt in front of anyone.'}
            <button className="btn btn-mint" style={{ marginTop: 12 }} disabled={!!busy} onClick={rearm}>
              {busy === 'arm' ? 'Arming…' : 'Arm silent lockdown'}</button>
          </div>
        )}
        {v.state.duressPin && armState === 'armed' && (
          <p className="muted small" style={{ marginTop: 12 }}>Silent lockdown armed on this device. It renews here in Settings before it expires.</p>
        )}
        {v.state.pin && <p className="muted small" style={{ marginTop: 12 }}>Vaultline will now ask for your PIN when it opens.</p>}
        <Link className="btn" style={{ marginTop: 12 }} href="/app/lock">Open lock screen</Link>
        <p className="footnote">Honest limit: a determined attacker who knows Vaultline could suspect a decoy.
          The duress PIN is a mitigation, not a guarantee. The lockdown authorization is pre-signed here
          in Settings, so no fingerprint prompt appears when the duress PIN is used; it expires after
          about a month and Settings asks you to re-arm it.</p>
      </section>

      {locked && (
        <section className="card" style={{ marginTop: 16, borderColor: 'var(--amber)' }}>
          <strong className="amber">Vault is locked down</strong>
          <p className="muted small" style={{ margin: '8px 0 14px' }}>Only the vault key can lift the lockdown early.</p>
          {!seed ? <VaultKeyImport onSeed={setSeed} idPrefix="lockdown-key" /> :
            <button className="btn btn-mint" disabled={!!busy} onClick={endLockdown}>End lockdown with vault key</button>}
        </section>
      )}
      {err && <div className="err">{err}</div>}
      {msg && <div className="ok">{msg.includes(' Tx ') ? <>{msg.split(' Tx ')[0]}. <a href={explorerTx(msg.split(' Tx ')[1])} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>View transaction</a></> : msg}</div>}
      <button className="btn btn-ghost" style={{ marginTop: 22 }} onClick={() => {
        if (confirm('Forget this device’s Vaultline state? Your vault and vault key are not deleted on-chain.')) {
          localStorage.removeItem('vaultline:v1'); location.href = '/app/onboard';
        }
      }}>Forget this device</button>
      <BottomNav />
    </main>
  );
}
