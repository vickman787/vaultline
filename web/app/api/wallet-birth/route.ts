import { NextResponse } from 'next/server';
import { findWalletBirth, rateLimit } from '@/lib/server';
export const runtime = 'nodejs';
// Returns creation hash + ledger for a wallet our sponsor deployed, so a
// device that never recorded wallet-birth facts can recover and connect.
// The kit verifies the claim against chain history; this is only a pointer.
export async function GET(req: Request) {
  if (!rateLimit(req, 30, 60_000, 'wallet-birth')) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }
  const contractId = new URL(req.url).searchParams.get('contractId') || '';
  if (!/^C[A-Z2-7]{55}$/.test(contractId)) {
    return NextResponse.json({ error: 'Expected contractId' }, { status: 400 });
  }
  try {
    const birth = await findWalletBirth(contractId);
    if (!birth) return NextResponse.json({ error: 'Creation transaction not found' }, { status: 404 });
    return NextResponse.json(birth);
  } catch (e) {
    return NextResponse.json({ error: String((e as Error).message || e) }, { status: 502 });
  }
}
