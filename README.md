# Vaultline

**The wallet that survives your worst day.** Vaultline is a Stellar wallet
that survives robbery, coercion and future quantum computers. Small daily
spending works with a passkey (Face ID / fingerprint). Anything above the
daily limit needs either the post-quantum vault key (an ML-DSA key kept
away from the phone, such as a printed QR code) or a 24-hour on-chain hold
that the owner or any guardian can cancel. A duress PIN opens a decoy
wallet and silently locks the vault down.

Built for **Stellar Hacks: Full Orbit** (testnet only, no real funds).
Team: Verdikt Labs.

> **Status (2026-12-16):** Live testnet demo at
> [vaultline.verdiktlabs.site](https://vaultline.verdiktlabs.site).
> ML-DSA spike and vault contract verified on testnet, passkey
> smart-account pipeline proven with a software authenticator, and the
> Next.js web app + landing page built and screenshot-verified.
> A real Face ID / fingerprint ceremony on the production domain is
> the next verification step. Every claim below
> is limited to what has actually run on testnet; contract IDs and
> transaction hashes are in `deployments/testnet.json` and
> `deployments/passkey-hello.json`. Screenshots: `docs/screenshots/`.

## The three problems

1. **Robbery / coercion.** A phone alone can never move more than the
   daily limit, raise the limit, remove guardians, or shorten the hold.
   Over-limit payments wait out a hold that a guardian can cancel.
2. **Quantum computers.** Over-limit authorization is an ML-DSA-65
   signature (FIPS 204) verified inside the Soroban contract with the
   Protocol 30 / CAP-87 host function — not Ed25519.
3. **Seed phrases.** Everyday spending is a passkey smart wallet
   (secp256r1, native on Soroban). No seed phrase to lose or be forced
   to reveal. (Passkey pipeline proven with a software authenticator;
   a real Face ID / fingerprint ceremony still needs a phone test —
   see `docs/passkey-decision.md`.)

## How it works

```
Browser (PWA, `web/`)              Vault contract (Soroban, this repo)
• Passkey wallet (owner)     ───►  • holds XLM via the native SAC
• ML-DSA-65 keygen / sign          • daily limit (owner auth)
  (@noble/post-quantum)            • holds + guardian cancel
• Vault UI                         • ML-DSA verify (CAP-87)
                                   • lockdown (duress)
```

The vault is its own contract that holds the funds. The owner's passkey
smart wallet is the vault's `owner`; everyday actions call
`owner.require_auth()`. Big withdrawals check an ML-DSA signature inside
the vault contract. Guardians can **only cancel** — they can never move
funds. Security settings (guardians, daily limit, PQ key) change only
with the vault key, never with the phone alone, and `hold_secs` cannot
be shortened at all after init.

### Contract API (`contracts/vault`)

| Function | Auth | Behaviour |
|---|---|---|
| `init(owner, token, daily_limit, hold_secs, pq_pubkey, guardians, network_id)` | owner | Once only. `network_id = sha256(network_passphrase)` binds PQ signatures to one network |
| `deposit(from, amount)` | from | Move tokens into the vault |
| `spend(to, amount)` | owner | Within daily limit, never in lockdown |
| `request(to, amount) -> hold_id` | owner | Pending hold, `unlock_at = now + hold_secs` (120s demo, 86,400s production) |
| `cancel(hold_id, by)` | owner or guardian | Cancel a pending hold |
| `execute(hold_id)` | anyone | After `unlock_at`, never in lockdown |
| `withdraw_pq(to, amount, nonce, sig)` | ML-DSA sig | Instant over-limit withdrawal, works in lockdown |
| `release_pq(hold_id, nonce, sig)` | ML-DSA sig | Release a hold immediately |
| `lockdown(secs)` | owner | Block spend/request/execute; can only extend |
| `end_lockdown(nonce, sig)` | ML-DSA sig | Clear lockdown |
| `set_guardians / set_daily_limit / rotate_pq_key` | ML-DSA sig | Security settings |
| `config() / hold(id) / holds(from, limit) / spent_today() / balance()` | none | Reads |

PQ signed message (byte-identical in Rust and JS, pinned by
`test-vectors/pq_msg.json`), FIPS 204 context `VAULTLINE-v1`:

```
msg = "VAULTLINE-v1" || sha256(network_passphrase) || vault_id (strkey)
    || action_tag u8 || nonce u64 BE || to (strkey or empty)
    || amount i128 BE || hold_id u32 BE || extra_hash (32B or empty)
```

`extra_hash` is a deliberate extension of the original brief: it binds
`set_guardians` (sha256 of the comma-joined guardian strkeys) and
`rotate_pq_key` (sha256 of the new public key) to their new values.
Without it, a signature authorizing one guardian set could be replayed
to install a different set. Action tags: 1 withdraw, 2 release,
3 end_lockdown, 4 set_guardians, 5 set_daily_limit, 6 rotate_pq_key.
Nonces are strictly sequential (`pq_nonce`), so replay fails.

## Testnet proof

Current testnet deployment (also in `deployments/testnet.json`):

| Item | Value |
|---|---|
| Spike contract | `CC42XORFO4H7RYZQ3XTVKRI4KRBTKXG3FEQDFV422NU6JQJH3LWIIV2J` |
| Spike ML-DSA verify tx | [04bebdc796d0…](https://stellar.expert/explorer/testnet/tx/04bebdc796d01e88fa81b6c958fd6db9ded0087941fbf2092515bd19ee99db22) — fee 19394 stroops, 5696 B tx, 3,108,348 CPU instructions |
| Vault contract | `CABDDLMMOBAW56OC3L2VRFUQ4UZDAT743BHOD2CPRWUPDACYP2JOVVAS` |
| Vault wasm hash | `87daf667ea6e2b95aa85aaa797a1683ff47d286a1f01bd20cc28e879d625f6c1` |
| Vault deploy tx | [eb1dbe8ff246…](https://stellar.expert/explorer/testnet/tx/eb1dbe8ff246bbc2eb2cbca71d49f63d71b74dd4e07464e8a308571230ec8706) |
| Init | [1f1a5138a1cc…](https://stellar.expert/explorer/testnet/tx/1f1a5138a1cc4fe92221e9eb7d001ec7363ca8245bf5b5f92694052a29a2e373) — fee 1218111 stroops |
| Deposit 1,000 XLM | [1df7859fe330…](https://stellar.expert/explorer/testnet/tx/1df7859fe330e17d8f7a770fa952c76fd5b2b4cc120dd303127765eaeb1e31f6) — fee 483278 stroops |
| Spend 15 XLM | [a36a919f026a…](https://stellar.expert/explorer/testnet/tx/a36a919f026a9e76dabdf561ba089838108d2a3a25cb5921be391c11f716c129) — fee 63196 stroops |
| Hold created (400 XLM) | [9cff59c7a6a4…](https://stellar.expert/explorer/testnet/tx/9cff59c7a6a4e6baa4258fe7c77e524bf72e1e9768e54d8b4f68894cc9b1026f) — fee 157744 stroops |
| Guardian cancel | [b755c296da27…](https://stellar.expert/explorer/testnet/tx/b755c296da27272250827a3018a4503fcc2eb0b6756ee67238c3b6fa8a1c8b5b) — fee 9116 stroops |
| PQ withdraw 400 XLM (ML-DSA on-chain) | [62f27c86c7c9…](https://stellar.expert/explorer/testnet/tx/62f27c86c7c9712e577793baec18c4a52d6436dacd07597e93f221951af9b99e) — fee 22354 stroops |
| Lockdown | [d14733d4f5a4…](https://stellar.expert/explorer/testnet/tx/d14733d4f5a4f4a1c19f5402b9d6a1d1f9e0d8e31c1032427119ee5d76e405f5) — fee 9394 stroops |
| End lockdown (PQ) | [c7bda3aa3100…](https://stellar.expert/explorer/testnet/tx/c7bda3aa3100ac3244a5bad38967d59c123977f179c26cc0c97fc58e7f94a1d5) — fee 17410 stroops |
| Hold executed after 120s | [e36b4a7853c2…](https://stellar.expert/explorer/testnet/tx/e36b4a7853c2501d11f8501c10dc7ddd3a2e04741107b9b0c056c08d428ce66e) — fee 13096 stroops |

The day-1 spike (`contracts/spike-mldsa`, kept as evidence) proves a
signature from `@noble/post-quantum` verifies with the CAP-87 host
function on testnet, and that tampered signatures and wrong contexts
are rejected.

## Run it

Prerequisites: Rust with the `wasm32v1-none` target, `stellar` CLI
v30+, Node 20+.

```bash
npm install
./scripts/deploy.sh   # build + deploy spike and vault to testnet
node scripts/spike.mjs
DEMO_WAIT_EXECUTE=1 node scripts/demo.mjs
# or everything, including waiting out the 120s demo hold:
./scripts/demo.sh
cargo test            # contract tests, incl. JS/Rust message vectors
```

Demo accounts and the demo PQ seed are generated into gitignored
`scripts/.local/` (testnet only). Never commit secrets; `.env.example`
shows the public configuration.

### Web app (`web/`)

```bash
cd web
npm install
cp .env.example .env.local   # then set SPONSOR_SECRET (see below)
npm run build && npm run start   # http://localhost:3000
```

Fees are paid by a **sponsor account**: a funded testnet G-account whose
secret lives only in server env (`SPONSOR_SECRET` in `web/.env.local`,
gitignored). It pays fees and can never move vault funds — owner,
guardian and ML-DSA authorization happens in the auth entries /
signature the contract checks. To create one: generate a keypair (see
`web/.env.example`), fund it at friendbot
(`https://friendbot.stellar.org/?addr=<public key>`), paste the secret
into `.env.local`. Optionally set `RELAYER_API_KEY` (from
https://channels.openzeppelin.com/testnet/gen) to use OpenZeppelin
Relayer Channels via `/api/send` instead.

Routes: `/` landing, `/app` home (live demo vault read-only until you
set up your own), `/app/onboard`, `/app/send`, `/app/holds`,
`/app/holds/[id]`, `/app/guardian`, `/app/receive`, `/app/settings`,
`/app/lock`, `/app/decoy`. Amounts are native XLM shown in dollars at a
fixed, labelled demo rate of $0.10/XLM; every balance is read from
chain. Demo holds last 2 minutes; production holds last 24 hours.

Vault-key format: QR / paste string `vaultline-vault-key:v1:<base64url
32-byte seed>`, or the downloaded JSON file
`{app, kind, version, seed, warning}`. The seed is never stored by the
app; importing re-derives the ML-DSA keypair in memory only.

Passkey: smart-account-kit 0.11.1 (OpenZeppelin smart account). The
full pipeline — create smart account, deploy vault, init, deposit,
spend, hold, cancel, all authorized by the C-address owner — is proven
on testnet with a software P-256 authenticator
(`web/scripts/passkey-hello.mjs`, results in
`deployments/passkey-hello.json`). A labelled demo G-account mode
exists for desktop judges without a passkey; it is never presented as
Face ID. Decision record: `docs/passkey-decision.md`.

Checks: `node web/scripts/check-chain.mjs` (live reads + PQ message
vectors byte-identical), `node web/scripts/e2e-demo.mjs` (full demo
flow through the UI against testnet), `node web/scripts/screenshots.mjs`.

## Limitations, stated honestly

- **Testnet only, not audited.** Do not use with real funds.
- The transaction envelope is still Ed25519-signed by whichever account
  pays the fee, because the network itself is not post-quantum yet.
  What is post-quantum is the authorization to move vault funds above
  the daily limit.
- The duress PIN is a mitigation, not a guarantee: a determined
  attacker who knows the app could suspect a decoy. PINs are stored as
  salted hashes on the device only. In passkey mode the silent lockdown
  still needs a passkey approval, which limits how silent it can be;
  in demo mode it signs immediately. The decoy shows a real small
  testnet balance, no vault and no guardians.
- Private receive via ML-KEM stealth addresses is a stretch goal and
  is **not** shipped; no claim is made for it until it works end to end.
- `init` requires the named owner's authorization and can run only
  once, but callers must still read `config()` and verify it before
  depositing into a vault they did not deploy.

## Built with

Soroban (soroban-sdk 30), Protocol 30 ML-DSA (CAP-87), passkeys
(secp256r1 via smart-account-kit / OpenZeppelin smart account),
`@noble/post-quantum`, `@stellar/stellar-sdk` 17, Next.js 16.

Design references are in `docs/design/`.

> Note: the initial GitHub snapshot contains text files only, so the
> design and screenshot PNGs under `docs/design/` and
> `docs/screenshots/` are not in this repo yet. They will be added;
> meanwhile the live site above shows the current UI.
