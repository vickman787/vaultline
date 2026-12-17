// Probe: can a stranger make the sponsor pay out? Run against LOCAL dev only
// for the before-fix confirmation; against production it must return 403
// (no funds move). Usage:
//   BASE=http://localhost:3100 node scripts/probe-sponsor.mjs <your-G-address>
import { Address, nativeToScVal, xdr } from '@stellar/stellar-sdk';
const BASE = process.env.BASE || 'http://localhost:3100';
const NATIVE_SAC = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const { sponsor } = await (await fetch(`${BASE}/api/config`)).json();
const to = process.argv[2];
if (!to) { console.error('usage: node scripts/probe-sponsor.mjs <your-G-address>'); process.exit(2); }
const hostFn = xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({
  contractAddress: new Address(NATIVE_SAC).toScAddress(),
  functionName: 'transfer',
  args: [new Address(sponsor).toScVal(), new Address(to).toScVal(), nativeToScVal(1_0000000n, { type: 'i128' })],
}));
const func = (hostFn.toXdr ?? hostFn.toXDR).call(hostFn, 'base64'); // SDK v17 / v16
const r = await fetch(`${BASE}/api/submit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ func, auth: [] }) });
console.log(r.status, await r.text()); // BEFORE fix: 200 + hash (hole confirmed). AFTER fix: 403.
