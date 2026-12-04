# Verification status

`0.1.0-dev.1` is a development preview. No audit, stable npm release or live CDP round trip is claimed.

## Completed (2026-12-04)

- Type checks, lint, clean production build and 54 offline unit/integration tests. Coverage includes bigint math against the official Morpho SDK, policy, calldata, pinned/stale/reorganized reads, persistent locks, confirmation identity, JSON schemas, CLI exit codes 0–5 and all 12 MCP tool output boundaries.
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

1. Resolve the [Frontend SDK redistribution/modification permission](../sdk-license-review.md).
2. Perform the [real-wallet verification](../live-verification.md) with the user's own configured CDP project and separately authorized concrete transactions. Confirm empty initial positions, real authentication, localhost origin, account matching, sponsorship settings and forwarded gas override.
3. Record consented live transaction evidence, rerun the [release checks](../releasing.md), then configure npm provenance and publish the reviewed stable build.

Earlier private-system transactions do not verify this implementation. No automated check authorizes moving funds. Independent review is recommended; it has not been performed as an external audit.
