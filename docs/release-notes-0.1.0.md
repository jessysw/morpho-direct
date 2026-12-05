# v0.1.0 release notes — prepared, not published

Status: release preparation. The installed/source version remains `0.1.0-dev.1`; no stable package or tag is claimed. Resolve the SDK permission and npm publishing setup before using these notes for a release.

Morpho Direct packages two Base borrowing integrations into a local CLI and a read/plan-only stdio MCP server. Users can inspect a position, prepare and simulate an exact plan, review it in their own browser, sign with their own compatible Coinbase Smart Wallet and confirm the resulting operation.

## Included

- cbBTC/USDC and WETH/USDC reads, collateral management, borrowing, partial/share-based full repayment and closing.
- Atomic smart-wallet batches, WETH wrap/unwrap and allowlisted native ETH return.
- Bigint accounting, live market identity checks, LTV policy, balance checks and stale-plan revalidation.
- Local durable operation records, exact transaction confirmation and recovery from an uncertain submission without resending.
- Twelve local MCP tools, versioned JSON output and unsigned compatible smart-wallet batch export.
- No author-hosted backend, private-key custody, shared credentials or author-side telemetry.

## Verification and limits

Both markets passed user-signed borrow → partial repay → close live tests. The [redacted attestation](verification/live-2026-12-04.json) is bound to the tested runtime and backed by privately retained receipts; it is not independently reproducible public transaction proof. The live run began with collateral already supplied. Initial supply/wrap and twelve protocol/recovery scenarios have separate [fork coverage](verification/README.md).

Requires Node 24.12+ within Node 24 and an already deployed compatible Coinbase Smart Wallet on Base. No generic EOA/Safe execution, Coinbase funding API, unattended signing or hosted endpoint is included. Interest and network gas apply; paymaster sponsorship is not guaranteed. Experimental and unaudited, with best-effort maintenance and no support SLA.

## Installation

Until the stable registry package is verified, use the repository's [source installation instructions](../README.md#install-from-source). After publication, replace this section with the exact tested npm install command and link to its registry provenance. Do not announce `npx morpho-direct` as available before that check.
