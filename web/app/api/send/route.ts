import { NextResponse } from 'next/server';
import { rateLimit } from '@/lib/server';
export const runtime = 'nodejs';
// Optional OpenZeppelin Relayer Channels proxy. The app defaults to the
// sponsor route (/api/submit) so judges need no relayer key; set
// RELAYER_API_KEY (from https://channels.openzeppelin.com/testnet/gen)
// to enable this path. Key stays server-side.
export async function POST(req: Request) {
  if (!rateLimit(req)) return NextResponse.json({ success: false, error: 'Too many requests' }, { status: 429 });
  const key = process.env.RELAYER_API_KEY;
  if (!key) return NextResponse.json({ success: false, error: 'Relayer not configured; sponsor route is the default' }, { status: 501 });
  const body = await req.json().catch(() => null);
  if (!body || (body.func && body.xdr)) return NextResponse.json({ success: false, error: 'Send func+auth or xdr, not both' }, { status: 400 });
  const params = body.func ? { func: body.func, auth: body.auth } : { xdr: body.xdr };
  const base = process.env.RELAYER_BASE_URL || 'https://channels.openzeppelin.com/testnet';
  const res = await fetch(`${base}/`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ params }),
  });
  return NextResponse.json(await res.json().catch(() => ({ success: false })), { status: res.status });
}
