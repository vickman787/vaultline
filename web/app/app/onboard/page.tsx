'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { Keypair, nativeToScVal, Address } from '@stellar/stellar-sdk';
import { Dial } from '@/components/Dial';
import { LogoLink } from '@/components/Shell';
import { DAILY_LIMIT_XLM, HOLD_SECS_DEMO, NATIVE_SAC, NETWORK_PASSPHRASE } from '@/lib/config';
import { xlmToStroops } from '@/lib/format';
import { exportVaultKey, pqKeygen, sha256 } from '@/lib/pq';
import { connectPasskeyWallet, getKit, passkeySupported, recordWalletBirth, storedPasskeyWallet } from '@/lib/passkey';
import { loadState, saveState } from '@/lib/store';
import { deployVault, friendlyError, invoke, submitFunc, vaultArgs } from '@/lib/vault';

export default function Onboard() {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [name, setName] = useState(loadState().name);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [owner, setOwner] = useState(loadState().owner || '');
  const [mode, setMode] = useState(loadState().mode || '');
  const [seed, setSeed] = useState<Uint8Array | null>(null);
  const [qr, setQr] = useState('');
  const [saved, setSaved] = useState(false);
  const [guardians, setGuardians] = useState('');
  const [done, setDone] = useState('');
  const [copiedId, setCopiedId] = useState(false);
  const [resume, setResume] = useState<{ credentialId: string; contractId: string } | null>(null);

  useEffect(() => {
    if (seed) QRCode.toDataURL(exportVaultKey(seed), { width: 280, margin: 1 }).then(setQr);
  }, [seed]);
  // A passkey wallet may already exist on this device from an earlier
  // attempt that failed after deploy (e.g. indexer provenance lag). Offer
  // to continue with it instead of creating a duplicate passkey.
  useEffect(() => {
    if (!loadState().vaultId) storedPasskeyWallet().then(setResume).catch(() => undefined);
  }, []);

  async function createPasskey() {
    setBusy('passkey'); setErr('');
    try {
      if (!passkeySupported()) throw new Error('Passkeys need a secure context (https or localhost) and a device authenticator. Use the demo account below on this device, or open this page on your phone.');
      const kit = getKit();
      const created = await kit.createWallet('Vaultline', name.trim(), { autoSubmit: false });
      if (!created.relayerPayload) throw new Error('Expected relayer payload from createWallet.');
      const deployed = await submitFunc(created.relayerPayload.func, created.relayerPayload.auth);
      // Save identity BEFORE connecting so any connect failure is
      // recoverable, and record wallet-birth facts: we submitted the
      // deploy ourselves, so the kit does not know the creation
      // hash/ledger and would otherwise depend on indexer provenance.
      saveState({ name: name.trim(), mode: 'passkey', owner: created.contractId, credentialId: created.credentialId, demoSecret: undefined });
      await recordWalletBirth(created.credentialId, deployed.hash, deployed.ledger);
      await connectPasskeyWallet(created.credentialId, created.contractId);
      setOwner(created.contractId); setMode('passkey'); setStep(2);
    } catch (e) { setErr(friendlyError(e)); } finally { setBusy(''); }
  }
  async function resumePasskey() {
    if (!resume) return;
    setBusy('passkey'); setErr('');
    try {
      saveState({ name: name.trim() || loadState().name, mode: 'passkey', owner: resume.contractId, credentialId: resume.credentialId, demoSecret: undefined });
      await connectPasskeyWallet(resume.credentialId, resume.contractId);
      setOwner(resume.contractId); setMode('passkey'); setStep(2);
    } catch (e) { setErr(friendlyError(e)); } finally { setBusy(''); }
  }
  function createDemo() {
    const kp = Keypair.random();
    saveState({ name: name.trim(), mode: 'demo-g', owner: kp.publicKey(), demoSecret: kp.secret(), credentialId: undefined });
    setOwner(kp.publicKey()); setMode('demo-g'); setStep(2);
  }
  function genVaultKey() {
    const { seed: s } = pqKeygen();
    setSeed(s); setSaved(false);
  }
  function downloadKey() {
    if (!seed) return;
    const blob = new Blob([JSON.stringify({
      app: 'Vaultline', kind: 'vault-key', version: 1, seed: exportVaultKey(seed),
      warning: 'Anyone holding this can move vault funds above the daily limit. Keep it away from your phone.',
    }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'vaultline-vault-key.json'; a.click();
    URL.revokeObjectURL(a.href);
  }
  async function finish() {
    if (!seed || !owner) return;
    setBusy('deploy'); setErr('');
    try {
      const { publicKey } = pqKeygen(seed);
      const vaultId = await deployVault();
      const guardianList = guardians.split(/[\s,]+/).map((g) => g.trim()).filter(Boolean);
      for (const g of guardianList) new Address(g); // validate
      // Owner account must exist before init's require_auth (a fresh
      // demo G-account has no ledger entry until friendbot funds it).
      await fetch('/api/friendbot', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address: owner }) }).catch(() => undefined);
      const networkId = await sha256(new TextEncoder().encode(NETWORK_PASSPHRASE));
      await invoke(vaultId, 'init', [
        vaultArgs.scAddr(owner), vaultArgs.scAddr(NATIVE_SAC),
        vaultArgs.scI128(xlmToStroops(DAILY_LIMIT_XLM)), vaultArgs.scU64(HOLD_SECS_DEMO),
        vaultArgs.scBytes(publicKey),
        nativeToScVal(guardianList.map((g) => new Address(g))),
        vaultArgs.scBytes(networkId),
      ]);
      saveState({ vaultId, name: name.trim() });
      setDone(vaultId);
    } catch (e) { setErr(friendlyError(e)); } finally { setBusy(''); }
  }

  return (
    <main className="phone">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <LogoLink size={20} /><span className="muted small">Step {step} of 3</span>
      </div>
      <div className="eyebrow mint" style={{ marginTop: 34 }}>CREATE YOUR WALLET</div>
      <h1 style={{ fontSize: 42, lineHeight: 1.1, margin: '12px 0 16px' }}>Create your wallet.<br />Two keys, one vault.</h1>
      <p className="muted" style={{ lineHeight: 1.55, marginBottom: 28 }}>
        Step 1 creates your passkey wallet with Face ID or fingerprint, no seed phrase.
        Step 2 gives you a vault key to keep away from this phone. Step 3 is optional guardians.
        A thief with your unlocked phone can only spend your daily limit.</p>
      {err && <div className="err">{err}</div>}

      <section className="card" style={{ marginBottom: 14, borderColor: step === 1 ? 'var(--mint)' : undefined }}>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
          <span className="avatar" style={{ background: owner ? 'var(--mint-bg)' : 'var(--surface)', borderRadius: 14 }}>{owner ? '✓' : '1'}</span>
          <div style={{ flex: 1 }}><strong>Everyday key · passkey wallet</strong><br />
            <span className="muted small">{owner ? `${mode === 'passkey' ? 'Passkey smart account' : 'Demo account'} · ${owner.slice(0, 8)}…` : 'Face ID on this phone · daily spending'}</span></div>
          {owner && <span className="mint" style={{ fontWeight: 600 }}>Done</span>}
        </div>
        {step === 1 && (
          <div style={{ marginTop: 18 }}>
            <label className="lbl" htmlFor="name">Your name</label>
            <input id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" placeholder="Your name" required />
            {resume && !owner && (
              <div className="ok" style={{ marginTop: 16 }}>
                A passkey wallet already exists on this device ({resume.contractId.slice(0, 8)}…). Continue with it, no new passkey needed.
                <button className="btn btn-mint" style={{ marginTop: 12 }} onClick={resumePasskey} disabled={!!busy}>
                  {busy === 'passkey' ? 'Connecting your wallet…' : 'Continue with my passkey wallet'}</button>
              </div>
            )}
            <button className="btn btn-mint" style={{ marginTop: 16 }} onClick={createPasskey} disabled={!!busy || !name.trim()}>
              {busy === 'passkey' ? 'Creating passkey wallet…' : 'Create passkey wallet with Face ID / fingerprint'}</button>
            <button className="btn btn-ghost" style={{ marginTop: 8 }} onClick={createDemo} disabled={!!busy || !name.trim()}>
              No passkey here? Use a labelled demo account</button>
            <p className="footnote">Demo account = a testnet G-account key stored only on this device, for desktop judges.
              It is not Face ID and must never hold real funds. The passkey path is the real product path.</p>
          </div>
        )}
      </section>

      <section className="card" style={{ marginBottom: 14, borderColor: step === 2 ? 'var(--mint)' : undefined, opacity: step < 2 ? .55 : 1 }}>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
          <span className="avatar" style={{ background: seed ? 'var(--mint)' : 'var(--surface)', color: seed ? '#06231E' : undefined, borderRadius: 14 }}>2</span>
          <div><strong>Vault key</strong><br /><span className="muted small">Quantum-safe · for big withdrawals</span></div>
        </div>
        {step === 2 && !seed && <button className="btn btn-mint" style={{ marginTop: 18 }} onClick={genVaultKey}>Generate vault key</button>}
        {step === 2 && seed && (
          <div style={{ marginTop: 18 }}>
            <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
              <div className="qrbox" style={{ padding: 10 }}>{qr && <img src={qr} alt="Vault key QR code" width={132} height={132} />}</div>
              <p className="muted" style={{ lineHeight: 1.55 }}>Print it or save it somewhere <strong style={{ color: 'var(--text)' }}>away from this phone</strong>: at home, or with someone you trust.</p>
            </div>
            <button className="btn btn-mint" style={{ marginTop: 18 }} onClick={downloadKey}>Save vault key</button>
            <label style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 16, minHeight: 44 }}>
              <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} style={{ width: 22, height: 22 }} />
              I&apos;ve saved it away from this phone
            </label>
            <button className="btn" disabled={!saved} onClick={() => setStep(3)}>Continue</button>
          </div>
        )}
      </section>

      <section className="card" style={{ opacity: step < 3 ? .55 : 1, borderColor: step === 3 ? 'var(--mint)' : undefined }}>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
          <span className="avatar" style={{ borderRadius: 14 }}>3</span>
          <div><strong>Guardians</strong><br /><span className="muted small">People who can stop a held transfer</span></div>
        </div>
        {step === 3 && !done && (
          <div style={{ marginTop: 16 }}>
            <label className="lbl" htmlFor="guardians">Guardian addresses (optional, up to 3, one per line)</label>
            <textarea id="guardians" className="input" rows={3} value={guardians} onChange={(e) => setGuardians(e.target.value)}
              placeholder={'G… or C…\nAsk each guardian to open /app/guardian and send you their address'} />
            <p className="footnote">Skip for now if you like. Guardians can only be changed later with the vault key.
              Daily limit {DAILY_LIMIT_XLM} XLM ($100 at the $0.10 demo rate) · demo holds last 2 minutes (24 hours in production).</p>
            <button className="btn btn-mint" style={{ marginTop: 16 }} onClick={finish} disabled={!!busy}>
              {busy === 'deploy' ? 'Deploying your vault…' : 'Deploy my vault'}</button>
          </div>
        )}
        {done && (
          <div style={{ marginTop: 16 }}>
            <div className="ok">Your vault is live on testnet.</div>
            <label className="lbl" htmlFor="vault-id">Your vault ID</label>
            <div style={{ display: 'flex', gap: 10 }}>
              <input id="vault-id" className="input" value={done} readOnly
                onFocus={(e) => e.target.select()} style={{ fontSize: 13 }} />
              <button className="btn btn-mint" style={{ width: 'auto', flex: 'none' }} onClick={() => {
                navigator.clipboard?.writeText(done).then(() => { setCopiedId(true); setTimeout(() => setCopiedId(false), 2000); }).catch(() => undefined);
              }}>{copiedId ? 'Copied' : 'Copy'}</button>
            </div>
            <p className="muted small" style={{ margin: '12px 0 16px', lineHeight: 1.55 }}>
              Save this with your vault key. You need both to rescue your money from another device
              if this phone is lost.</p>
            <button className="btn btn-mint" onClick={() => router.push('/app')}>Open Vaultline</button>
            <p className="footnote">Next: tap Add money on Home to fund it from friendbot, then try a send over the limit.</p>
          </div>
        )}
      </section>
      <div style={{ display: 'flex', justifyContent: 'center', marginTop: 30 }}><Dial size={54} fractionLeft={step / 3} /></div>
    </main>
  );
}
