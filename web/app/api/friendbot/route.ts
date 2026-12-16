import { NextResponse } from 'next/server';
import { rateLimit } from '@/lib/server';
export const runtime = 'nodejs';
// Testnet-only funding helper (friendbot). Never mainnet.
export async function POST(req: Request) {
  if (!rateLimit(req, 10)) return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  const { address } = await req.json().catch(() => ({}));
  if (!/^[GC][A-Z2-7]{55}$/.test(address || '')) return NextResponse.json({ error: 'Bad address' }, { status: 400 });
  const res = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(address)}`);
  const text = await res.text();
  const ok = res.ok || text.includes('createAccountAlreadyExist') || text.includes('already funded');
  return NextResponse.json({ ok }, { status: ok ? 200 : 502 });
}
