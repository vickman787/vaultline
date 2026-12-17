import { NextResponse } from 'next/server';
import { rateLimit } from '@/lib/server';

// Same-origin JSON-RPC proxy to Stellar testnet RPC. Keeps the browser off
// direct RPC (CORS/egress proof for judges) and lets us rate-limit.
// Testnet only; method allowlist; no secrets involved.
// sendTransaction is deliberately NOT proxied: nothing in the browser
// needs it (writes go through /api/submit, the passkey kit talks to RPC
// directly), and proxying it would make this a free transaction relay.
const UPSTREAM = process.env.RPC_URL || 'https://soroban-testnet.stellar.org';
const ALLOWED = new Set([
  'getHealth', 'getLatestLedger', 'getNetwork', 'getLedgerEntries',
  'simulateTransaction', 'getTransaction',
  'getTransactions', 'getEvents', 'getFeeStats', 'getVersionInfo',
]);
export async function POST(req: Request) {
  if (!rateLimit(req, 600, 60_000, 'rpc')) return NextResponse.json({ error: 'rate limited' }, { status: 429 });
  const body = await req.json().catch(() => null) as { method?: string } | null;
  if (!body || !body.method || !ALLOWED.has(body.method)) {
    return NextResponse.json({ error: 'method not allowed' }, { status: 400 });
  }
  const upstream = await fetch(UPSTREAM, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await upstream.text();
  return new NextResponse(text, { status: upstream.status, headers: { 'content-type': 'application/json' } });
}
