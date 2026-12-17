import type { ReactNode } from 'react';

type IconName =
  | 'home' | 'clock' | 'people' | 'lock' | 'key' | 'shield'
  | 'eye' | 'camera' | 'qr' | 'check' | 'deposit'
  | 'send' | 'receive' | 'plus' | 'bell' | 'help';

/** Inline line icons matching the design kit: currentColor stroke, no emoji. */
export function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    home: <><path d="M3.5 11 12 4l8.5 7" /><path d="M5.5 9.5V20h13V9.5" /><path d="M9.5 20v-5h5v5" /></>,
    clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3.5 2" /></>,
    people: <><circle cx="9" cy="8" r="3.2" /><path d="M3.5 19.5c.6-3.2 2.8-4.8 5.5-4.8s4.9 1.6 5.5 4.8" /><path d="M15.8 5.2a3.2 3.2 0 0 1 0 5.8" /><path d="M17.3 15c1.8.6 3 2.1 3.3 4.5" /></>,
    lock: <><rect x="5" y="10.5" width="14" height="9.5" rx="2" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /><path d="M12 14v2.5" /></>,
    key: <><circle cx="8" cy="15.5" r="4.5" /><path d="m11.2 12.3 8.3-8.3" /><path d="m16 7.5 3 3" /><path d="m13.5 10 2 2" /></>,
    shield: <><path d="M12 3l7 2.5V11c0 4.8-3 8.2-7 10-4-1.8-7-5.2-7-10V5.5Z" /><path d="m9 11.5 2 2 4-4.5" /></>,
    eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="3" /></>,
    camera: <><path d="M4 8h2.5L8.5 5h7L17.5 8H20v11H4Z" /><circle cx="12" cy="13.5" r="3.5" /></>,
    qr: <><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><path d="M14 14h3v3h-3zM20 14v3M14 20h3M20 20h.01" /></>,
    check: <path d="m4.5 12.5 5 5L19.5 6.5" />,
    deposit: <><path d="M12 4v12" /><path d="m6 10.5 6 6 6-6" /><path d="M4.5 20.5h15" /></>,
    send: <><path d="M6 18 18 6" /><path d="M9 6h9v9" /></>,
    receive: <><path d="M18 6 6 18" /><path d="M15 18H6V9" /></>,
    plus: <><path d="M12 5v14" /><path d="M5 12h14" /></>,
    bell: <><path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 3h-15Z" /><path d="M10 21a2.2 2.2 0 0 0 4 0" /></>,
    help: <><circle cx="12" cy="12" r="8.5" /><path d="M9.5 9.3A2.6 2.6 0 1 1 12 12.6V14" /><path d="M12 17.2h.01" /></>,
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
      style={{ display: 'block', flex: 'none' }}>
      {paths[name]}
    </svg>
  );
}
