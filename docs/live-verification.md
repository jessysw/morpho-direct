# Real-wallet verification runbook

Status: **not performed**. Local-fork transactions are not live CDP verification.

## Prerequisites and scope

Use an already deployed personal Coinbase Smart Wallet and the user's own CDP project. Register its exact localhost origin. Keep config/env files private and outside Git. Never send private keys, OTPs or wallet sessions to an agent or issue tracker.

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

These are proposed quantities, not standing permission. Re-evaluate them at current oracle prices and policy limits. Leave additional USDC for interest and native ETH for fees. Gas estimates are not a guaranteed cost cap. Review the exact account, receiver, projected LTV, calls and fee estimate before each approval. Stop if an unexpected position or transfer appears.

For each action, create a plan, inspect it, have the user open the local approval page and sign, then run `confirm`. Verify actual balances and shares before continuing. Keep the borrowed USDC in the same account so it can be repaid. Any testing of an external receiver must use a separately verified user-owned address.

Verify email authentication/session restoration, account matching, exact origin, requested sponsorship setting, forwarded gas override and onchain execution result. If callback delivery fails, use `confirm --user-op` or `--tx`; do not repeat signing. The fork suite already exercises this failure—do not intentionally interrupt a live transaction unnecessarily.

## Evidence required before stable publication

Record the source/runtime fingerprint, date, supported SDK version, authentication and gas-override results, and each borrow/partial-repay/close transaction hash. Final borrow shares and collateral must be zero in each test market. Public transaction hashes link to wallet history; obtain the user's agreement before publishing them. Never include credentials or the private preflight report.

Use `release-gates.json` to point to the reviewed public evidence. The release check binds it to the tested runtime fingerprint. Keep the gate pending until the real workflow is complete; a browser mock, a fork signature or a successful preflight cannot satisfy it.
