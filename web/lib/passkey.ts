// Passkey smart wallet via smart-account-kit (OpenZeppelin smart account).
// See docs/passkey-decision.md for why this library and what is proven.
import { SmartAccountKit, IndexedDBStorage } from 'smart-account-kit';
import { ACCOUNT_WASM_HASH, ACCOUNT_WASM_HASH_LEGACY, ED25519_VERIFIER, NETWORK_PASSPHRASE, RPC_URL, WEBAUTHN_VERIFIER } from './config';

let kit: SmartAccountKit | null = null;
export function getKit(): SmartAccountKit {
  if (!kit) {
    kit = new SmartAccountKit({
      rpcUrl: RPC_URL, // kit has no allowHttp; must stay https
      networkPassphrase: NETWORK_PASSPHRASE,
      accountWasmHash: ACCOUNT_WASM_HASH,
      acceptedWasmHashes: [ACCOUNT_WASM_HASH, ACCOUNT_WASM_HASH_LEGACY],
      acceptedBirthWasmHashes: [ACCOUNT_WASM_HASH, ACCOUNT_WASM_HASH_LEGACY],
      webauthnVerifierAddress: WEBAUTHN_VERIFIER,
      ed25519VerifierAddress: ED25519_VERIFIER,
      // No relayerUrl: submissions go through our own sponsor route
      // (/api/submit) so judges can reproduce without a relayer API key.
      // The OZ Channels proxy remains available at /api/send.
      storage: typeof window !== 'undefined' ? new IndexedDBStorage() : undefined,
      rpName: 'Vaultline',
      timeoutInSeconds: 60,
    } as ConstructorParameters<typeof SmartAccountKit>[0]);
  }
  return kit;
}
export const passkeySupported = () =>
  typeof window !== 'undefined' && !!window.PublicKeyCredential && window.isSecureContext;
