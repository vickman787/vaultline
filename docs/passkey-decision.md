# Passkey decision (checkpoint, 2026-12-16)

## Decision

**smart-account-kit 0.11.1** (OpenZeppelin smart account) for the everyday
passkey wallet, with a **server-side sponsor account** as the default fee
route and the OpenZeppelin Relayer Channels proxy kept as an optional path.
A clearly labelled testnet demo G-account mode exists for desktop judges
without a passkey; it is never presented as Face ID.

## Why not passkey-kit 0.20.1

| Criterion | smart-account-kit 0.11.1 | passkey-kit 0.20.1 |
|---|---|---|
| Account contract | OpenZeppelin `stellar-contracts` smart account (separate audit scope; kit itself unaudited) | Own smart-wallet contract, explicitly unaudited, "legacy precursor" note pointing new projects to smart-account-kit |
| Stellar docs | Guestbook tutorial is built on it | Listed, with the unaudited warning |
| SDK | `@stellar/stellar-sdk ^17.4.0` (current; single deduped copy verified) | Peer `^16.3.0` (older major; would split the app from current SDK) |
| Maintenance | Updated 2026-12-09 | Updated 2026-11-27, still maintained |
| Auth model | Context rules + auth digest; Default rule 0 matches vault calls | Flat signer map |
| Fee route | Relayer `{func, auth}` payload, or submit it yourself | PasskeyServer + relayer |

Both can be a vault `owner` C-address and authorize `require_auth` calls,
and both support guardian C-addresses. The deciding factors were the
audited account contract underneath, the official tutorial path, and not
pinning the whole app to SDK 16.

## Fee route

Default: **sponsor account** (`SPONSOR_SECRET`, server env only). The
browser signs auth entries (passkey or demo key); `/api/submit` wraps the
host function in a sponsor-sourced transaction and pays the fee. Judges can
reproduce this from the README with a friendbot-funded testnet account, no
third-party key needed. The sponsor holds no user funds and cannot
authorize vault actions.

Optional: **OZ Relayer Channels** via `/api/send` when `RELAYER_API_KEY` is
set (generate at https://channels.openzeppelin.com/testnet/gen; the key
stays server-side). Generating a testnet key works without a human step,
but the sponsor route is the default because it has no external dependency.

## What is proven (testnet, 2026-12-16)

`web/scripts/passkey-hello.mjs` injects a software P-256 authenticator via
the kit's `webAuthn` test hook and runs the full pipeline with **no human
biometric**: create smart account → deploy vault → `init` → friendbot the
C-address → `deposit` → `spend` → `request` → `cancel`, every owner auth
entry signed through `kit.signAuthEntry`. Results in
`deployments/passkey-hello.json`:

- Smart account `CD4XPMLI4MNRGIJIWVBFFN2UNSCDGQHPMM6ZVA5JAXRNUTSQSBO4NBE5`
- Vault `CAH5Y624AWU4GH3QPHNDFNRCB32G7JNPRJNLZ6B6FOCLDO2ZIZ6LMTQC`
  (owner = smart account, balance 485 XLM after spend, hold 0 cancelled)
- `connectWallet({fresh:true})` verified a fresh assertion, birth
  transaction, and live rule-0 signer on every run.

Findings baked into the app: `contextRuleIds` needs one rule id **per auth
context** in the invocation tree (deposit has two; flat `[0]` traps with
contract error #3014), and after submitting a deploy payload ourselves the
stored credential must be reconciled (`kit.credentials.sync`) before
connecting.

## What is NOT proven yet

- A real Face ID / fingerprint platform ceremony (attestation, resident
  key, user-verification semantics on a phone). Only byte-shaped software
  WebAuthn responses have run. **This needs the user's phone.**
- RP ID / origin on the production domain; everything so far is
  `localhost`.
- Fresh-device connect with empty local storage (indexer discovery worked;
  the full schema-2 → birth-verify → assertion path has not run).
- Guardian cancel and lockdown signed by a passkey guardian/owner in the
  app (owner cancel is proven; the guardian path uses the same pipeline).
- The OZ Relayer service itself (sponsor simulated its `{func, auth}`
  submission shape).

## Configuration used

- Account wasm `c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1`
  (stellar-accounts v0.8.0), legacy `1b5f4534…` also accepted
- WebAuthn verifier `CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F`
- Ed25519 verifier `CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4`
- Source: smart-account-kit `demo/.env.example`, checked 2026-12-16
