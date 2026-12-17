'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Wordmark } from './Dial';
import { Icon } from './Icons';

// Logo + wordmark, always a way back to the landing page.
export function LogoLink({ size = 20 }: { size?: number }) {
  return (
    <Link href="/" className="logo-link" aria-label="Vaultline home, back to landing page">
      <Wordmark size={size} />
    </Link>
  );
}

// Slim app header for screens without a TopBar (home, guardian, decoy, lock).
export function AppHeader() {
  return (
    <header className="appheader">
      <LogoLink />
    </header>
  );
}

export function BottomNav({ decoy = false }: { decoy?: boolean }) {
  const path = usePathname();
  const items = decoy
    ? [['/app/decoy', 'home', 'Home'], ['/app/decoy/send', 'send', 'Send'], ['/app/decoy/receive', 'receive', 'Receive'], ['/app/decoy/settings', 'lock', 'Settings']] as const
    : [['/app', 'home', 'Home'], ['/app/holds', 'clock', 'Holds'], ['/app/guardian', 'people', 'Guardians'], ['/app/settings', 'key', 'Keys']] as const;
  return (
    <nav className="bottomnav" aria-label="Main">
      {items.map(([href, ico, label], i) => (
        <Link key={label} href={href} className={decoy ? (path === href ? 'active' : '') : ((i === 0 && path === '/app') || (i > 0 && path.startsWith(href))) ? 'active' : ''}>
          <span className="ico"><Icon name={ico} size={22} /></span>{label}
        </Link>
      ))}
    </nav>
  );
}
export function TopBar({ title, back = '/app' }: { title: string; back?: string }) {
  return (
    <div className="topbar">
      <Link href={back} className="back" aria-label="Back">‹</Link>
      <h1 style={{ fontSize: 20 }}>{title}</h1>
      <span style={{ marginLeft: 'auto' }}><LogoLink size={17} /></span>
    </div>
  );
}
