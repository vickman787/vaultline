// Passkey smart wallet via smart-account-kit (OpenZeppelin smart account).
// See docs/passkey-decision.md for why this library and what is proven.
import { SmartAccountKit, IndexedDBStorage } from 'smart-account-kit';
import { ACCOUNT_WASM_HASH, ACCOUNT_WASM_HASH_LEGACY, ED25519_VERIFIER, NETWORK_PASSPHRASE, RPC_URL, WEBAUTHN_VERIFIER } from './config';

// One storage instance shared with the kit, so we can record wallet-birth
// facts the kit needs. When WE submit the deploy payload ourselves (sponsor
// route), the kit never sees the creation hash/ledger; without them stored,
// connectWallet falls back to the Mercury indexer, which may lag or return
// an incomplete schema-2 claim (missing_birth) and connect fails with
// WalletProvenanceError even though the wallet deployed fine. Recording the
// birth here makes connect verify against the on-chain creation tx itself.
const storage = typeof window !== 'undefined' ? new IndexedDBStorage() : undefined;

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
      storage,
      rpName: 'Vaultline',
      timeoutInSeconds: 60,
    } as ConstructorParameters<typeof SmartAccountKit>[0]);
  }
  return kit;
}
export const passkeySupported = () =>
  typeof window !== 'undefined' && !!window.PublicKeyCredential && window.isSecureContext;

/** Record creation facts after our sponsor submits a wallet deploy. */
export async function recordWalletBirth(credentialId: string, hash: string, ledger?: number) {
  if (!storage || !hash || !ledger) return;
  await storage.update(credentialId, {
    deploymentStatus: 'deployed',
    deploymentTransactionHash: hash,
    creationTransactionHash: hash,
    creationLedger: ledger,
    birthWasmHash: ACCOUNT_WASM_HASH,
    deploymentError: undefined,
  }).catch(() => undefined);
}

/**
 * Recover birth facts for a wallet deployed before recordWalletBirth existed
 * (or where recording failed): our server finds the creation transaction in
 * the sponsor account's history and returns hash + ledger. The kit still
 * verifies that claim against chain history on connect; this only supplies
 * the pointer, it cannot forge a birth.
 */
export async function recoverWalletBirth(credentialId: string, contractId: string): Promise<boolean> {
  try {
    const r = await fetch(`/api/wallet-birth?contractId=${encodeURIComponent(contractId)}`);
    if (!r.ok) return false;
    const j = await r.json();
    if (!j.hash || !j.ledger) return false;
    await recordWalletBirth(credentialId, j.hash, j.ledger);
    return true;
  } catch { return false; }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Connect, recovering birth facts and retrying on provenance/indexer lag. */
export async function connectPasskeyWallet(credentialId: string, contractId: string) {
  const kit = getKit();
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await kit.connectWallet({ credentialId, contractId });
    } catch (e) {
      lastErr = e;
      const msg = String((e as Error)?.message || e);
      if (!/provenance|indexer|birth/i.test(msg)) throw e;
      await recoverWalletBirth(credentialId, contractId);
      await sleep(1500 * (attempt + 1));
    }
  }
  throw lastErr;
}

/** Stored passkey credential on this device, if any (for resume UI). */
export async function storedPasskeyWallet(): Promise<{ credentialId: string; contractId: string } | null> {
  try {
    const all = await getKit().credentials.getAll();
    const withContract = all.filter((c) => c.contractId);
    const pick = withContract[withContract.length - 1];
    return pick?.contractId ? { credentialId: pick.credentialId, contractId: pick.contractId } : null;
  } catch { return null; }
}
