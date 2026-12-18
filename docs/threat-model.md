# Vaultline threat model

What Vaultline defends against, what proves it, and where the defence
stops. Testnet only, not audited, no real funds. Every proof link is a
Stellar testnet transaction; `node scripts/verify.mjs` re-checks the
recorded proof set with no keys.

## Assets and keys

| Asset | Where it lives | What it can do |
|---|---|---|
| Vault funds (native XLM via the SAC) | The vault contract itself | Moved only by the rules below |
| Passkey smart wallet (owner) | The phone, secp256r1 via smart-account-kit / OpenZeppelin smart account | Spend up to the daily limit, request holds, cancel holds, lock down |
| ML-DSA-65 vault key | Off the phone, QR / file / paste string, seed never stored by the app | Instant over-limit withdrawal, release or cancel holds, end lockdown, change guardians, daily limit and the PQ key itself |
| Guardians (up to 3 addresses) | Their own wallets | Cancel pending holds. Nothing else, ever |
| Sponsor account | Server environment only | Pays transaction fees under a strict policy. Cannot move vault funds |
| PINs | Salted hashes on the device | Open the app, or open the decoy and fire the pre-armed lockdown |

The load-bearing rule: **the phone alone can never move more than the
daily limit, raise the limit, remove guardians, or shorten the hold.**
`hold_secs` cannot be shortened at all after `init`, by anyone.

## Scenarios

### Robbery: "send everything, now"

The attacker has the unlocked phone and the owner. A send above the
daily limit cannot settle instantly: it becomes an on-chain hold
(24 hours in production, 2 minutes in the demo) that the owner, a
guardian, or the vault key can cancel before it executes. The daily
limit itself is enforced by the vault contract, not the app, and the
boundary held at stroop precision across 100 independent vaults
(exact limit spends, limit plus one stroop is rejected).

Proof: hold created
[21c7bd9c…](https://stellar.expert/explorer/testnet/tx/21c7bd9c9866aab1e47e01b08ce7a26a99a1599eb30e2856194c373bef725d18),
guardian cancel
[a5c4ad6d…](https://stellar.expert/explorer/testnet/tx/a5c4ad6d64cf71ed5e0f6a5ac8c6b475e2803f6e5df7793d628b35ca5bbbb3ec),
100-wallet boundary scenario in `deployments/stress-100.json`.

Limit: the attacker can still take up to the daily limit, and a hold
nobody cancels executes after the wait. Guardians get no push
notification; they must open their watch link.

### Coercion: "unlock the app"

The duress PIN opens a decoy wallet with a real small balance, no
vault and no guardians, confined to decoy screens for that tab. At
the same time it submits a lockdown authorization that was pre-signed
in Settings while the owner was safe, so no fingerprint prompt
appears in front of the robber. Lockdown blocks spend, request and
execute; only the vault key ends it early. The Rescue page does not
pre-fill the real vault ID on a locked device or in a duress session,
so the decoy cannot be bypassed through it.

Proof: lockdown
[60c050b1…](https://stellar.expert/explorer/testnet/tx/60c050b172bc7612b1354a265e4e00e54541c53b7550b8e3b30f7c48e54da6a0),
end lockdown with the vault key
[7bdee181…](https://stellar.expert/explorer/testnet/tx/7bdee181e980dd2cd5824d82fa7349080f3ebcf3a8ac4d1ad40ab19097198028),
duress and PIN-gate end-to-end scripts in `web/scripts/`.

Limits: a determined attacker who knows the app could suspect a
decoy; this is a mitigation, not a guarantee. The pre-signed lockdown
entry lives in device storage, is single-use, bound to that one call,
and expires after about a month; extracted, it can only lock the
vault. Devices that set PINs before pre-arming shipped must tap
"Arm silent lockdown" in Settings once. The PIN gate is per-tab.

### Lost or stolen phone, owner safe

The owner needs no phone and no guardian: `/app/rescue` on any device
takes the vault ID plus the vault key, cancels pending holds with
`cancel_pq`, and withdraws everything to a safe address with
`withdraw_pq`, both authorized by ML-DSA alone.

Proof: cancel with vault key alone
[3da53590…](https://stellar.expert/explorer/testnet/tx/3da53590cac42381a10e57455b15d5fe4911ec28fe3786883ecf3d957ec2e707),
PQ withdraw
[57790266…](https://stellar.expert/explorer/testnet/tx/57790266c6c4ed3f73e41ebb26e4544485dc88850b0124f49d695e61841d8908).

Limit: rescue needs the vault ID saved with the vault key. Lose both
the phone and the vault key and the over-limit funds are stuck behind
holds nobody can cancel except guardians, who cannot withdraw.

### Quantum computer, later

Over-limit authorization is an ML-DSA-65 signature (FIPS 204)
verified inside the Soroban contract with the Protocol 30 / CAP-87
host function, bound to the network, vault, action, sequential nonce,
recipient, amount and hold, with an `extra_hash` binding guardian-set
and key-rotation values so signatures cannot be replayed with
different values. Wrong key, replayed nonce and wrong recipient were
all rejected across the 100-wallet run.

Proof: spike verify
[957b875c…](https://stellar.expert/explorer/testnet/tx/957b875ca0fd4ee3c7a7e5ebf0f57bf26956811e86f9e78bed9abe3d80b1a479)
(tampered signature and wrong context rejected, recorded in
`deployments/testnet.json`), PQ withdraw above.

Limits: the transaction envelope is still Ed25519-signed by whichever
account pays the fee, because the network itself is not post-quantum
yet. What is post-quantum is the authorization to move vault funds
above the daily limit. The passkey owner path is secp256r1, so daily
spending is not post-quantum; the vault key is the quantum-safe path
and can also rotate itself.

### Guardian abuse

A guardian can only cancel pending holds. They cannot move funds,
raise limits, or change settings, and a non-guardian cancel is
rejected. The watch link is read-only public chain data and confers
no power; only an address added on-chain by a vault-key signature can
cancel.

Proof: guardian cancel above; non-guardian cancel rejected and
set-guardians replay rejected in the 100-wallet run.

Limit: a malicious or coerced guardian can grief by cancelling
legitimate holds. The owner can still release instantly with the
vault key, and remove the guardian with the vault key.

### Sponsor drain

The fee sponsor signs only what policy allows: Vaultline vault calls
on allowed wasm hashes, allowed contract deploys, and token transfers
that do not come from the sponsor. Source-account authorizations are
rejected, the resource fee is capped, and anything else returns 403.
A live probe that tries to make the sponsor send funds is rejected
with "The sponsor cannot send funds".

Proof: policy in `web/lib/server.ts`, probe in
`scripts/probe-sponsor.mjs`, security-fixes section of the README.

Limit: the sponsor is a hot server key for fees. If it leaked, an
attacker could waste its testnet balance on allowed calls; they still
could not move vault funds, which need owner, guardian or ML-DSA
authorization the sponsor does not hold.

## Out of scope, stated plainly

- Private receive via ML-KEM stealth addresses is not shipped and is
  not claimed.
- Guardian notifications (push, email, messaging) are not built.
- Mainnet, real funds, and any audit claim: none. Testnet only.
- `request()` does not check the vault balance; an unfunded hold
  fails only at execute. The web app blocks over-balance amounts.
- `init` emits no event; read `config()` and verify it before
  depositing into a vault you did not deploy.
