# Vaultline

[![CI](https://github.com/vickman787/vaultline/actions/workflows/ci.yml/badge.svg)](https://github.com/vickman787/vaultline/actions/workflows/ci.yml)
![Stellar testnet](https://img.shields.io/badge/Stellar-testnet-0F766E)
![CAP-87 ML-DSA-65](https://img.shields.io/badge/CAP--87-ML--DSA--65-5EEAD4)
![contract tests](https://img.shields.io/badge/contract%20tests-16%2F16-1f6f43)
![100 wallets](https://img.shields.io/badge/100%20wallets-100%2F100-1f6f43)
[![live](https://img.shields.io/badge/live-vaultline.verdiktlabs.site-0F766E)](https://vaultline.verdiktlabs.site)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**A Stellar wallet that survives robbery, coercion and future quantum computers. Your phone can spend a little. It can never, on its own, empty the vault.**

Passkey for small daily spending, a post-quantum ML-DSA-65 vault key kept off the phone for anything bigger, or a cancellable on-chain hold that gives a guardian time to stop a forced payment. A duress PIN opens a decoy wallet while the real vault locks down silently. **Who it is built for:** people who keep meaningful money on a phone and face robbery, coercion, or phone loss, everyday crypto holders, traders, freelancers, and families who need daily spending without the phone alone being able to empty the vault, and the guardians who help protect them. **Testnet only, no real funds, not audited.**

> **What it means for your money.** Someone takes your phone and forces a big send. The vault contract will not settle it: above your daily limit, the payment waits out a 24-hour hold (2 minutes in the demo) that you, a guardian, or your vault key can cancel. They force you to unlock the app, and the duress PIN shows them a small decoy wallet while the real vault locks on chain. Years from now, a quantum computer still cannot forge the ML-DSA signature that moves the big money, because that check runs inside the Soroban contract, not in the app.

**Live now on Stellar testnet.** Create a passkey wallet, deploy your own vault, and watch a forced payment get stopped: **[vaultline.verdiktlabs.site](https://vaultline.verdiktlabs.site)** · demo vault `CCZK7IJXP4ELSJFUQNFUKWLYQWJXEPCHCKYQXNEMWD7XA4Y2VOI2WVSN` · [guardian watch view](https://vaultline.verdiktlabs.site/app/guardian) · [rescue a vault with the key alone](https://vaultline.verdiktlabs.site/app/rescue)

**[Demo video: Vaultline: Stellar Wallet Demo](https://youtu.be/OBKGszrm-IY)** — 2:31, narrated (synthetic voice), real testnet transactions throughout. The recording used a Chromium virtual authenticator for passkeys rather than a phone fingerprint prompt, disclosed in the video description; the real-phone passkey path is proven separately below.

**Key proof, up top:** ML-DSA withdrawal [57790266c6c4…](https://stellar.expert/explorer/testnet/tx/57790266c6c4ed3f73e41ebb26e4544485dc88850b0124f49d695e61841d8908) · guardian cancel [a5c4ad6d64cf…](https://stellar.expert/explorer/testnet/tx/a5c4ad6d64cf71ed5e0f6a5ac8c6b475e2803f6e5df7793d628b35ca5bbbb3ec) · cancel with vault key alone (`cancel_pq`) [3da53590cac4…](https://stellar.expert/explorer/testnet/tx/3da53590cac42381a10e57455b15d5fe4911ec28fe3786883ecf3d957ec2e707) · ML-DSA spike verify [957b875ca0fd…](https://stellar.expert/explorer/testnet/tx/957b875ca0fd4ee3c7a7e5ebf0f57bf26956811e86f9e78bed9abe3d80b1a479). From the demo video: guardian cancel [948ea1153c8a…](https://stellar.expert/explorer/testnet/tx/948ea1153c8a01db48cfdad39cc11380a2dc6841bbe0450301e4e9558c23b859) · post-quantum send [39d40acc0581…](https://stellar.expert/explorer/testnet/tx/39d40acc05817be4b236a3750ae1d30371bdc705c33f41259e20dbd5c8e9d507) · duress silent lockdown [76051ac5b08f…](https://stellar.expert/explorer/testnet/tx/76051ac5b08fbce0c5f1d60c8e650def019fbc1da83195890617dbf1ffaaf7a2). Every number in this README is re-checked by `node scripts/verify.mjs`, no keys needed: **43 passed, 0 failed** on 2026-12-18.

<p>
  <img src="docs/screenshots/app-home.png" width="260" alt="Vaultline home, wallet creation is the front door" />
  <img src="docs/screenshots/app-send-over-limit.png" width="260" alt="Over-limit send offering a cancellable hold or the vault key" />
  <img src="docs/screenshots/app-hold-cancelled.png" width="260" alt="Held transfer cancelled, money stayed in the vault" />
</p>

> **Status (2026-12-29):** Safe judge-impact pack added during the extended submission window: never-funded recipient blocking, Settings daily-limit change and vault-key rotation with the off-phone key, and guardian watch countdowns with settled hold outcomes. No contract, PQ message, or duress-core change. Earlier status: **Status (2026-12-18):** Live testnet demo at the link above. ML-DSA spike and vault contract verified on testnet, a real phone passkey wallet and vault deployed on the production domain, 100 independent wallets run through 17 scenarios with 100/100 passing, and the web app screenshot- and end-to-end-verified. Demo holds last 2 minutes so judges can watch one release or be cancelled; production holds are 24 hours. Every claim below is limited to what has actually run on testnet; contract IDs and transaction hashes are in `deployments/testnet.json`, `deployments/passkey-hello.json` and `deployments/stress-100.json`.

### What only Vaultline does

- **The limit lives in the contract, not the app.** A stolen phone, a modified app, or a direct contract call all hit the same wall: the vault itself refuses to spend past the daily limit, raise the limit, remove guardians, or shorten the hold. `hold_secs` cannot be shortened at all after `init`, by anyone.
- **Big money needs a post-quantum signature, verified on chain.** Over-limit authorization is ML-DSA-65 (FIPS 204) checked inside Soroban with the Protocol 30 / CAP-87 host function, bound to network, vault, action, sequential nonce, recipient, amount and hold. Not Ed25519, not an off-chain server saying yes.
- **A forced payment buys time instead of settling.** Over the limit, money waits out a hold. A guardian can cancel it and can do nothing else, ever: guardians cannot move funds. Cancelling a robbery hold cost 9,122 stroops of recorded fee in the demo run, effectively free.
- **Coercion gets a decoy and a silent lockdown.** The duress PIN opens a small decoy wallet with no vault, while a lockdown authorization pre-signed in Settings, while the owner was safe, fires with no fingerprint prompt to dismiss in front of a robber.
- **Lost phone is not lost money.** With the vault ID and the off-phone vault key, `/app/rescue` cancels pending holds and withdraws everything from any device, no phone and no guardian needed.
- **Settings changes still need the off-phone key.** Daily limit and vault-key rotation are now in Settings, signed with the current ML-DSA vault key, confirmed from chain, and the seed is cleared after use. Rotation generates and saves the replacement first; the old key stops working when rotation lands.
- **Never-funded recipients are stopped before signing.** Send, hold, vault-key send, decoy send, and rescue check whether a G-account exists and explain the failure before any signature. Contract recipients are not falsely blocked.
- **Every number below is re-checked on chain** by one script, with no keys: `node scripts/verify.mjs`.

### What the evidence shows

Each finding links to its data and to the check that re-reads it.

1. **ML-DSA-65 verification works inside Soroban today.** A signature from `@noble/post-quantum` verified on testnet through CAP-87, fee 19,394 stroops recorded, 5,696-byte transaction, 3,108,348 CPU instructions, and tampered signatures and wrong contexts were rejected. [Spike verify tx](https://stellar.expert/explorer/testnet/tx/957b875ca0fd4ee3c7a7e5ebf0f57bf26956811e86f9e78bed9abe3d80b1a479), spike contract `CCP2VIIPFTETJ2SA25YS6BNZD62JQCQ4U37HWK23P5OKYOGRCTXF5MLK`, records in `deployments/testnet.json`. The spike was a clean go, so no ML-DSA-44 or Ed25519 fallback was needed. See Build findings.
2. **The full robbery story settles on chain.** Deposit 1,000 XLM, spend 15 instantly, a forced 400 XLM send enters a hold, a guardian cancels it, and a legitimate 400 XLM leaves instantly with the vault key. [Guardian cancel](https://stellar.expert/explorer/testnet/tx/a5c4ad6d64cf71ed5e0f6a5ac8c6b475e2803f6e5df7793d628b35ca5bbbb3ec) and [PQ withdraw](https://stellar.expert/explorer/testnet/tx/57790266c6c4ed3f73e41ebb26e4544485dc88850b0124f49d695e61841d8908), full sequence in Testnet proof below.
3. **100 independent wallets, 17 scenarios, 100/100 passed.** Each wallet deployed its own vault with its own ML-DSA key, varied limits, hold times and guardian sets. 458 submitted transactions, 81 expected rejections checked by simulation, 22.45 XLM total fees. The limit boundary held at stroop precision, and PQ wrong-key, replay and wrong-recipient signatures were all rejected. [100-wallet scenario testing](#100-wallet-scenario-testing-feedback-2026-12-17), raw data in `deployments/stress-100.json`.
4. **Passkeys own real vaults.** The pipeline, create smart account, deploy vault, init, deposit, spend, hold, cancel, all authorized by the passkey C-address, is proven on testnet, and the owner's real phone passkey wallet and vault were deployed on the production domain. Records in `deployments/passkey-hello.json`, decision in `docs/passkey-decision.md`. The demo video's passkeys were a Chromium virtual authenticator, stated plainly; a labelled demo G-account mode exists for desktop judges and is never presented as Face ID.
5. **The duress lockdown failure was caught, fixed and proven.** The first demo recording showed the decoy opening while the lockdown transaction never fired, because signing at duress time needed a fingerprint prompt nobody approved. Lockdown is now pre-armed in Settings and fires silently, proven end to end on chain. See Limitations and Build findings.
6. **The fee sponsor cannot be drained into sending funds.** A pre-submission review found the sponsor endpoint would sign arbitrary host functions. It now sponsors only Vaultline vault calls on allowed wasm hashes, allowed deploys and non-sponsor transfers, rejects source-account authorizations, caps the resource fee, and returns 403 otherwise. A live probe is rejected with "The sponsor cannot send funds". Policy in `web/lib/server.ts`, probe in `scripts/probe-sponsor.mjs`.
7. **Tests and CI cover both halves.** Contract tests 16/16, JS/Rust PQ message vectors 8/8 byte-identical, and CI runs contracts (pinned stellar-cli 30.0.1 wasm build) plus web typecheck and build on every push. Badge above.

### Every Stellar feature it uses

| Stellar feature | What Vaultline does with it | Where |
|---|---|---|
| **Soroban contract as the vault** | The vault contract holds the funds and enforces daily limit, holds, guardian cancel, lockdown and PQ authorization. The app cannot override it | `contracts/vault/src/lib.rs` |
| **Protocol 30 / CAP-87 `ml_dsa_65_verify`** | Verifies the 3,309-byte ML-DSA-65 signature against the stored 1,952-byte public key, inside the contract, context `VAULTLINE-v1` | `contracts/vault/src/lib.rs`, spike in `contracts/spike-mldsa/` |
| **Passkey smart account (secp256r1)** | smart-account-kit 0.11.1 over the OpenZeppelin smart account; the C-address is the vault owner and authorizes everyday actions with `require_auth()` | `web/lib/passkey.ts`, `docs/passkey-decision.md` |
| **Native XLM SAC** | Vault balance is native XLM held through the Stellar Asset Contract `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` | `contracts/vault/src/lib.rs`, `web/lib/config.ts` |
| **Contract TTL extension** | Every vault action bumps instance and hold-entry TTL by about 31 days, so the vault cannot be archived during judging | `bump_instance` in `contracts/vault/src/lib.rs` |
| **Contract events** | Deposit, spend, hold created/cancelled/executed, PQ withdraw, lockdown and settings changes emit events; the app activity feed reads them. `init` emits none, documented | events in `contracts/vault/src/lib.rs`, `getEvents` in `web/lib/vault.ts` |
| **Soroban RPC simulation** | Reads (`config`, `balance`, `spent_today`, holds), expected-rejection checks, and the no-keys verify script all simulate unsigned | `web/lib/vault.ts`, `scripts/verify.mjs` |
| **Horizon** | Proof transactions and wallet birth-record recovery are read back through Horizon history | `scripts/verify.mjs`, `/api/wallet-birth` |
| **Sponsor-paid fees** | A server sponsor account pays fees under a strict policy, so users need no XLM for gas and the sponsor can never move vault funds | `web/lib/server.ts`, `/api/submit` |
| **Friendbot** | Testnet funding for demo and sponsor accounts, testnet only | `web/app/api/friendbot/route.ts` |
| **Auth entries** | Owner and guardian authorization travels in Soroban auth entries; the pre-armed duress lockdown is a pre-signed auth entry bound to one call | `web/lib/vault.ts` (`armLockdown`, `fireLockdown`) |

### Measured

Real numbers only, from `deployments/testnet.json`,
`deployments/stress-100.json` and the test suites. Fees are the
recorded transaction fee fields; Horizon `fee_charged` can be lower.

| What | Measured |
|---|---|
| ML-DSA spike verify on testnet | **19,394 stroops** fee, **5,696 B** transaction, **3,108,348** CPU instructions; tampered signature and wrong context rejected |
| PQ withdraw 400 XLM, ML-DSA verified in contract | **22,355 stroops** fee, **3,944 B**, **3,840,465** CPU instructions |
| Guardian cancel of a robbery hold | **9,122 stroops** recorded fee in the demo run; **0.0009 XLM** average across the 100-wallet run |
| Cancel with vault key alone (`cancel_pq`) | **19,381 stroops** fee, **3,764 B**, **3,771,749** CPU instructions |
| Vault `init`, storing the 1,952-byte ML-DSA public key | **262,953,959 stroops** recorded fee in the current demo, including about 31 days of TTL rent; **0.148 XLM** average init fee in the 100-wallet run on the previous wasm, 66% of all fees there |
| 100-wallet scenario run | **100/100 passed**, 17 scenarios, **458** submitted transactions, **81** expected-failure simulations, **22.45 XLM** total fees, about 7 minutes at concurrency 8 |
| Average step fees, 100-wallet run | deploy **0.007 XLM**, deposit **0.058 XLM**, hold request **0.019 XLM**, spend **0.007 XLM**, ML-DSA operations about **0.0022 XLM** despite the 3,309-byte signature |
| Contract tests | **16/16** passing (`cargo test`) |
| PQ message vectors, JS and Rust byte-identical | **8/8** passing (`node --test scripts/pq-vectors.test.mjs`) |
| On-chain checks by `scripts/verify.mjs`, no keys | **43 passed, 0 failed** (2026-12-18) |
| 50-scenario adversarial run | **50/50 passed** after one fix (2026-12-21), sponsor/API 10, contract 12, PQ tampering 11, journey 7, parsing/source 10; see feedback section |
| Purpose stress test, races and concurrency | **12/14 cases passed live** (2026-12-23), 207 transactions, 12.78 XLM fees, submit-to-final p50 **4.84 s** / p95 **8.05 s**; contract invariants held in every race, two submission-path bugs found and fixed, see feedback section |
| Safe judge-impact pack e2e | **Passed** (2026-12-29) through the real UI on testnet: never-funded G recipient blocked, contract recipient spend landed, guardian countdown/cancel/cancelled state, daily limit 1,000 → 500 XLM, vault-key rotation, old key rejected, new key withdrew 600 XLM; `web/scripts/e2e-judge-pack.mjs` |
| Security regression, defensive | **41/43, then 43/43 after fixes** (2026-12-28); invalid-auth sponsor request went from **10 sponsor transactions / 101.3 s** to **1 transaction / 7.1 s**, PIN guessing from ~**396,825/sec** single-SHA-256 to ~**19/sec** PBKDF2 on the test machine; see feedback section |
| CI | contracts and web jobs green on every push, badge above |
| Demo video | **2:31**, 1920×1080, narrated, real testnet transactions, virtual-authenticator passkeys disclosed, [watch on YouTube](https://youtu.be/OBKGszrm-IY) |

Setup dominates cost and PQ operations are cheap: onboarding is the
expensive step, a guardian cancelling a robbery hold is effectively
free. Full fee breakdown in the 100-wallet section.

### Check it yourself in 90 seconds

1. Open **[vaultline.verdiktlabs.site](https://vaultline.verdiktlabs.site)** and tap **View the demo vault**: real chain data, read-only, labelled not your money. Or create your own passkey wallet and deploy your own vault; fees are sponsored, testnet only.
2. Open the proof transactions: [ML-DSA withdraw](https://stellar.expert/explorer/testnet/tx/57790266c6c4ed3f73e41ebb26e4544485dc88850b0124f49d695e61841d8908), [guardian cancel](https://stellar.expert/explorer/testnet/tx/a5c4ad6d64cf71ed5e0f6a5ac8c6b475e2803f6e5df7793d628b35ca5bbbb3ec), [cancel with vault key alone](https://stellar.expert/explorer/testnet/tx/3da53590cac42381a10e57455b15d5fe4911ec28fe3786883ecf3d957ec2e707). Demo vault contract: `CCZK7IJXP4ELSJFUQNFUKWLYQWJXEPCHCKYQXNEMWD7XA4Y2VOI2WVSN`.
3. Run the evidence check, no keys and nothing submitted:

```bash
npm install
node scripts/verify.mjs
```

It re-reads the deployment records, simulates `config()` / `balance()` / `spent_today()` on the demo vault, checks every proof transaction succeeded on Horizon, re-adds the 100-wallet results, and prints pass/fail counts.

### For the judges

Stellar Hacks: Full Orbit judging, mapped to where each score is earned.

| Judged on | Where to see it |
|---|---|
| **Working product, 30** | Live app at [vaultline.verdiktlabs.site](https://vaultline.verdiktlabs.site): create a passkey wallet, deploy a vault, spend under the limit, see a never-funded recipient blocked, force an over-limit hold, cancel it as guardian, change the daily limit or rotate the vault key in Settings with the off-phone key, release with the vault key, open the decoy with the duress PIN, rescue from a fresh device. Demo vault and proof transactions above; `node scripts/verify.mjs` re-checks them with no keys; 100/100 wallets across 17 scenarios in `deployments/stress-100.json` |
| **Innovation, 25** | ML-DSA-65 authorization verified inside Soroban via CAP-87, so big money is post-quantum today, not after a network upgrade. A contract-enforced daily limit plus cancellable holds turns robbery into a waiting game a guardian can stop. Pre-armed silent lockdown and a decoy wallet answer coercion without a fingerprint prompt. What only Vaultline does, above |
| **Market fit, 25** | Wallets today are one stolen phone or one forced unlock away from empty, and seed phrases are the thing users lose or get forced to reveal. Vaultline keeps everyday spending as easy as Face ID, moves the dangerous capability off the phone, and gives family or team guardians a cancel-only role that cannot steal. Threat scenarios in [`docs/threat-model.md`](docs/threat-model.md) |
| **Code quality, 20** | Contract tests 16/16, PQ message vectors pinned byte-identical in Rust and JS (8/8), CI green for contracts and web, security fixes each in their own commit, honest limitations, build findings, and a no-keys verify script. Repository map below |

### Threat scenarios, in one table

Full version with limits: [`docs/threat-model.md`](docs/threat-model.md).

| Scenario | Defence | Proof | Limit |
|---|---|---|---|
| Robbery, forced big send | Contract daily limit, over-limit becomes a cancellable hold | [guardian cancel](https://stellar.expert/explorer/testnet/tx/a5c4ad6d64cf71ed5e0f6a5ac8c6b475e2803f6e5df7793d628b35ca5bbbb3ec), 100-wallet boundary scenario | Daily limit can still be taken; an uncancelled hold executes |
| Coercion, forced unlock | Duress PIN decoy, pre-armed silent lockdown, Rescue does not leak the real vault | [lockdown](https://stellar.expert/explorer/testnet/tx/60c050b172bc7612b1354a265e4e00e54541c53b7550b8e3b30f7c48e54da6a0), duress e2e scripts | A determined attacker could suspect a decoy; PIN gate is per-tab |
| Lost phone, owner safe | Rescue with vault ID plus vault key, `cancel_pq` and `withdraw_pq` | [cancel_pq](https://stellar.expert/explorer/testnet/tx/3da53590cac42381a10e57455b15d5fe4911ec28fe3786883ecf3d957ec2e707), [PQ withdraw](https://stellar.expert/explorer/testnet/tx/57790266c6c4ed3f73e41ebb26e4544485dc88850b0124f49d695e61841d8908) | Lose phone and vault key together and over-limit funds are stuck |
| Quantum computer, later | ML-DSA-65 verified in contract, nonce-bound, replay-proof | [spike verify](https://stellar.expert/explorer/testnet/tx/957b875ca0fd4ee3c7a7e5ebf0f57bf26956811e86f9e78bed9abe3d80b1a479), PQ rejection scenarios | Fee envelope is still Ed25519; passkey daily path is secp256r1 |
| Guardian abuse | Guardians can only cancel, never move funds; watch link confers no power | non-guardian cancel and guardian replay rejected in the 100-wallet run | A guardian can grief by cancelling legitimate holds |
| Sponsor drain | Sponsor policy: allowed vault calls only, no source-account auth, fee cap, 403 otherwise | `web/lib/server.ts`, `scripts/probe-sponsor.mjs`, live probe rejected | Sponsor is a hot fee key; leaking it wastes fees, cannot move vault funds |

### Repository map

| Path | What is there |
|---|---|
| `contracts/vault/` | The vault contract and its 16 tests |
| `contracts/spike-mldsa/` | Day-1 CAP-87 spike, kept as evidence |
| `web/` | Next.js PWA: landing, onboard, send, holds, guardian, decoy, rescue, settings, sponsor API routes |
| `scripts/verify.mjs` | No-keys evidence check, 43 checks |
| `scripts/stress-100.mjs` | 100-wallet scenario harness |
| `scripts/scenarios-50.mjs` | 50-scenario adversarial feedback harness (2026-12-21) |
| `scripts/stress-purpose.mjs` | Purpose stress harness, concurrency and races (2026-12-23) |
| `scripts/security-regression.mjs` | Defensive security regression harness (2026-12-28) |
| `web/scripts/e2e-judge-pack.mjs` | Targeted UI e2e for recipient blocking, guardian watch, limit change, and key rotation (2026-12-29) |
| `docs/dorahacks-description-refresh-draft.md` | Draft submission-description refresh, not applied without owner approval |
| `scripts/demo.mjs`, `scripts/spike.mjs` | Testnet demo and spike runners |
| `deployments/` | `testnet.json`, `passkey-hello.json`, `stress-100.json`, `scenarios-50.json`, `stress-purpose.json`, `security-regression.json`, every contract ID and hash |
| `test-vectors/pq_msg.json` | PQ signed-message format pinned for Rust and JS |
| `docs/threat-model.md` | Scenarios, defences, proofs, limits |
| `docs/passkey-decision.md` | Why smart-account-kit, and what was proven how |


## The three problems

1. **Robbery / coercion.** A phone alone can never move more than the
   daily limit, raise the limit, remove guardians, or shorten the hold.
   Over-limit payments wait out a hold that a guardian can cancel.
2. **Quantum computers.** Over-limit authorization is an ML-DSA-65
   signature (FIPS 204) verified inside the Soroban contract with the
   Protocol 30 / CAP-87 host function — not Ed25519.
3. **Seed phrases.** Everyday spending is a passkey smart wallet
   (secp256r1, native on Soroban). No seed phrase to lose or be forced
   to reveal. (Proven with a software authenticator and a real phone
   passkey wallet on the production domain; see
   `docs/passkey-decision.md`.)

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
| `cancel_pq(hold_id, nonce, sig)` | ML-DSA sig | Cancel a pending hold with the vault key alone (lost-phone rescue) |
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
3 end_lockdown, 4 set_guardians, 5 set_daily_limit, 6 rotate_pq_key,
7 cancel (`cancel_pq`: stop a pending hold with the vault key alone,
used by the `/app/rescue` page when the phone is lost).
Nonces are strictly sequential (`pq_nonce`), so replay fails.

## Testnet proof

Current testnet deployment, redeployed 2026-12-17 with `cancel_pq` and
~31-day TTL bumps on every vault action (also in
`deployments/testnet.json`). Previous wasm
`87daf667ea6e2b95aa85aaa797a1683ff47d286a1f01bd20cc28e879d625f6c1`
(demo vault `CABDDLMMOBAW56OC3L2VRFUQ4UZDAT743BHOD2CPRWUPDACYP2JOVVAS`)
still works through the sponsor via `ALLOWED_VAULT_WASM_HASHES`, and its
TTL was extended on 2026-12-17 so it stays live through judging:

| Item | Value |
|---|---|
| Spike contract | `CCP2VIIPFTETJ2SA25YS6BNZD62JQCQ4U37HWK23P5OKYOGRCTXF5MLK` |
| Spike ML-DSA verify tx | [957b875ca0fd…](https://stellar.expert/explorer/testnet/tx/957b875ca0fd4ee3c7a7e5ebf0f57bf26956811e86f9e78bed9abe3d80b1a479) — fee 19394 stroops, 5696 B tx, 3,108,348 CPU instructions |
| Vault contract (demo) | `CCZK7IJXP4ELSJFUQNFUKWLYQWJXEPCHCKYQXNEMWD7XA4Y2VOI2WVSN` |
| Vault wasm hash | `26df3b80f01feae115d5b5d2ca2a5136405a1da8cbc560dbf3a747d89816222f` |
| Vault deploy tx | [de9237900070…](https://stellar.expert/explorer/testnet/tx/de92379000704c89b8677434bf128f698a37b7734df18e6447969c1febdf8a3f) |
| Init | [6b891a8dba2e…](https://stellar.expert/explorer/testnet/tx/6b891a8dba2e0cc95b2c58b7c94758dff4fc100e9580ab80dd3a5e9b5707ef2f) — fee 262953959 stroops (includes ~31-day TTL rent for instance + wasm code) |
| Deposit 1,000 XLM | [54a0aa09678c…](https://stellar.expert/explorer/testnet/tx/54a0aa09678cf4c587695584ddf0f3e99944570f06ac35f26371906b39cdc415) — fee 588256 stroops |
| Spend 15 XLM | [6c9742adfc9a…](https://stellar.expert/explorer/testnet/tx/6c9742adfc9ad542d664b032c98cd5cd20b712a20f60fd42f0c067089975ce34) — fee 279337 stroops |
| Hold created (400 XLM) | [21c7bd9c9866…](https://stellar.expert/explorer/testnet/tx/21c7bd9c9866aab1e47e01b08ce7a26a99a1599eb30e2856194c373bef725d18) — fee 797506 stroops |
| Guardian cancel | [a5c4ad6d64cf…](https://stellar.expert/explorer/testnet/tx/a5c4ad6d64cf71ed5e0f6a5ac8c6b475e2803f6e5df7793d628b35ca5bbbb3ec) — fee 9122 stroops |
| Cancel with vault key (`cancel_pq`, no phone/guardian) | [3da53590cac4…](https://stellar.expert/explorer/testnet/tx/3da53590cac42381a10e57455b15d5fe4911ec28fe3786883ecf3d957ec2e707) — fee 19381 stroops |
| PQ withdraw 400 XLM (ML-DSA on-chain) | [57790266c6c4…](https://stellar.expert/explorer/testnet/tx/57790266c6c4ed3f73e41ebb26e4544485dc88850b0124f49d695e61841d8908) — fee 22355 stroops |
| Lockdown | [60c050b172bc…](https://stellar.expert/explorer/testnet/tx/60c050b172bc7612b1354a265e4e00e54541c53b7550b8e3b30f7c48e54da6a0) — fee 9395 stroops |
| End lockdown (PQ) | [7bdee181e980…](https://stellar.expert/explorer/testnet/tx/7bdee181e980dd2cd5824d82fa7349080f3ebcf3a8ac4d1ad40ab19097198028) — fee 17411 stroops |
| Hold executed after 120s | [4c01fb2f53eb…](https://stellar.expert/explorer/testnet/tx/4c01fb2f53eb3f368ca1bcacd75b0d59a2074fe1da33189dce38e1b2c09e38b9) — fee 13102 stroops |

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
from the previous wasm hash `87daf667…f6c1` (the run predates the
2026-12-17 `cancel_pq`/TTL redeploy above), inited it with its own ML-DSA vault key,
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
over. `cargo test` passes 16/16 alongside this.


## 50-scenario adversarial feedback (2026-12-21)

Fifty new scenarios beyond the 100-wallet matrix, aimed at the seams:
sponsor policy attacks, contract edge amounts, PQ message tampering
field by field, live journey and copy claims, and parsing/source
invariants. Synthetic testnet accounts only, no real funds. Live
sponsor probes were rejection-only and never moved sponsor funds.
Contract and PQ cases ran against a fresh throwaway vault
`CB2OT43KGDRH6IINQ4FQLQ6LJAFT7IKLQMDB35RCUNRNPMU4MLSGKEMP`, mostly by
simulation, which is how a wallet discovers a rejection before paying
a fee. Reproduce with `node scripts/scenarios-50.mjs`; full
expected-vs-actual records are in `deployments/scenarios-50.json`.

| Category | Scenarios | Passed | What it covered |
|---|---:|---:|---|
| Sponsor / API policy | 10 | 10 | SAC drain from sponsor, non-vault and unknown contract invokes, SAC approve and wrong arg count, RPC proxy method allowlist, friendbot and relayer guards |
| Contract edges | 12 | 12 | Re-init, zero and negative amounts, i128-max spend, nonexistent holds, lockdown bounds, stranger/guardian auth entries naming the owner |
| PQ tampering | 11 | 11 | Signatures bound to other vault, other network, amount +1 stroop, future nonce, release-as-cancel, guardian-set and rotate-key extra-hash replay, duplicate and excess guardians, zero limit, over-balance withdraw leaving the nonce unconsumed |
| Live journey / copy | 7 | 7 | Landing testnet label, no stealth claim, sample labelled, rescue and app routes, unknown route 404, API config exposes no secret |
| Parsing / source invariants | 10 | 10 | Vault-key import guards, amount conversion, PIN idle and duress confinement, rescue prefill guard, sponsor final-auth recheck, no emoji icons, sample-name migration |

**Result: 50/50 passed on the final run, after one real bug was found
and fixed.**

Findings, honestly:

1. **Amount conversion used float rounding, fixed.**
   `xlmToStroops` was `Math.round(Number(xlm) * 1e7)`, so sub-stroop
   inputs and very large amounts could round silently instead of being
   rejected. It is now exact decimal parsing in `web/lib/format.ts`:
   negatives, non-numeric input and more than 7 decimal places throw.
   The first scenario run failed this check; after the fix the suite
   passes 50/50, and web typecheck and build pass.
2. **The sponsor policy held every drain shape tried.** Transfer from
   the sponsor, approve, malformed transfer, spike-contract invoke and
   unknown-contract invoke all returned 403 with the policy reason. The
   RPC proxy still refuses `sendTransaction`, so it is not a free relay.
3. **PQ binding is field-complete.** Changing vault, network, amount,
   action tag, guardian set or rotated key under a valid signature all
   trapped in ML-DSA verification. A valid over-balance withdraw was
   rejected by the token contract and, because the trap rolls back,
   the PQ nonce was not consumed, so the owner can retry smaller with
   the same nonce.
4. **Guardians still cannot spend or lock.** Simulation auth entries
   for spend and lockdown name the owner, never the guardian.
5. **Known limit surfaced while setting up, fixed 2026-12-29:** a
   native-SAC transfer to a never-funded G-address fails inside the
   token contract. The app now checks recipient existence before spend,
   hold, vault-key send, decoy send, and rescue, blocks never-funded
   G-accounts with an explanation, and does not falsely block contract
   recipients. Proven in `web/scripts/e2e-judge-pack.mjs`.


## Purpose stress test (feedback, 2026-12-23)

The earlier runs proved each mechanism once. This run asked whether
Vaultline still works for what it is built for when everything happens
at once: a stolen phone hammering spends, a guardian racing a robber's
matured hold, a captured vault-key signature replayed in parallel, a
lockdown landing mid-attack, many users onboarding through one fee
sponsor. Fourteen cases, races pre-built against identical state and
fired concurrently with distinct fee payers, invariants read back on
chain afterwards. Synthetic testnet accounts only, no real funds; live
sponsor probes stayed under its rate limit and the drain probe was
rejection-only. Reproduce with `node scripts/stress-purpose.mjs`; full
records, including the two failures and their diagnoses, are in
`deployments/stress-purpose.json`.

**Measured:** 207 submitted transactions, 12.78 XLM total testnet fees,
submit-to-final latency p50 4.84 s and p95 8.05 s across 181 timed
transactions. Live site returned 200 before and after, and
`scripts/verify.mjs` still passed 43/43.

| Case | Race | Result |
|---|---|---|
| C1 | 20 concurrent 1-XLM spends against a 10-XLM daily limit | Exactly 10 landed, spent exactly 10, balance conserved |
| C2 | 10 concurrent 0.5-XLM spends, limit exactly 5, then +1 stroop | Exact limit allowed, 1 stroop over rejected |
| C3 | Matured hold, execute vs guardian cancel, 3 rounds | Exactly one winner each round, both outcomes seen, balance always matched hold status |
| C4 / C5 | 6 concurrent executes, 6 concurrent guardian cancels, one hold | Exactly 1 succeeded each, paid or cancelled once, never twice |
| C6 | Same signed `withdraw_pq` submitted 6 times concurrently | 1 succeeded, PQ nonce moved 0 to 1 exactly once |
| C7 | PQ withdraw 8 vs matured hold execute 8, balance 10 | One winner, balance 2, nonce moved only when the PQ path won |
| C8 | Lockdown racing 8 spends and 4 hold requests | **Failed live, see finding 2** |
| C9 | Guardian cancels 10 holds concurrently | 10/10 cancelled, 7.5 s wall |
| C10 | 12 vaults onboard in parallel, deploy, init, deposit, hold, cancel | 12/12, 27.7 vaults per minute, no cross-vault interference |
| C11 | Hold expiry boundary | Execute 2 s early rejected, executable 2.8 s after `unlock_at`, ledger-time lag, no early release |
| C12 | Rescue, 3 pending holds then withdraw all, key alone | All holds cancelled, vault emptied, about 21 s |
| C13 | 100 live `/api/rpc` reads at concurrency 20 | 100/100, 20.5 requests per second, no rate limiting |
| C14 | 7 concurrent sponsored deposits through the live site, drain probe, pre-armed lockdown | **Failed live, see finding 1** |

**Result: 12/14 cases passed live. The contract invariants held in
every race. Both failures were in the submission path, and both are
fixed.**

Findings, honestly:

1. **Critical, live: the fee sponsor collapsed under concurrency,
   fixed.** Seven concurrent sponsored deposits against the live site,
   only 1 of 7 landed. The sponsor is one account and submissions were
   not serialized, so concurrent requests built on the same sequence
   number, hit sequence contention, then polled hashes that would
   never land for about 92 seconds before returning 502. Any burst of
   simultaneous users hit this, and a duress lockdown fired during a
   burst could have been delayed or lost, which is the one transaction
   that must never be lost. The fix in `web/lib/server.ts` serializes
   sponsored submissions through an in-process queue and retries with
   a fresh account read and re-simulation on sequence contention.
   Local regression after the fix: 7/7 deposits landed in 37.4 s
   serialized, drain probe still 403, pre-armed lockdown fired in
   4.6 s. The live rerun then taught the next lesson: serverless
   instances each hold their own queue, so cross-instance contention
   still dropped transactions that polled the full 90 s, 4/7 live.
   The sponsor now also detects a dropped envelope, sponsor sequence
   moved past ours while our hash stays not-found, and retries with a
   fresh sequence, 6/7 live; the last failure was `tx_bad_seq` not
   matching the retry pattern, fixed, and the final live rerun landed
   **7/7 in 42.1 s**, drain probe 403, pre-armed lockdown 4.32 s.
   Serialized means a burst queues at roughly one transaction
   per ledger instead of failing; that is the honest throughput of a
   single sponsor account, and a production deployment would shard
   sponsors or use a relayer.
2. **Lockdown could fail under concurrent vault writes, fixed.**
   Lockdown racing 8 spends and 4 hold requests failed on chain in 2
   of 3 runs, all 8 spends landed, `lockdown_until` stayed 0.
   Diagnosis from the diagnostic events: racing hold requests grew
   instance storage after the lockdown transaction was simulated, so
   its resource budget was stale by the time it landed, write bytes
   2,732 against 2,632 simulated. The contract logic was never wrong;
   submission freshness was. Two fixes: the sponsor now retries a
   FAILED submission with re-simulation, which is safe because an
   authorization nonce is only consumed on success and a genuinely
   invalid call fails simulation on retry and surfaces that error; and
   `fireLockdown` in `web/lib/vault.ts` retries the pre-armed submit
   3 times before clearing the arm and falling through to a
   fingerprint prompt. In the real app the sponsor already
   re-simulates at fire time, which narrows this window; the retries
   close it.
3. **What the races proved.** The daily limit is a contract invariant,
   not a UI suggestion: parallelism cannot spend past it, to the
   stroop. A hold pays at most once and cancels at most once however
   many parties race it, and execute-versus-cancel always resolves to
   exactly one outcome with the balance to match. A captured PQ
   signature is worth exactly one withdrawal however many copies are
   submitted at once. Money was conserved in every case, checked from
   chain state after the dust settled, not from client claims.
4. **Timing is ledger-bound, stated plainly.** Guardian response,
   rescue and lockdown all complete in seconds, dominated by the
   roughly 5-second ledger close, p50 4.84 s submit-to-final. A
   guardian has the full hold window, 24 hours in production, so
   seconds of latency are not the binding constraint; the sponsor
   queue in finding 1 is the part that had to be fixed so those
   seconds never become a silent 92-second failure.

## Security regression feedback (2026-12-28)

A defensive regression run against Vaultline's own synthetic testnet
vault and live sponsor endpoint: daily-limit boundaries, hold timing,
guardian cancel-only, vault-key-only settings, PQ binding and replay,
lockdown behaviour, sponsor policy, PIN gate, duress confinement and
rescue prefill. Reproduce with `node scripts/security-regression.mjs`;
full expected-versus-actual records are in
`deployments/security-regression.json`. Synthetic testnet accounts
only, no real funds.

**First run: 41/43 passed. The contract protections held everywhere.
Both findings were around the contract, both are fixed, and the rerun
passed 43/43.**

1. **High: invalid authorization was retried at sponsor expense,
   fixed.** Simulation does not verify signatures, so a vault spend
   with no valid owner signature simulated cleanly, landed FAILED, and
   the sponsor's FAILED-retry loop resubmitted it 10 times: 10 sponsor
   transactions, 0.011164 XLM in fees, and the serialized sponsor
   queue occupied for 101.3 seconds, delaying legitimate actions
   including a possible duress lockdown. The sponsor now classifies
   FAILED diagnostic events: only footprint/resource-budget failures
   (the concurrent-write class from the purpose stress test) are
   retried, capped at 2 retries with re-simulation; authorization,
   contract and unknown failures surface immediately. Live rerun: the
   same invalid-auth request consumed exactly **1 sponsor transaction
   and returned in 7.1 seconds**. Legitimate load still works: 7
   concurrent sponsored deposits landed **7/7 in 41.5 seconds**,
   drain probe still 403, pre-armed lockdown fired in **4.29
   seconds** and locked the vault.
2. **Medium: PIN hashes were fast and attempts unthrottled, fixed.**
   PINs were salted single-round SHA-256 with no lockout, measured at
   roughly 396,825 candidates per second on the test machine, so an
   extracted `localStorage` would reveal which PIN was real and which
   was duress almost instantly. New PIN records use
   PBKDF2-HMAC-SHA-256 at 210,000 iterations, measured at roughly
   **19 candidates per second** on the same machine, and wrong
   attempts now trigger a persisted progressive lockout: 3 free, then
   5 seconds doubling to a 5-minute cap, reset on success. Existing
   devices migrate automatically: a legacy hash verifies once and is
   rewritten as PBKDF2 on successful unlock, no PIN reset needed, and
   the correct duress PIN still opens the decoy with no added delay
   beyond the KDF check. The PIN-gate e2e now asserts PBKDF2 storage,
   the wrong-PIN lockout, legacy migration, duress confinement and
   the on-chain lockdown, all passing.

Honest limits remain: a 4-digit PIN is still a small space, PBKDF2
slows offline guessing by about four orders of magnitude rather than
making it impossible, and the lockout lives in device storage an
attacker with full device control could clear. The PIN layer protects
the decoy distinction; vault funds remain protected by the passkey
daily limit and the off-phone ML-DSA vault key.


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
`/app/lock`, `/app/decoy` (plus decoy send/receive/settings), `/app/rescue`. Amounts are native XLM shown in dollars at a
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

Checks: `node scripts/verify.mjs` (no-keys evidence check, 43 checks), `node web/scripts/check-chain.mjs` (live reads + PQ message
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

The live site went up by direct Vercel upload before the GitHub repo existed; code then went to GitHub in small text batches, and `ci.yml` plus the PNGs go through the web UI. First CI run also showed soroban-sdk 30 needs stellar-cli v30+ to build wasm, so CI installs the pinned CLI.

## Security fixes before submission

A pre-submission review found and fixed, each with its own commit: the sponsor endpoint would sign arbitrary host functions, so it now only sponsors Vaultline vault calls, allowed wasm deploys, and non-sponsor token transfers, rejects source-account authorizations, caps the resource fee, and returns 403 otherwise (Fix 1, plus the `release_pq` message fix in Fix 1b). The PIN gate now covers every `/app` route per tab, with a working decoy send/receive/settings and no route back to the real app in a duress tab (Fix 2). The contract got ~31-day TTL bumps on every action so it cannot be archived during judging, and `cancel_pq` (action tag 7) plus a `/app/rescue` page so the owner can cancel a robbery hold and withdraw everything with the vault key alone, no phone or guardian needed (Fix 3).

## Limitations, stated honestly

- **Testnet only, not audited.** Do not use with real funds.
- **Guardian notifications are not built.** No push, email, or messaging alerts; a guardian sees a hold or lockdown only when they open their watch link.
- **The PIN gate is per-tab.** Unlock state lives in `sessionStorage`: closing the tab re-locks, 10 minutes idle re-locks, and over 60 seconds in the background re-locks. A duress tab can only reach the decoy screens.
- **Duress lockdown is pre-armed in Settings.** The owner pre-signs the `lockdown(72h)` authorization while setting PINs, so the duress PIN submits it with no fingerprint prompt to dismiss (signing at duress time failed silently in the 2026-12-17 demo recording when the prompt was never approved, and the vault stayed unlocked). The pre-signed entry is single-use, bound to that one call, and expires after about a month; Settings shows when to re-arm. Extracted from the device it can only lock the vault, which the vault key lifts. Devices that set PINs before this change must tap "Arm silent lockdown" in Settings once; until then the old live-signing fallback applies.
- The transaction envelope is still Ed25519-signed by whichever account
  pays the fee, because the network itself is not post-quantum yet.
  What is post-quantum is the authorization to move vault funds above
  the daily limit.
- The duress PIN is a mitigation, not a guarantee: a determined
  attacker who knows the app could suspect a decoy. PINs are stored as
  PBKDF2 slow hashes on the device only, with a persisted
  progressive lockout after wrong attempts. The silent lockdown is pre-signed in
  Settings (above), so no passkey prompt appears at duress time. The decoy shows a real small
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



## License

MIT. See [LICENSE](LICENSE).
