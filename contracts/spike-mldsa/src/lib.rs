#![no_std]
//! Day-1 spike (brief §5.5): prove the Protocol 30 / CAP-87 ML-DSA-65 host
//! function verifies a signature produced by @noble/post-quantum in JS.
//! Kept in the repo as evidence. The host function panics on an invalid
//! signature, so `verify` returning `true` means the signature was valid.
use soroban_sdk::{contract, contractimpl, Bytes, BytesN, Env};

#[contract]
pub struct SpikeMldsa;

#[contractimpl]
impl SpikeMldsa {
    /// Verify an ML-DSA-65 signature (FIPS 204 pure variant).
    /// `context` is the FIPS 204 context string (0-255 bytes);
    /// Vaultline uses b"VAULTLINE-v1" everywhere.
    pub fn verify(
        env: Env,
        public_key: BytesN<1952>,
        message: Bytes,
        signature: BytesN<3309>,
        context: Bytes,
    ) -> bool {
        env.crypto()
            .ml_dsa_65_verify(&public_key, &message, &signature, &context);
        true
    }
}
