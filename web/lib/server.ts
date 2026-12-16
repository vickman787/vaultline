// Server-only sponsor. Testnet only. The sponsor pays fees and is the
// transaction source; it holds no user funds and cannot authorize vault
// actions (owner/guardian/PQ checks happen in the contract).
import { BASE_FEE, Keypair, Operation, TransactionBuilder, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import { NETWORK_PASSPHRASE, RPC_URL } from './config';

export const serverRpc = new rpc.Server(RPC_URL);
let sponsor: Keypair | null = null;
export function getSponsor(): Keypair {
  if (!sponsor) {
    const secret = process.env.SPONSOR_SECRET;
    if (!secret) throw new Error('SPONSOR_SECRET is not set (see web/.env.example)');
    sponsor = Keypair.fromSecret(secret);
  }
  return sponsor;
}
const hits = new Map<string, number[]>();
export function rateLimit(req: Request, max = 30, windowMs = 60_000, bucket = 'default'): boolean {
  const ip = `${bucket}:${req.headers.get('x-forwarded-for')?.split(',')[0] || 'local'}`;
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < windowMs);
  arr.push(now); hits.set(ip, arr);
  return arr.length <= max;
}
export async function submitSponsored(funcB64: string, authB64: string[]) {
  const sponsorKp = getSponsor();
  const account = await serverRpc.getAccount(sponsorKp.publicKey());
  const func = xdr.HostFunction.fromXdr(funcB64, 'base64');
  const auth = authB64.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64'));
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(Operation.invokeHostFunction({ func, auth }))
    .setTimeout(120).build();
  const sim = await serverRpc.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  const prepared = rpc.assembleTransaction(tx, sim).build();
  prepared.sign(sponsorKp);
  const sent = await serverRpc.sendTransaction(prepared);
  if (sent.status === 'ERROR') throw new Error(`send failed: ${JSON.stringify(sent.errorResult)}`);
  for (let i = 0; i < 45; i++) {
    const got = await serverRpc.getTransaction(sent.hash);
    if (got.status === 'SUCCESS') {
      return { hash: sent.hash, ledger: got.ledger, returnValue: got.returnValue ? jsonSafe(scValToNative(got.returnValue)) : undefined };
    }
    if (got.status === 'FAILED') throw new Error(`Transaction ${sent.hash} failed on-chain`);
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Transaction ${sent.hash} not confirmed in time`);
}
const jsonSafe = (v: unknown): unknown =>
  typeof v === 'bigint' ? v.toString() : Array.isArray(v) ? v.map(jsonSafe)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, jsonSafe(x)])) : v;
