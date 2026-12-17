'use client';
import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { loadState } from '@/lib/store';
import { isDuress, isUnlocked, lockNow, touchUnlock } from '@/lib/session';

// Routes that never need the PIN: the lock screen itself, first-time setup,
// and rescue (used from a NEW device when the phone is gone; Fix 3).
const OPEN = ['/app/lock', '/app/onboard', '/app/rescue'];

export default function AppGate({ children }: { children: React.ReactNode }) {
  const path = usePathname() || '/app';
  const router = useRouter();
  const [ok, setOk] = useState(false);

  useEffect(() => {
    setOk(false);
    // Duress session: only the decoy screens exist in this tab.
    if (isDuress()) {
      if (!path.startsWith('/app/decoy')) { router.replace('/app/decoy'); return; }
      setOk(true); return;
    }
    // No PIN on this device (new user, demo mode, guardian watch-link
    // visitor): nothing to gate, everything stays open.
    const needsPin = !!loadState().pin && !OPEN.some((p) => path.startsWith(p));
    if (needsPin && !isUnlocked()) {
      router.replace(`/app/lock?next=${encodeURIComponent(path)}`);
      return;
    }
    if (isUnlocked()) touchUnlock();
    setOk(true);
  }, [path, router]);

  // Re-lock when the app has been in the background for over 60 s.
  useEffect(() => {
    let hiddenAt = 0;
    const onVis = () => {
      if (document.hidden) { hiddenAt = Date.now(); return; }
      const here = location.pathname;
      if (hiddenAt && Date.now() - hiddenAt > 60_000 && loadState().pin && !isDuress()
        && !OPEN.some((p) => here.startsWith(p))) {
        lockNow(); router.replace(`/app/lock?next=${encodeURIComponent(here)}`);
      }
      hiddenAt = 0;
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [router]);

  if (!ok) return <main className="phone" aria-busy="true" />;
  return <>{children}</>;
}
