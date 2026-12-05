# Verification status

Version 0.1.0 is experimental and unaudited. Historical CDP borrow/partial-repay/close round trips completed on both markets; see the [scope and limitations](live-2026-12-04.md) and the separate current-runtime checks below. Identifying live evidence is retained privately.

## Current implementation (2026-12-05)

The unmodified CDP 0.0.134 adapter has a mocked transport regression test. The two tarballs are checked for SDK code and tested in a clean consumer, including missing-adapter and dependency-override failures. The current [14-scenario Base-fork report](fork-2026-12-05.json) adds stateful EOA planning/export, partial-to-complete multi-hash confirmation, and a freshly deployed Safe v1.4.1 with an ephemeral owner's signature, MultiSendCallOnly execution and exact-call/outcome confirmation. All writes target loopback Anvil. Safe web UI import and live EOA/Safe use have not been tested.

One [user-signed collateral-addition operation](cdp-upgrade-2026-12-05.md) completed through the split CDP 0.0.134 adapter, with exact-call, gas-limit, successful EntryPoint-event and canonical-receipt checks. The previous gas allocation is retained; no gas-efficiency improvement is claimed.

## Historical baseline (2026-12-04)

These results belong to the old bundled/modified 0.0.133 runtime. Current adapter and export checks are recorded separately; do not treat this baseline as live verification of a later build.

- Six user-signed Base mainnet operations completed the borrow/partial-repay/close sequence on both markets. Zero final debt shares, collateral and USDC allowance were verified. cbBTC returned to the configured account; WETH withdrawal, unwrap and native ETH receipt at a configured receiver were verified. Existing test collateral was supplied outside this implementation. One unavailable receipt query recovered through transaction-hash confirmation without another signature. These live results are distinct from the fork results below.
- Type checks, lint, clean production build and 58 offline unit/integration tests. Coverage includes bigint math against the official Morpho SDK, policy, calldata, pinned/stale/reorganized reads, persistent locks, confirmation identity, JSON schemas, CLI exit codes 0–5, all 12 MCP tool output boundaries and rejection of incomplete or identifying release attestations.
- Production browser bundle rendering at desktop/mobile sizes with external requests blocked. A synthetic CDP adapter checks human controls, persisted submission intent, gas override and callbacks. This does not verify real authentication or CDP submission.
- A tarball installed into an empty temporary consumer starts its CLI, negotiates its 12-tool stdio MCP interface and passes an audit of its actual installed runtime dependencies. npm may access the registry during installation/audit; the runtime smoke checks use no external network. No registry publication occurs.
- Twelve local Base-fork scenarios use Anvil 1.10.1, a fresh ephemeral owner and a real Coinbase Smart Wallet created through the forked factory. Signed UserOperations run through EntryPoint v0.6. Existing user wallets and mainnet funds are never used.

Fork pin: Base block **66063198**, hash `0xc3d3e4437311eac084231d95feb6e464d101093cf5686eb8ba71e1e9a39b96e1`. The [machine-readable report](fork-2026-12-04.json) binds results to a runtime fingerprint.

Both markets exercise borrow, partial repay, collateral addition/withdrawal, failed inner UserOperations, share-based close, zero final debt/collateral and cleared USDC allowance. WETH close verifies exact native ETH received and preserved gas reserve. Additional cases recover a lost callback after reopening SQLite, cross-check interest against an actual Morpho `accrueInterest` call in a non-persistent `eth_call`, and verify atomic rollback of earlier calls when a final call reverts.

The upstream RPC supplies historical chain data only. All test funding, signatures and transactions target a spawned loopback Anvil instance. No real CDP account, paymaster or authentication is exercised by this fork.

## Reproduce

```sh
npm ci --ignore-scripts
npm run check
npx playwright install chromium
npm run test:browser
npm run test:package
ANVIL_BIN=/absolute/path/to/anvil npm run test:fork
```

Use Anvil 1.10.1. Optionally set `MORPHO_DIRECT_FORK_URL` privately to an archive-capable Base RPC; the default is `https://mainnet.base.org`. Public RPC availability and rate limits can interrupt a run. No fallback changes the pinned block. The report is written to ignored `artifacts/fork-results.json`; review before copying it here.

GitHub Actions checks Linux/macOS and the browser on Linux. **Pinned Base fork** is manually dispatched, with a checksum-verified Anvil binary. Workflow results are authoritative for each commit. Dependency audits are point-in-time checks.

## Remaining stable-release gates

The current-runtime package ownership, fork and CDP upgrade verification gates pass. See the [distribution decision](../sdk-license-review.md) and [upgrade attestation](cdp-upgrade-2026-12-05.json).
Configure the npm publishing identity and provenance, then run the [release checks](../releasing.md) and publish only the reviewed stable build after every gate passes.

The completed [real-wallet verification](live-2026-12-04.md) now has a [redacted maintainer attestation](live-2026-12-04.json). Release checks validate its required outcomes and runtime binding without publishing wallet history. The attestation is a maintainer statement backed by privately retained receipts, not independently reproducible public transaction evidence.

Earlier private-system transactions do not verify this implementation. No automated check authorizes moving funds. Independent review is recommended; it has not been performed as an external audit.
