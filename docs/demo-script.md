# Vaultline demo script (3 minutes)

Story (brief §1): Ada sets up two keys, pays $15 instantly, a forced
$400 payment is held and cancelled by her guardian, then she sends $400
legitimately with the printed vault key. Bonus: duress PIN decoy.

## Contract-level proof available now (Phase 1)

```bash
./scripts/demo.sh
```

This deploys fresh testnet contracts, runs the ML-DSA spike, then:
init (100 XLM daily limit, 120s demo hold) → deposit 1,000 XLM →
spend 15 XLM → request 400 XLM hold → guardian cancels → second hold →
instant 400 XLM `withdraw_pq` (ML-DSA verified on-chain, fee paid by
the recipient to prove the signature is the authorization) → lockdown
(spend rejected) → `end_lockdown` with the vault key → wait out the
hold → anyone executes it. Every hash lands in
`deployments/testnet.json` and prints a stellar.expert link.

Note for narration: amounts are testnet XLM standing in for dollars;
the demo hold is 2 minutes, production is 24 hours. Say both plainly.

## App demo (next phase)

Onboarding (passkey + vault-key QR) → Home → Send over limit sheet →
Hold countdown dial → Guardian "Needs a look" cancel → Scan vault key
→ stellar.expert PQ withdraw → duress PIN decoy. To be recorded only
once the app actually does each step on a phone.
