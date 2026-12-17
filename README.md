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

## 100-wallet scenario testing (feedback, 2026-12-17)

We ran 100 different wallets through different scenarios on testnet
and documented what came back. Full machine-readable results, every
wallet/vault address and every transaction hash:
[`deployments/stress-100.json`](deployments/stress-100.json).
Harness: [`scripts/stress-100.mjs`](scripts/stress-100.mjs).

**Methodology, honestly scoped.** Each of the 100 owners is a software
G-account wallet (the real passkey path is proven separately: a real
phone passkey ceremony on the production domain, plus
`web/scripts/passkey-hello.mjs`). Every owner deployed its **own vault**
from the same wasm hash above, inited it with its own ML-DSA vault key,
varied daily limits (0.5 / 1 / 2 XLM), hold times (8s where execution
was tested, 90s elsewhere) and guardian sets (0–3 guardians), deposited,
and verified `config()` / `balance()` reads. Each wallet then ran one
primary scenario from a 17-scenario rotation, so every scenario was
exercised by 5–6 independent wallets. Expected rejections were checked
by simulation (81 of them), the same way a wallet discovers a rejection
before paying a fee; everything else was submitted on-chain.

**Result: 100/100 wallets passed.** 458 submitted transactions,
22.45 XLM total fees, about 7 minutes of active run time at
concurrency 8. Accounts were batch-created from the sponsor account
(6 funding transactions, ~3,239 testnet XLM of starting balances);
owners then paid their own fees and deposits.

| Scenario | Wallets | Result | Sample tx |
|---|---:|---|---|
| Under-limit spend | 6 | pass | [0e7dd494…](https://stellar.expert/explorer/testnet/tx/0e7dd494e93e31b9ee16cd90cf6d79d94752f242a0e3ec6983730607066a8314) |
| Cumulative limit boundary (exact limit ok, +1 stroop rejected) | 6 | pass | [5878e823…](https://stellar.expert/explorer/testnet/tx/5878e823d3baada529400fd9a7ea4707fe2cb1f62ba79b72f381ef3f0b0c3fe7) |
| Hold, execute after wait | 6 | pass | [2f8018f0…](https://stellar.expert/explorer/testnet/tx/2f8018f094a2cf0f142824a64ba2a946db405948109d031e73159d333eba2842) |
| Hold cancel by owner | 6 | pass | [29f0424a…](https://stellar.expert/explorer/testnet/tx/29f0424a76eba8afee8ce3ebb4a1082bc1c25944464b1106bffc6634cd4ad592) |
| Hold cancel by guardian | 6 | pass | [4660f111…](https://stellar.expert/explorer/testnet/tx/4660f111501c2858fecbe2b40b816354d6aaf82c152d76656e4dfd8262c8122d) |
| Non-guardian cancel rejected | 6 | pass | [dce6f9e4…](https://stellar.expert/explorer/testnet/tx/dce6f9e496db6f182535484b120a30754291dcbd7bd87781651a31e5eb00a6cb) |
| PQ withdraw (ML-DSA) | 6 | pass | [8e249713…](https://stellar.expert/explorer/testnet/tx/8e24971362b127466f0120388d6ee39c301c19533662f33e22c8defa759b5b2b) |
| PQ wrong key rejected | 6 | pass | simulation only |
| PQ replay (same nonce) rejected | 6 | pass | [e5e3e467…](https://stellar.expert/explorer/testnet/tx/e5e3e46721575aec32ca58afae0db0d9f0fce7cb5761040708bf3be0e6d1f622) |
| PQ wrong recipient rejected | 6 | pass | simulation only |
| Lockdown blocks spend + request, PQ ends it | 6 | pass | [4d4277ce…](https://stellar.expert/explorer/testnet/tx/4d4277ce54b7a1c93b754d6eaa6506369391441d141ba5d5181656471507a970) |
| Set guardians (PQ) + replay rejected | 6 | pass | [a536d0ad…](https://stellar.expert/explorer/testnet/tx/a536d0ade5246e3c77e2dc653869aa79531ecd0095cbb593d638b1d934e570fe) |
| Rotate PQ key (old fails, new works) | 6 | pass | [96da0e96…](https://stellar.expert/explorer/testnet/tx/96da0e96b75c2613f0d8ce442ce628ab53d86c7e4cfa1b5b0c43b3485bb6c151) |
| Set daily limit (PQ), spend above old limit | 6 | pass | [71f620a5…](https://stellar.expert/explorer/testnet/tx/71f620a5024bec326a370c2daf915ef08dac9ac6f750f640fb812eb2490d7918) |
| Insufficient balance spend rejected | 6 | pass | [ff28d177…](https://stellar.expert/explorer/testnet/tx/ff28d177cb4ca6761989a4b260ef8c3a764bbc442bd2f65c2a50f1bf52806f4d) |
| Double execute + cancel-after-execute rejected | 5 | pass | [d792f034…](https://stellar.expert/explorer/testnet/tx/d792f034ced76abd0c810991da27d408145480421bdb599962d653fbb3959ff3) |
| Execute before unlock rejected | 5 | pass | [618a5fb9…](https://stellar.expert/explorer/testnet/tx/618a5fb9f4ed05015ed6652fdc473d1cdf414ab2180177ad86694258c368b104) |

**Feedback the run surfaced**

- **No contract bugs found.** Every authorization boundary held across
  100 independent vaults: limit boundary at stroop precision, guardian
  vs non-guardian cancel, PQ wrong-key / replay / wrong-recipient,
  lockdown, key rotation.
- **`request()` does not check the vault balance.** An unfunded hold
  can be created; it only fails at `execute` if still unfunded (the
  hold stays pending and can be cancelled or topped up). We kept this
  behaviour deliberately, since the balance can change during a 24h
  hold anyway, and the web app blocks over-balance amounts before
  signing. Documented here so nobody mistakes a created hold for a
  funded one.
- **`init` emits no event.** Indexers and guardians must read
  `config()` to discover a vault's owner/limit/guardians; every later
  action (`deposit`, `spend`, `hold_created`, `hold_cancelled`,
  `hold_executed`, `pq_withdraw`, `lockdown`, `lockdown_ended`,
  `guardians_set`, `daily_limit_set`, `pq_key_rotated`) does emit one,
  verified per scenario via `getEvents` (sample in the results file).
- **Setup dominates cost, PQ operations are cheap.** Average fees:
  `init` 0.148 XLM (66% of all fees, mostly storing the 1,952-byte
  ML-DSA public key), `deposit` 0.058 XLM, vault deploy 0.007 XLM,
  hold request 0.019 XLM, spend 0.007 XLM, guardian cancel
  0.0009 XLM, and ML-DSA-authorized operations only ~0.0022 XLM
  despite the 3,309-byte signature. A guardian cancelling a robbery
  hold is effectively free; onboarding is the expensive step.
- **Public RPC needs retries at concurrency.** One wallet hit a
  transient "Account not found" from the testnet RPC for an account
  that existed; the harness now retries that with backoff and the
  wallet passed on resume. Any production client should do the same.
- **Checkpointing matters.** The harness saves state after every
  transaction and resumes without repeating steps, which is how the
  one transient failure above was recovered without touching the
  other 99 wallets.

**Reproduce it** (testnet only; needs a funded sponsor account, see
the web app section below, and roughly 3,300 testnet XLM of starting
balances plus ~23 XLM of fees):

```bash
npm install
SPONSOR_SECRET=... node scripts/stress-100.mjs
# STRESS_WALLETS=100 STRESS_CONCURRENCY=8 are the defaults.
# State/secrets: gitignored scripts/.local/stress-100-state.json
# Summary: deployments/stress-100.json (rewritten each run)
```

A fresh run generates fresh wallets; deleting the state file starts
over. `cargo test` still passes 15/15 alongside this.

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

## Build findings (2026-12-16 to 2026-12-17)

What we learned building this, in the order it bit us. Claims here are
tied to commits, deployment records, or the owner's own phone checks,
not to how the design sheets said it would feel.

### The post-quantum spike was a clean go

Before building anything, we checked the one assumption the whole
product rests on: Stellar testnet was live at protocol 30, and
soroban-sdk 30 exposes CAP-87 ML-DSA verification as
`env.crypto().ml_dsa_65_verify`. A signature from
`@noble/post-quantum` verified on-chain in the spike contract
(fee 19,394 stroops, 5,696-byte transaction, 3,108,348 CPU
instructions, context `VAULTLINE-v1`), and tampered signatures and
wrong contexts were rejected. ML-DSA-65 keys are big, 1,952-byte
public key and 3,309-byte signature, but verification itself was
cheap enough that no ML-DSA-44 or Ed25519 fallback was needed. The
spike contract is still in the repo as evidence, see Testnet proof
above.

### The original spec had a replay flaw, and a few quiet gaps

Reviewing the signed-message format before writing the contract found
a real bug in our own brief: as specified, a vault-key signature
authorizing one guardian set, or one replacement key, could be
replayed with different new values, because the message did not bind
what was being set. The fix is a trailing `extra_hash`, sha256 of
the comma-joined guardian strkeys for `set_guardians` and sha256 of
the new public key for `rotate_pq_key`, plus separate action tags so
a signature for one setting can never be replayed as another. Rust,
JavaScript, and the shared test vectors all rebuild the same bytes.

Smaller findings in the same pass: the contract cannot read the
network passphrase, so `network_id = sha256(passphrase)` is stored
at `init` and the app must verify it before signing. Lockdown blocks
spending and new hold requests entirely, and the owner can only
extend a lockdown, never shorten it, ending it early takes the
vault key. Two behaviours surfaced later by the 100-wallet run are
documented there: `request()` does not check the vault balance, and
`init` emits no event.

### Passkeys: the library choice mattered less than the bookkeeping

We picked smart-account-kit 0.11.1 over passkey-kit 0.20.1, mainly
for the OpenZeppelin smart account underneath, the official tutorial
path, and not pinning the app to SDK 16 while the rest of the stack
was on 17. Full reasoning in `docs/passkey-decision.md`. The pipeline
then proved out with a software P-256 authenticator, create account,
deploy vault, deposit, spend, hold, cancel, all authorized by the
passkey C-address. Two traps from that phase: `contextRuleIds` needs
one rule id per auth context in the invocation tree, a flat `[0]`
traps on deposit, and submitting a deploy payload yourself means
reconciling the stored credential afterwards.

The real phone found what the software authenticator could not. On
2026-12-17 the owner's passkey wallet deployed successfully, then
onboarding failed with `WalletProvenanceError`: the app had submitted
the deploy through the sponsor route but never recorded the wallet's
birth facts, creation transaction hash and ledger, so the kit fell
back to an external indexer whose record for that wallet was
incomplete. The fix records birth facts at deploy time
(`recordWalletBirth`), saves the wallet identity before connecting so
a failure is recoverable, and adds `/api/wallet-birth`, which finds
the creation transaction in the sponsor's history so an already
created wallet can be recovered without a duplicate passkey. A second
phone bug followed the same shape: the kit's connected state is
in-memory only, so after a refresh Add money failed with
`WalletNotConnectedError`. Every signing path now reconnects first
(`ensurePasskeyConnected`), and raw library errors are translated to
plain language.

### The first-user walk found what screenshots did not

The app passed its own screenshot checks and still failed its first
real user, the owner, within minutes on his phone. The sample person
from the design mockups, Ada, was hardcoded as the default name, so
every user would have been Ada. Wallet creation was buried behind a
demo home screen. There was no logo in the app and no way back to
the landing page, because the design sheets showed no header and we
followed them too literally. Demo vault figures filled the home
screen as if they were the user's money. The daily limit, $100 at
the demo rate, showed as spending available even with an empty
vault. The logo dial was static in the app header, though the
animation existed on the landing page.

Fixes, each redeployed and rechecked on the phone: the name comes
from onboarding or stays neutral, wallet creation is the front door
from the landing page and the no-wallet home, the logo sits on app
screens and links back to the landing page, demo data sits behind an
explicit view-demo toggle labelled not your money, spending available
is capped at the actual vault balance, and the dial animates
everywhere, respecting reduced-motion settings. The lesson we kept:
walk the deployed app as a first-time user, in a fresh state, at
phone width, before calling it tested.

### Guardians: a watch link is not a guardian

The guardian invite link only opens a read-only watch view of
pending holds, which is public chain data anyway. It does not make
anyone a guardian, and only an address the owner has added on-chain
can cancel. The copy now says exactly that, and the link is renamed
guardian watch link. A second gap: skipping guardians at onboarding
left no way to add them later, even though the contract supported
it. Settings now manages guardians, add or remove up to three, saved
with an ML-DSA vault-key signature, proven end to end on testnet
including replay rejection. Guardian notifications, push or
messaging, are not built, a guardian must open the watch link to see
a hold.

### Publishing had its own failure modes

The live site went up by direct upload to Vercel before the GitHub
repo existed, because the GitHub app integration cannot create
repositories, it can only push into ones that exist. The empty repo
was created through the signed-in browser, then code was pushed in
batches, the snapshot push route is text-only, so the 27 design and
screenshot PNGs are still not in the repo, it fails on large batches
(82 files at once was refused, about 15 at a time works), and it
cannot write workflow files, so `ci.yml` was added through the web
UI. First CI run then failed for an unrelated reason worth knowing:
soroban-sdk 30 refuses a plain cargo wasm build and requires
stellar-cli v30.0.0 or later, so CI installs the pinned CLI and
builds the same way the deploy script does. Cost shape across all of
this, setup dominates and ML-DSA operations are cheap, is measured
in the 100-wallet section above.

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
