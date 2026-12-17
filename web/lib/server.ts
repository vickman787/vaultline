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

/**
 * Find the creation transaction for a smart-account wallet our sponsor
 * deployed, by scanning recent sponsor transactions for a CreateContractV2
 * whose derived contract id matches. Used to recover wallet-birth facts
 * (hash + ledger) on devices where they were never recorded locally.
 */
export async function findWalletBirth(contractId: string): Promise<{ hash: string; ledger: number } | null> {
  const { Address, StrKey, hash: sha256 } = await import('@stellar/stellar-sdk');
  const sponsor = getSponsor().publicKey();
  let url: string | null =
    `https://horizon-testnet.stellar.org/accounts/${sponsor}/transactions?order=desc&limit=100`;
  for (let page = 0; page < 5 && url; page++) {
    const r: Response = await fetch(url);
    if (!r.ok) return null;
    const j: any = await r.json();
    const records: any[] = j?._embedded?.records || [];
    for (const rec of records) {
      if (!rec.successful || !rec.envelope_xdr) continue;
      let env: any;
      try { env = xdr.TransactionEnvelope.fromXDR(rec.envelope_xdr, 'base64'); } catch { continue; }
      for (const op of env?.v1?.tx?.operations || []) {
        const func = op?.body?.invokeHostFunctionOp?.hostFunction;
        const pre = func?.createContractV2?.contractIdPreimage?.fromAddress;
        if (!pre?.address?.accountId?.ed25519?.value || !pre?.salt?.value) continue;
        const deployer = StrKey.encodeEd25519PublicKey(Buffer.from(pre.address.accountId.ed25519.value));
        const preimage = xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
          networkId: sha256(Buffer.from(NETWORK_PASSPHRASE)),
          contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
            new xdr.ContractIdPreimageFromAddress({
              address: new Address(deployer).toScAddress(),
              salt: Buffer.from(pre.salt.value),
            })),
        }));
        if (StrKey.encodeContract(sha256(preimage.toXdr())) === contractId) {
          return { hash: rec.hash, ledger: rec.ledger };
        }
      }
    }
    url = records.length ? (j?._links?.next?.href || null) : null;
  }
  return null;
}
