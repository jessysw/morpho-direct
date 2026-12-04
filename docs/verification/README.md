# Verification status

This source publication is **0.1.0-dev.0**, a development preview. No audit, stable release or real-wallet verification is claimed.

## Completed locally (2026-12-04)

- TypeScript checks for implementation and tests; Biome checks; production browser build.
- Offline unit/integration tests: exact decimal handling, debt shares and interest cross-checks against `@morpho-org/blue-sdk`, policy, encoded calls, receiver restrictions, atomic simulation failures, pinned chain snapshots, stale/reorganized data, persistent submission locks, confirmation identity and execution outcomes, and MCP protocol negotiation.
- Real production browser bundle rendering at desktop and mobile widths, with external requests blocked. A separate synthetic CDP adapter exercises human controls, the persisted submission key, gas override and callback handling. These are **not** CDP authentication/signing tests.
- Read-only public Base RPC snapshots for both configured market IDs. The tool recomputed market IDs and read the oracle, IRM, balances and position at a fixed block, then checked that block's hash again. No wallet key, signature or transaction was used.

| Market | Observed Base block | Block hash |
| --- | --- | --- |
| cbBTC/USDC | 66063089 | `0x497155217b8b403849cbee980db05a67412e57a927e9f62d1a9ab720217c22f8` |
| WETH/USDC | 66063198 | `0xc3d3e4437311eac084231d95feb6e464d101093cf5686eb8ba71e1e9a39b96e1` |

Public RPC reads also exhibited intermittent unavailable-block responses. Such failures are refused; no fallback silently mixes block heights. Use a reliable user-owned RPC for normal operation. These observations establish connectivity and registry correctness at those blocks, not current prices or execution safety.

GitHub Actions runs the offline checks on Linux and macOS and the browser checks on Linux. The workflow result, rather than this document, is the source of truth for each commit. Dependency audits are point-in-time checks and do not establish absence of vulnerabilities.

## Before a stable release

1. Add reproducible, pinned Base-fork tests executing both markets' complete batch lifecycles, including repay-all, ETH unwrap, reverted batches and interest changes.
2. Independently review financial math, contract calldata, wallet compatibility, state recovery and dependency changes.
3. Verify real CDP authentication, exact localhost origin, deployed account matching, paymaster settings, SDK gas override, and receipt decoding using the user's own project.
4. With separate explicit authorization, perform small borrow → partial repay → repay-all/close round trips on both markets. Record transaction evidence without personal credentials or private operational history. Never infer permission from a test checklist.
5. Resolve the Frontend SDK licensing/redistribution question before distributing bundles or enabling npm publication. See [third-party notices](../../THIRD_PARTY_NOTICES.md).

Earlier private-system transactions do not count as verification of this implementation. A successful browser mock or `eth_estimateGas` does not verify the signed UserOperation validation phase. No test here authorizes moving funds.
