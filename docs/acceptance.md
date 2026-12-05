# v0.1 design acceptance

Status: 2026-12-04, `0.1.0-dev.1`. This matrix tracks the initial design's v0.1 scope; the optional Coinbase funding adapter is v0.2 work.

| Area | Implemented and verified | Remaining boundary |
| --- | --- | --- |
| Repository | Fresh public history, Apache-2.0, notices, private vulnerability reporting, no private-system history or user config | No-SDK-code tarball test replaces the permission gate; SDK terms themselves are not relicensed |
| Protocol | Both Base markets; live parameters and identity checks; pinned reads; bigint debt, accrued interest, LTV and liquidation price | Chain state can change after simulation |
| Actions | Borrow, partial/all repay, add/withdraw collateral, close, combined repay/withdraw, WETH wrap/unwrap and native transfer | Only compatible deployed Coinbase Smart Wallet accounts |
| Policy | Risk-reducing repay above policy LTV, caps, receiver/asset allowlist, gas reserve, exact missing-funds output, stale-plan revalidation | Manual funding; no Coinbase transfer API |
| CLI | All specified commands; human text and versioned JSON; schemas validated; exit codes 0–5 tested | `init` creates the template; `doctor` performs chain checks; no implicit approve prompt |
| MCP | All 12 tools, stdio, human approval command only, local audit events; output scan includes configured sentinel secrets | No sign/send/execute tool or hosted endpoint |
| Local approval | Loopback/Host/Origin checks, fragment capability, human review, account matching, expiry, native SDK gas forwarding transport test; six historical operations verified only on the old runtime; one collateral-addition operation verified on the new 0.0.134 adapter | No paymaster sponsorship observed despite requesting it; provider behavior can change |
| Operation recovery | Durable submission intent/idempotency before provider access, single unresolved attempt, unknown-state lock, exact calldata/nonce/event confirmation, repeated approve reconciles only | Lost hashes may require wallet/provider investigation; no global exactly-once guarantee |
| Post-confirmation | Re-read position recorded separately; unavailable/stale read cannot erase proven execution | Three block inclusions are not absolute finality |
| Fork integration | 12 pinned scenarios: both lifecycle round trips, interest cross-check, signed EntryPoint validation, failed inner operation, rollback, lost callback, zero-share close and exact ETH receipt | Fork signatures do not exercise CDP's hosted signing/bundler path |
| Packaging | Clean build, local tarball consumer CLI/MCP smoke, exact direct dependency pins, notices collection | npm remains unpublished/private until gates clear |
| Live lifecycle | Both markets: borrow, partial repay, close; zero final shares/collateral/allowance; collateral and native ETH receipt; unavailable-receipt recovery | Initial collateral supply/wrapping happened outside this implementation; full receipt evidence remains private |
| Publication | Manual release workflow with OIDC/provenance; runtime-bound redacted live attestation and fork evidence | SDK permission and external npm publishing/trusted-publisher setup still required |

## Deliberate changes from the draft

- Node 24.12+ with built-in SQLite; CI targets Node 24.
- A fixed configurable localhost port (default 8787) matches an explicitly registered CDP origin.
- `submitting` is durable before provider access. No reusable long-lived approval flag exists.
- Coinbase batch, generic ordered calls and Safe BatchFile exports are implemented. Consult the tested signer matrix; no universal wallet compatibility is claimed.
- Rates are labeled APR; no estimated APR is presented as APY.
- CDP 0.0.134 forwards the gas field natively. The patch is removed; one new-adapter live collateral-addition operation verified on 2026-12-05.
- The legacy `supplyCollateral` regression vector preserves ABI layout and public market parameters but replaces its beneficiary. It is deliberately not claimed to be an unchanged real transaction fixture.
- Source preview is available before live verification. Stable release is separately gated; the initial design's future features are not described as shipped.

See [verification evidence](verification/README.md), [live runbook](live-verification.md), [release procedure](releasing.md) and [SDK review](sdk-license-review.md).
