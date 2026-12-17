export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL || 'https://soroban-testnet.stellar.org';
/** Browser RPC goes through our same-origin /api/rpc proxy unless overridden. */
export function browserRpcUrl(): string {
  if (process.env.NEXT_PUBLIC_RPC_URL) return process.env.NEXT_PUBLIC_RPC_URL;
  return typeof window !== 'undefined' ? `${window.location.origin}/api/rpc` : RPC_URL;
}
export const NETWORK_PASSPHRASE = process.env.NEXT_PUBLIC_NETWORK_PASSPHRASE || 'Test SDF Network ; September 2015';
export const VAULT_WASM_HASH = process.env.NEXT_PUBLIC_VAULT_WASM_HASH || '87daf667ea6e2b95aa85aaa797a1683ff47d286a1f01bd20cc28e879d625f6c1';
export const DEMO_VAULT_ID = process.env.NEXT_PUBLIC_DEMO_VAULT_ID || 'CABDDLMMOBAW56OC3L2VRFUQ4UZDAT743BHOD2CPRWUPDACYP2JOVVAS';
export const NATIVE_SAC = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
// OpenZeppelin smart account (stellar-accounts v0.8.0) + shared verifiers on testnet,
// from smart-account-kit demo/.env.example (checked 2026-12-16).
export const ACCOUNT_WASM_HASH = 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1';
export const ACCOUNT_WASM_HASH_LEGACY = '1b5f4534a76322da2ad7c745f6900857a6802b0ca79850c35a03561df997785a';
export const WEBAUTHN_VERIFIER = 'CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F';
export const ED25519_VERIFIER = 'CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4';
export const STROOPS = 10_000_000n;
export const DEMO_USD_PER_XLM = 0.1; // fixed demo rate, labelled in UI
export const DAILY_LIMIT_XLM = 1000; // $100 at demo rate
export const HOLD_SECS_DEMO = 120;
export const explorerTx = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`;
export const explorerContract = (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`;
