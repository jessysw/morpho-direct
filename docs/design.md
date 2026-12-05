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

The current build bundles a patched Coinbase Frontend SDK into `dist/approval/page.js`. That is being replaced; see the next section.

## Packaging and signer adapters

Status: implemented locally 2026-12-05. The unmodified CDP 0.0.134 adapter completed one user-signed live collateral-addition operation; offline/package and Base-fork gates also pass. Stable publication remains separate.

Goal: the protocol core carries no Coinbase code or dependency, and this project neither modifies nor redistributes the Coinbase Frontend SDK.

| Package | Contents | Coinbase code |
|---|---|---|
| `morpho-direct` | reads, bigint math, plans, policy, simulation, confirmation, SQLite store, CLI, MCP, generic exports | none |
| `morpho-direct-cdp` | loopback approval page for the CDP embedded wallet | depends on `@coinbase/cdp-core` from the npm registry; does not bundle, vendor or modify it |

Rules:

- **No redistribution.** Neither published tarball contains `@coinbase/*` code or a prebuilt bundle that includes it. A package test unpacks the `npm pack` output and fails if it does.
- **No modification.** Pin `@coinbase/cdp-core@0.0.134` or later. Its `sendUserOperation` call mapping forwards per-call `overrideGasLimit` (observed in `dist/esm/index.web37.js` of 0.0.134). Remove `scripts/cdp-patch.mjs` and the patching plugin. Replace them with a test that fails if the installed SDK stops forwarding the field (mocked transport), and repeat one live user-signed operation after the upgrade.
- **Local assembly.** The approval page is assembled on the user's machine from the user's own installed dependencies: either served as ESM from the user's `node_modules` with an import map, or bundled locally on first `approve` into the user's cache directory. cdp-core's dependency graph (React state library, Solana web3) decides which works; evaluate both and record the choice here.
- **Explicit adapter loading.** `[signer] kind = "cdp-embedded"` makes the core dynamically import `morpho-direct-cdp`. A missing adapter produces an install instruction, not a crash. The core has no other knowledge of CDP.
- The `jayson` override and the React peer move to the adapter package.

This removes modification and redistribution by this project. It does not establish the license of cdp-core itself: users install it from Coinbase under Coinbase's terms. See `sdk-license-review.md`.

### Local assembly decision (2026-12-05)

Use **first-run local bundling**, not import-map serving. Inspection of the installed dependency graph found React's CommonJS entry and browser package substitutions in transitive dependencies. Import maps resolve module names but do not convert CommonJS or implement package `browser` mappings; supporting this graph would require a transformation server or a remote CDN. Esbuild already handles that graph locally. `packages/cdp/build.mjs` only transpiles our page and copies our server/builder source: its output still imports the registry SDK.

The adapter assembles on first approval in `$MORPHO_DIRECT_CDP_CACHE_DIR` or `$XDG_CACHE_HOME/morpho-direct-cdp` (`~/.cache/...`). Directory/file modes are 0700/0600; SDK version, builder/page identity and input/output hashes govern cache reuse. No install script assembles or uploads a bundle. The local cache is excluded from both tarballs. The package test checks every packed file for SDK signatures, and requires executable files to equal a separate unbundled compilation of our own source; it also installs both tarballs into a clean consumer and assembles there.

The Jayson override and React peer are declared in the adapter. npm ignores overrides in installed dependencies/workspaces. An experiment with a published shrinkwrap also resolved Jayson 4 in a clean consumer, so that approach was discarded. Consumers must explicitly copy the adapter's scoped override to their installation project's root (`npm pkg set 'overrides[@solana/web3.js].jayson=5.1.0'`, then `npm install`). The adapter refuses assembly if the actual Solana dependency resolves a different Jayson version. The package test verifies both this refusal and the configured consumer's audit/assembly. The workspace lock pins the tested tree for `npm ci`; dependency updates must repeat the consumer test. Global CDP adapter installation is not a tested setup.

There is no change to gas allocation in this upgrade: the batch estimate remains conservatively forwarded on each call. Splitting gas by call is a separate change requiring simulation and live validation.

### Signer support

| Signer | Status |
|---|---|
| CDP embedded wallet via `morpho-direct-cdp` | mocked transport and local browser/package tests; one user-signed collateral-addition operation live-verified 2026-12-05 with unmodified 0.0.134. The 2026-12-04 full round trips retain their old bundled, patched 0.0.133 runtime identity |
| Generic ordered call export | EOA stateful simulation and multi-hash/partial confirmation verified on local Base fork; no live EOA run |
| Safe Transaction Builder JSON | raw BatchFile format tested offline; signed v1.4.1 MultiSendCallOnly execution and confirmation verified on local Base fork; no Safe web UI import or live run claimed |
| Browser wallets via EIP-1193 (MetaMask, Rabby, Coinbase Wallet extension); EIP-5792 `wallet_sendCalls` batching where the wallet supports it | candidate v0.2 |
| Server wallets, unattended signing | not planned |

Generic exports are not atomic unless the signer batches them. The export states this, and `confirm` must accept several transaction hashes, verify each call's target and calldata in order, and report partial execution as its own state (`partial`) instead of `succeeded` or `unknown`. Guardrails apply to the whole plan; a partially executed plan is never resumed automatically, and the next step requires a new plan from current chain state.

Smart-wallet `executeBatch` encoding remains an export option for Coinbase Smart Wallet owners.

## Protocol implementation

Two Base markets are compiled into the registry: cbBTC/USDC (`0x9103…1836`) and WETH/USDC (`0x8793…1bda`). Full IDs and addresses are in `src/chain/registry.ts`. `idToMarketParams` is checked by recomputing the market ID and verifying loan/collateral identities. Contract deployment/account compatibility is not inferred from a trading API credential.

Every position read uses one block for market state, borrower state, balances, oracle and interest model. Reads are pinned two blocks behind the reported head to tolerate RPC backend lag, with a maximum snapshot age of 120 seconds. The block hash is checked again after reads. Debt accrues Morpho's integer third-order Taylor interest, applies virtual shares/assets, and rounds borrower debt upward. Prices use the Morpho oracle scale of 1e36 and exact token decimals. Official SDK cross-checks live in `test/math.test.ts`.

Plans explicitly encode collateral approvals, supply, borrow, repay and withdrawal through viem. Repay-all uses borrow **shares**, with a bounded allowance and a final allowance reset to zero. Wrapping only covers the WETH shortfall and preserves the configured native ETH reserve. External ETH withdrawals unwrap inside the same smart-wallet batch.

For Coinbase Smart Wallet, simulation uses `eth_estimateGas` on `executeBatch`, with the EntryPoint v0.6 address as caller. This checks execution at current state, **not** the full signed UserOperation validation phase, wallet ownership, paymaster policy or future inclusion. It cannot guarantee that market conditions remain unchanged. The gas override is `floor(estimate × 1.5) + 50,000` on each call.

EOA/Safe plans include an explicit `account_type` in their hash. They require `eth_simulateV1`: all ordered calls share one simulated block/state, with no injected funding or independently simulated approvals. Unsupported RPCs fail closed. EOA mode rejects deployed/delegated accounts; Safe mode requires deployment. This checks call execution, not Safe owners, signatures, modules, guards or transaction fee policy.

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

Limits: the program cannot guarantee global exactly-once behavior across deleted/copied databases, another wallet app, modified software, or externally signed exports. Unknown operations with no recoverable hash may need manual wallet/provider investigation. There is no unsafe automatic reset. Long confirmation histories may require a log-serving RPC and take time to scan. Confirmation retains EntryPoint v0.6 and direct Coinbase batch support. Generic EOA confirmation checks sender, target, value, calldata, increasing nonce and actual block/transaction order. Safe confirmation supports direct `execTransaction` and the code-hash-verified v1.4.1 Base MultiSendCallOnly deployment, CALL-only inner operations and zero Safe gas refund. It checks Safe execution outcome events as well as the receipt. Other Safe encodings/versions remain unsupported.

`confirm --tx HASH --tx HASH` accepts the full ordered list, including a previously verified prefix; hashes persist in SQLite. New exports accept only transactions mined after the block observed by their final pre-export simulation. A proven subset is `partial`, with successful/failed/total call counts. Pending supplied hashes keep the submission lock. A fully reconciled partial attempt may be followed by a fresh plan from current state, but the old plan can never be approved/exported again. Confirmation can accept additional already-submitted hashes; it never submits the remaining calls. Externally submitted transactions unknown to this journal cannot be globally locked out.

## Changes from the initial design draft

- Node 24.12+ and built-in SQLite; narrower tested runtime, no native SQLite install scripts.
- Exact CDP local origin on a configurable fixed port, not assumed wildcard ports.
- `submitting` is durably written before provider access; UUID idempotency is forwarded by CDP SDK 0.0.134 (0.0.133 in the historical live run).
- MCP returns an approval command only. It never starts an approval listener or returns a capability token.
- Approval capability is in a URL fragment, removed from history before API use; requests use an authorization header.
- Generic and Safe exports are implemented; their validation scope is listed in Signer support. Generic sequential execution can leave approvals or collateral in place after a later failure.
- The CDP signer moves to a separate adapter package with no SDK modification or redistribution (2026-12-05 decision).
- Costs/rates use explicitly labeled APR and actual published fee caveats; no hardcoded “always saves 2%”.
- First public source publication is a development preview. Real-funds verification is a separate user-authorized release gate.

## Roadmap

The pinned Base-fork regression suite and user-signed live borrow/partial-repay/close round trips on both markets are complete. The live run used already-supplied test collateral; initial supply/wrapping is covered by the fork suite. The live gate accepts a reviewed redacted maintainer attestation bound to the tested runtime; identifying receipts remain private. Current-runtime verification evidence includes the 2026-12-05 adapter upgrade operation and the current fork/package checks. Remaining v0.1 release work is reviewed stable versioning and npm publishing setup. Independent review is recommended; no external audit is claimed. See the acceptance matrix and release checks.

v0.2 candidate: optional Coinbase funding adapter with persist-before-send idempotency, query-before-retry and a user-owned transfer key. It is absent from this version; there are no placeholder execute endpoints.

Later candidates: local `watch`, cost/reconciliation export, additional reviewed Base markets, additional user-controlled signers. No commitment to delivery dates or support. Hosting, multi-chain expansion, automatic leverage and unattended agent signing remain outside the current scope.

Format references: [Safe BatchFile types](https://github.com/safe-global/safe-wallet-monorepo/blob/main/apps/tx-builder/src/typings/models.ts), [Safe v1.4.1 MultiSendCallOnly deployments](https://github.com/safe-global/safe-deployments/blob/main/src/assets/v1.4.1/multi_send_call_only.json), [Geth eth_simulateV1](https://geth.ethereum.org/docs/interacting-with-geth/rpc/ns-eth).
