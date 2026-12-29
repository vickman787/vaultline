# DoraHacks description refresh draft — NOT APPLIED

Status: draft for Vickman's approval only. The submitted build page was not edited while preparing this file.

## Proposed description

**Vaultline is a Stellar testnet wallet that survives robbery, coercion, and future quantum computers. Your phone can spend a little. It can never, on its own, empty the vault.**

Live: https://vaultline.verdiktlabs.site  
GitHub: https://github.com/vickman787/vaultline  
Demo video: https://youtu.be/OBKGszrm-IY

Who it is built for: people who keep meaningful money on a phone and face robbery, coercion, or phone loss, everyday crypto holders, traders, freelancers, and families who need daily spending without the phone alone being able to empty the vault, and the guardians who help protect them.

### How it works

- A passkey smart account handles small daily spending.
- The daily limit is enforced by the Soroban vault contract, not just the app.
- Over-limit payments either wait out a cancellable on-chain hold (24 hours in production, 2 minutes in the demo) or need an ML-DSA-65 vault key kept away from the phone.
- The ML-DSA-65 signature is verified inside the contract through Stellar Protocol 30 / CAP-87 and is bound to the network, vault, action, sequential nonce, recipient, amount, and hold.
- Guardians can cancel held transfers and can never move funds. The guardian watch view shows live countdowns, lockdown state, and settled hold outcomes. It does not send notifications.
- A duress PIN opens a decoy wallet while a pre-armed lockdown authorization locks the real vault silently, with no fingerprint prompt in front of a robber.
- If the phone is lost, the vault ID plus the off-phone vault key can cancel pending holds and rescue the full balance from another device.
- Settings changes that matter — guardians, daily limit, and vault-key rotation — require the off-phone ML-DSA key. Rotation saves the replacement key first; the old key stops working when rotation lands.
- Never-funded G-account recipients are checked and blocked before signing, with an explanation. Contract recipients are not falsely blocked.

### Proof

- Demo vault: `CCZK7IJXP4ELSJFUQNFUKWLYQWJXEPCHCKYQXNEMWD7XA4Y2VOI2WVSN`
- ML-DSA withdrawal: https://stellar.expert/explorer/testnet/tx/57790266c6c4ed3f73e41ebb26e4544485dc88850b0124f49d695e61841d8908
- Guardian cancel: https://stellar.expert/explorer/testnet/tx/a5c4ad6d64cf71ed5e0f6a5ac8c6b475e2803f6e5df7793d628b35ca5bbbb3ec
- Cancel with vault key alone: https://stellar.expert/explorer/testnet/tx/3da53590cac42381a10e57455b15d5fe4911ec28fe3786883ecf3d957ec2e707
- 100 independent wallets, 17 scenarios: **100/100 passed**, 458 submitted transactions.
- 50 adversarial scenarios: **50/50 passed** after one amount-parsing fix.
- Purpose stress test: contract invariants held in every race; sponsor and lockdown submission bugs found, fixed, and re-proven live.
- Defensive security regression: **43/43 passed** after fixing sponsor retry amplification and fast PIN hashing.
- Safe judge-impact pack e2e: never-funded recipient blocked, contract recipient spend landed, guardian countdown/cancel/cancelled state, daily limit changed in Settings, vault key rotated, old key rejected, new key withdrew.
- Contract tests **16/16**, PQ message vectors **8/8**, no-keys verify script **43/43**, CI green for contracts and web.

### Team

Verdikt Labs — solo build by Victor Ezenwa (Vickman).

### Honest limits

Stellar testnet only, no real funds, not audited. Demo holds last 2 minutes so judges can watch them; production holds are 24 hours. Guardian notifications are not built: guardians see holds and lockdown when they open the watch view. The demo video used a Chromium virtual authenticator for passkeys, disclosed in the video description; the real-phone passkey path is documented separately in the README. The network fee envelope is still Ed25519-signed; the vault authorization for big money is post-quantum.

## Change summary for approval

- Adds Dec 23 purpose-stress, Dec 28 security-regression, and Dec 29 judge-impact-pack proof.
- Adds Settings daily-limit change, vault-key rotation, recipient-existence blocking, and guardian countdown/settled-state copy.
- Keeps the no-notifications limit explicit.
- Shortens long proof strings to explorer links where possible.
- No change to name, tagline, team, contacts, live site, GitHub, or video links proposed here.
