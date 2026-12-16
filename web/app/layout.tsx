import type { Metadata, Viewport } from 'next';
import './globals.css';
import { Inter, Space_Grotesk } from 'next/font/google';
const inter = Inter({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-inter' });
const grotesk = Space_Grotesk({ subsets: ['latin'], weight: ['500', '600', '700'], variable: '--font-grotesk' });
export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://vaultline.verdiktlabs.site'),
  title: 'Vaultline — the wallet that survives your worst day',
  description: 'A Stellar testnet wallet that survives robbery, coercion and future quantum computers. Passkey daily spending, ML-DSA vault key, guardian-cancellable holds.',
  manifest: '/manifest.webmanifest',
  icons: { icon: '/icon.svg', apple: '/icon.svg' },
  openGraph: { title: 'Vaultline', description: 'The wallet that survives your worst day.', images: ['/og.svg'] },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0B0F14' };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={`${inter.variable} ${grotesk.variable}`}><body>{children}</body></html>;
}
