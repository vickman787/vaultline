import { NextResponse } from 'next/server';
import { getSponsor } from '@/lib/server';
export const runtime = 'nodejs';
export async function GET() {
  try { return NextResponse.json({ sponsor: getSponsor().publicKey(), network: 'testnet' }); }
  catch { return NextResponse.json({ sponsor: null, network: 'testnet' }); }
}
