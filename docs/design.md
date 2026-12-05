# Design and implementation boundary

Status: development preview, 2026-12-04. This document describes the implementation in this repository; roadmap items are not shipped features.

## Architecture

```
CLI ────┐
        ├── Service ── read / bigint math / plan / simulation
MCP ────┘      │                   │
               ├── local SQLite   └── user's Base RPC
               │
Human terminal ── loopback approval page ── user's CDP wallet
                                             │
                                             └── Base / Morpho
```

No author-operated endpoint appears in this flow. CLI/MCP share the same policy and planning code. The browser SDK is bundled separately and never imported by the protocol/math layers. Dependencies and lockfile are pinned; build-time SDK modifications are explicit and checked.

## Protocol implementation

Two Base markets are compiled into the registry: cbBTC/USDC (`0x9103…1836`) and WETH/USDC (`0x8793…1bda`). Full IDs and addresses are in `src/chain/registry.ts`. `idToMarketParams` is checked by recomputing the market ID and verifying loan/collateral identities. Contract deployment/account compatibility is not inferred from a trading API credential.

Every position read uses one block for market state, borrower state, balances, oracle and interest model. Reads are pinned two blocks behind the reported head to tolerate RPC backend lag, with a maximum snapshot age of 120 seconds. The block hash is checked again after reads. Debt accrues Morpho's integer third-order Taylor interest, applies virtual shares/assets, and rounds borrower debt upward. Prices use the Morpho oracle scale of 1e36 and exact token decimals. Official SDK cross-checks live in `test/math.test.ts`.

Plans explicitly encode collateral approvals, supply, borrow, repay and withdrawal through viem. Repay-all uses borrow **shares**, with a bounded allowance and a final allowance reset to zero. Wrapping only covers the WETH shortfall and preserves the configured native ETH reserve. External ETH withdrawals unwrap inside the same smart-wallet batch.

Simulation uses `eth_estimateGas` on `executeBatch`, with the EntryPoint v0.6 address as caller. This checks execution at current state, **not** the full signed UserOperation validation phase, wallet ownership, paymaster policy or future inclusion. It cannot guarantee that market conditions remain unchanged. The gas override is `floor(estimate × 1.5) + 50,000` on each call.

## Policy

Pure repayment and collateral addition may reduce risk even when the result is above `max_ltv`. Other actions are classified by projected LTV, with increasing/equal-risk actions bounded by policy. Combined actions cannot remain at/above LLTV. Risk reduction does not bypass balance checks, receiver restrictions, per-action caps, positive oracle requirements or simulation.

The plan hash includes account, chain, source, exact calls, intent, flows, timestamps, read block, projections and warnings. Simulation is stored separately so re-simulation does not mutate the reviewed transaction. Before opening the page and before allowing submission, the service rebuilds the intent under current configuration and chain state. Changed receivers/calls or material risk changes require a new plan. Repay-all may retain its original bounded allowance while it covers the current minimum.

The projection drift allowance is at most 0.001 in absolute LTV (0.1 percentage point), cannot cross the configured notice threshold, and cannot change risk direction. Current policy limits are re-evaluated regardless of tolerance. Approval expires after at most ten minutes. A future version may expose stricter tolerances; this version has no agent-supplied override.

## Lifecycle and uncertainty

```
planned → simulated → submitting → submitted → succeeded | reverted
   │          │            │          │
 refused   expired/       unknown ←────┘
           cancelled
              └────→ exported → confirmed outcome
```

There is deliberately no long-lived `approved` flag that an agent can reuse. After the browser's explicit review step, SQLite commits `submitting`, the start block and a stable CDP UUID idempotency key before returning calls to the SDK. The same database permits only one unresolved submission/export. Concurrent processes are serialized by `BEGIN IMMEDIATE`.

An interrupted attempt is conservatively treated as uncertain even if it may not have reached the provider. The software never automatically retries it. `confirm` scans from the persisted attempt block, or accepts a user-supplied transaction/user-op hash. Confirmation checks exact batch calldata, account, EntryPoint event nonce/hash/success, receipt and canonical block hash. It waits for three block inclusions. Three confirmations are not absolute finality.

Limits: the program cannot guarantee global exactly-once behavior across deleted/copied databases, another wallet app, modified software, or externally signed exports. Unknown operations with no recoverable hash may need manual wallet/provider investigation. There is no unsafe automatic reset. Long confirmation histories may require a log-serving RPC and take time to scan. Current confirmation understands EntryPoint v0.6 `handleOps` and direct smart-wallet batch transactions; other encodings remain unknown.

## Changes from the initial design draft

- Node 24.12+ and built-in SQLite; narrower tested runtime, no native SQLite install scripts.
- Exact CDP local origin on a configurable fixed port, not assumed wildcard ports.
- `submitting` is durably written before provider access; UUID idempotency is forwarded by CDP SDK 0.0.133.
- MCP returns an approval command only. It never starts an approval listener or returns a capability token.
- Approval capability is in a URL fragment, removed from history before API use; requests use an authorization header.
- No generalized EOA/Safe export in this version. A smart-wallet batch cannot honestly be described as universally atomic.
- Costs/rates use explicitly labeled APR and actual published fee caveats; no hardcoded “always saves 2%”.
- First public source publication is a development preview. Real-funds verification is a separate user-authorized release gate.

## Roadmap

The pinned Base-fork regression suite and user-signed live borrow/partial-repay/close round trips on both markets are complete. The live run used already-supplied test collateral; initial supply/wrapping is covered by the fork suite. The live gate accepts a reviewed redacted maintainer attestation bound to the tested runtime; identifying receipts remain private. Remaining v0.1 release work includes SDK redistribution permission and npm publishing setup. Independent review is recommended; no external audit is claimed. See the acceptance matrix and release checks.

v0.2 candidate: optional Coinbase funding adapter with persist-before-send idempotency, query-before-retry and a user-owned transfer key. It is absent from this version; there are no placeholder execute endpoints.

Later candidates: local `watch`, cost/reconciliation export, additional reviewed Base markets, additional user-controlled signers. No commitment to delivery dates or support. Hosting, multi-chain expansion, automatic leverage and unattended agent signing remain outside the current scope.
