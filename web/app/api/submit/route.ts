import { NextResponse } from 'next/server';
import { rateLimit, submitSponsored } from '@/lib/server';
export const runtime = 'nodejs';
export async function POST(req: Request) {
  if (!rateLimit(req)) return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  const body = await req.json().catch(() => null);
  if (!body?.func || !Array.isArray(body.auth)) return NextResponse.json({ error: 'Expected {func, auth}' }, { status: 400 });
  try { return NextResponse.json(await submitSponsored(body.func, body.auth)); }
  catch (e) { return NextResponse.json({ error: String((e as Error).message || e) }, { status: 502 }); }
}
