'use client';
import { useState } from 'react';
import Link from 'next/link';
import { Keypair } from '@stellar/stellar-sdk';
import { BottomNav, TopBar } from '@/components/Shell';
import { useVault } from '@/components/useVault';
import { VaultKeyImport } from '@/components/VaultKeyImport';
import { explorerContract, explorerTx, NATIVE_SAC } from '@/lib/config';
import { xlmToStroops } from '@/lib/format';
import { shortAddr } from '@/lib/format';
import { ACTION, buildPqMessage, pqKeygen, pqSign } from '@/lib/pq';
import { hashPin, loadState, saveState } from '@/lib/store';
import { friendlyError, getConfig, getTokenBalance, invoke, sponsorAddress, vaultArgs } from '@/lib/vault';

export default function Settings() {
  const v = useVault();
  const [pin, setPin] = useState('');
  const [duress, setDuress] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [seed, setSeed] = useState<Uint8Array | null>(null);
  const [busy, setBusy] = useState('');

  async function savePins() {
    setErr(''); setMsg('');
    if (pin && !/^\d{4,8}$/.test(pin)) return setErr('PIN must be 4–8 digits.');
    if (duress && !/^\d{4,8}$/.test(duress)) return setErr('Duress PIN must be 4–8 digits.');
    if (pin && duress && pin === duress) return setErr('Duress PIN must be different from your PIN.');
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
    setMsg('PINs saved on this device (salted hashes only). Try them at the lock screen.');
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
        <p className="muted small" style={{ marginTop: 10 }}>
          Guardians: {v.config?.guardians.length ? v.config.guardians.map(shortAddr).join(', ') : 'none listed'}
        </p>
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
        <Link className="btn" style={{ marginTop: 12 }} href="/app/lock">Open lock screen</Link>
        <p className="footnote">Honest limit: a determined attacker who knows Vaultline could suspect a decoy.
          The duress PIN is a mitigation, not a guarantee. In passkey mode the lockdown transaction still
          needs your passkey approval; in demo mode it signs on-device.</p>
      </section>

      {locked && (
        <section className="card" style={{ marginTop: 16, borderColor: 'var(--amber)' }}>
          <strong className="amber">Vault is locked down</strong>
          <p className="muted small" style={{ margin: '8px 0 14px' }}>Only the vault key can lift the lockdown early.</p>
          {!seed ? <VaultKeyImport onSeed={setSeed} /> :
            <button className="btn btn-mint" disabled={!!busy} onClick={endLockdown}>End lockdown with vault key</button>}
        </section>
      )}
      {err && <div className="err">{err}</div>}
      {msg && <div className="ok">{msg.startsWith('Lockdown') ? <>Lockdown lifted. <a href={explorerTx(msg.split('Tx ')[1])} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>View transaction</a></> : msg}</div>}
      <button className="btn btn-ghost" style={{ marginTop: 22 }} onClick={() => {
        if (confirm('Forget this device’s Vaultline state? Your vault and vault key are not deleted on-chain.')) {
          localStorage.removeItem('vaultline:v1'); location.href = '/app/onboard';
        }
      }}>Forget this device</button>
      <BottomNav />
    </main>
  );
}
