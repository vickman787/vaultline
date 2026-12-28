'use client';
import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Dial } from '@/components/Dial';
import { AppHeader } from '@/components/Shell';
import { enterDuress, touchUnlock } from '@/lib/session';
import { clearPinFailures, loadState, pinLockoutRemainingMs, recordPinFailure, saveState, verifyPin } from '@/lib/store';
import { fireLockdown, friendlyError } from '@/lib/vault';

function LockInner() {
  const router = useRouter();
  const next = useSearchParams().get('next') || '/app';
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [lockedSecs, setLockedSecs] = useState(0);
  useEffect(() => {
    const tick = () => setLockedSecs(Math.ceil(pinLockoutRemainingMs(loadState()) / 1000));
    tick();
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, []);
  async function unlock() {
    const s = loadState();
    if (pinLockoutRemainingMs(s) > 0) return;
    setBusy(true); setErr('');
    try {
      const duress = await verifyPin(pin, s.duressPin);
      if (duress.matches) {
        clearPinFailures();
        if (duress.upgraded) saveState({ duressPin: duress.upgraded });
        enterDuress();
        // Silently lock the real vault down, but never make the decoy wait
        // for it. fireLockdown submits the authorization pre-signed in
        // Settings, so there is no passkey prompt on this screen and
        // nothing for a robber to dismiss; live signing is only a fallback
        // for devices that never armed it.
        if (s.vaultId && s.owner) {
          void fireLockdown().catch((e) => console.error('lockdown failed', e));
        }
        router.replace('/app/decoy');
        return;
      }
      const real = await verifyPin(pin, s.pin);
      if (real.matches) {
        clearPinFailures();
        if (real.upgraded) saveState({ pin: real.upgraded });
        touchUnlock();
        router.replace(next.startsWith('/app') && !next.startsWith('/app/lock') ? next : '/app');
        return;
      }
      const failure = recordPinFailure(s);
      if (failure.delayMs) setLockedSecs(Math.ceil(failure.delayMs / 1000));
      setErr(s.pin
        ? failure.delayMs ? `Wrong PIN. Try again in ${Math.ceil(failure.delayMs / 1000)} seconds.` : 'Wrong PIN.'
        : 'No PIN set yet. Set one in Keys & settings.');
    } catch (e) { setErr(friendlyError(e)); } finally { setBusy(false); }
  }
  return (
    <main className="phone" style={{ alignItems: 'center', textAlign: 'center' }}>
      <div style={{ alignSelf: 'stretch', textAlign: 'left' }}><AppHeader /></div>
      <div style={{ marginTop: 36 }}><Dial size={92} fractionLeft={0.75} /></div>
      <h1 style={{ fontSize: 30, margin: '26px 0 8px' }}>Vaultline</h1>
      <p className="muted">Enter your PIN</p>
      <input className="input grotesk" style={{ maxWidth: 260, textAlign: 'center', fontSize: 30, letterSpacing: 8, marginTop: 30 }}
        inputMode="numeric" type="password" value={pin} maxLength={8}
        onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
        onKeyDown={(e) => e.key === 'Enter' && unlock()} aria-label="PIN" />
      {err && <div className="err" style={{ width: '100%' }}>{err}</div>}
      <button className="btn btn-mint" style={{ maxWidth: 260, marginTop: 22 }} disabled={busy || lockedSecs > 0 || pin.length < 4} onClick={unlock}>
        {busy ? 'Unlocking…' : lockedSecs > 0 ? `Wait ${lockedSecs}s` : 'Unlock'}</button>
      <p className="muted small" style={{ marginTop: 26 }}>
        Lost your phone? <Link href="/app/rescue" style={{ textDecoration: 'underline' }}>Rescue your vault</Link> with your vault key.</p>
    </main>
  );
}

export default function Lock() {
  return (
    <Suspense fallback={<main className="phone" aria-busy="true" />}>
      <LockInner />
    </Suspense>
  );
}
