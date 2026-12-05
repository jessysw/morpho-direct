# Real-wallet verification runbook

Status: **both market borrow/partial-repay/close round trips completed on 2026-12-04**. See the [public scope summary](verification/live-2026-12-04.md) and [redacted maintainer attestation](verification/live-2026-12-04.json). Identifying receipts remain private. Local-fork transactions are reported separately.

## Prerequisites and scope

Use an already deployed Coinbase Smart Wallet that you are authorized to operate and its associated CDP project. Review and register its exact localhost origin using the [configuration guidance](configuration.md). Keep config/env files private and outside Git. Never send private keys, OTPs or wallet sessions to an agent or issue tracker.

Both selected markets must have **zero existing collateral and borrow shares**. A Morpho position is shared by all operations for the same account/market: a `close` command would close the whole position, including earlier borrowing. If either market has an existing position, choose another account or a separately reviewed test plan. Do not repay or withdraw existing holdings merely to satisfy this runbook.

Run the read-only preflight after providing local configuration:

```sh
npm run build
node scripts/live-preflight.mjs --config /absolute/path/to/private/config.toml
# Optional: --env-file /absolute/path/to/private/rpc.env
```

The report is written once, mode 0600, to ignored `artifacts/live-preflight.json`. Choose a new `--out` path for another observation. It contains public account identities and balances; keep it private. Preflight does not sign, authenticate, transfer or authorize anything.

## Proposed small round trips — require account/amount approval

| Market | Supply | Borrow | Partial repay | Finish |
| --- | --- | --- | --- | --- |
| cbBTC/USDC | 0.0003 cbBTC | 6 USDC | 2 USDC | Repay remaining shares and withdraw test collateral |
| WETH/USDC | 0.0045 ETH, wrapped locally | 3 USDC | 1 USDC | Repay remaining shares and withdraw test collateral |

These are proposed quantities, not standing permission or the quantities used in the completed verification. That run used a separately reviewed, smaller plan and already-supplied test collateral. Re-evaluate quantities at current oracle prices and policy limits. Leave additional USDC for interest and native ETH for fees, including when sponsorship is requested. Gas estimates are not a guaranteed cost cap. Review the exact account, receiver, projected LTV, calls and fee estimate before each approval. Stop if an unexpected position or transfer appears.

For each action, create a plan, inspect it, have the user open the local approval page and sign, then run `confirm`. Verify actual balances and shares before continuing. Keep the borrowed USDC in the same account so it can be repaid. Any testing of an external receiver must use a separately verified user-owned address.

Verify email authentication/session restoration, account matching, exact origin, requested sponsorship setting, forwarded gas override and onchain execution result. If callback delivery fails, use `confirm --user-op` or `--tx`; do not repeat signing. The fork suite already exercises this failure—do not intentionally interrupt a live transaction unnecessarily.

After the final close, verify zero borrow shares, zero collateral, cleared USDC allowance and actual collateral/ETH receipt. Reconcile UserOperation costs with both the native wallet balance and its EntryPoint deposit, rather than treating a deposit top-up as a fee. Remove any temporary origin permission and verify the existing production origin remains unchanged.

## Evidence required before stable publication

Retain the source/runtime fingerprint, date, supported SDK version, authentication and gas-override results, and each borrow/partial-repay/close transaction hash in private evidence. Verify exact calls, successful EntryPoint events, canonical receipts, collateral return and zero final borrow shares, collateral and USDC allowance in each test market. Keep credentials and preflight reports private. Publishing identifying receipts is optional and requires the account owner's permission.

After reviewing those receipts, publish only the structured maintainer attestation accepted by `scripts/live-attestation.mjs` and reference it from `release-gates.json`. Its strict schema omits addresses, project identifiers, transaction hashes and amounts. It requires both complete action sequences, confirmed outcomes, final-state checks, the exact SDK version and a matching runtime fingerprint. A mock, fork or preflight result cannot be substituted for a real run.

This gate checks the completeness and runtime binding of a maintainer's statement. It does not independently verify private receipts, prove that a signer operated the wallet or constitute an audit. The maintainer is responsible for retaining and reviewing the underlying evidence. Publishing wallet history is not a release requirement; never fabricate public transaction identifiers to satisfy a check.
