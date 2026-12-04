# CDP and dependency compatibility notes

Pinned browser signer: `@coinbase/cdp-core@0.0.133`.

Its `sendUserOperation` maps `to`, `value` and `data`, dropping the per-call `overrideGasLimit` field. The browser build patches that exact call mapping once. A different version, changed mapping or absent patch fails the build. The forwarded amount is derived from local batch simulation. The SDK supports a caller-supplied `idempotencyKey`; it receives the UUID persisted before submission.

This is a compatibility patch, not an upstream guarantee. Re-check both the SDK and CDP API on every signer update. Unit/build tests do not establish paymaster availability or successful live signing. The two-stage provider transaction path may change independently of this repository.

The SDK depends on Solana web3, which currently requests Jayson 4.x. That branch pulls vulnerable `uuid`/`stream-json` packages. A **scoped override** selects `jayson@5.1.0`. The browser client entry path and request/response API were compared against 4.3.0; functional changes replace UUID generation with Web Crypto and remove the obsolete dependency. A compatibility test exercises the same browser JSON-RPC interface used by Solana web3. This project does not expose Solana functionality. Keep the override explicit until the upstream dependency resolves it.

React is a peer required by the SDK's state library, even though this project's approval UI uses plain DOM APIs. It is pinned through package.json and package-lock.json. Browser dependencies are bundled locally; there is no remote script CDN.

`npm audit` is a time-specific advisory check, not a security audit. See the verification record for the checked environment. Re-run it before release.
