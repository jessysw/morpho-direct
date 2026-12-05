# CDP and dependency compatibility notes

Current adapter: `@coinbase/cdp-core@0.0.134`, unmodified. The former `scripts/cdp-patch.mjs` and build plugin are deleted. `test/cdp-transport.test.mjs` exercises the installed SDK and API-client serializer with a mocked HTTP transport and checks distinct per-call overrides, omitted overrides and the persisted idempotency key. This catches the 0.0.133 field-dropping behavior without patching SDK source.

The optional adapter assembles locally on first use. See [the packaging decision](design.md#packaging-and-signer-adapters) and [adapter installation](../packages/cdp/README.md). One [user-signed collateral-addition operation](verification/cdp-upgrade-2026-12-05.md) verified 0.0.134 and the split adapter on 2026-12-05. Its receipt gas limit is consistent with aggregate overrides plus provider overhead; the transport test verifies per-call request serialization.

Historical behavior: 0.0.133 dropped `overrideGasLimit` in its call mapping; the old browser build patched that mapping. The old evidence below must not be relabelled as verification of the new SDK.

The [2026-12-04 live run](verification/live-2026-12-04.md) exercised the patched path for one-, two-, four- and six-call operations. Observed onchain call-gas limits included the sum of the per-call overrides plus account overhead; they did not equal a single override. The local estimate is for the whole batch and is conservatively forwarded for each call, so multi-call plans can request substantially more gas than they consume. A larger prefund can remain in the account's EntryPoint deposit after execution. Neither the requested limit nor a native-balance drop alone measures actual fees. Provider overhead and sponsorship must be checked separately; the run did not receive paymaster sponsorship.

The SDK depends on Solana web3, which currently requests Jayson 4.x. That branch pulls vulnerable `uuid`/`stream-json` packages. A **scoped override** selects `jayson@5.1.0`. The browser client entry path and request/response API were compared against 4.3.0; functional changes replace UUID generation with Web Crypto and remove the obsolete dependency. A compatibility test exercises the same browser JSON-RPC interface used by Solana web3. This project does not expose Solana functionality. Keep the override explicit until the upstream dependency resolves it.

React is a peer required by the SDK's state library, even though this project's approval UI uses plain DOM APIs. It is pinned through package.json and package-lock.json. Browser dependencies are bundled locally; there is no remote script CDN.

`npm audit` is a time-specific advisory check, not a security audit. See the verification record for the checked environment. Re-run it before release.
