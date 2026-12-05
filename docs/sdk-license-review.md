# Frontend SDK licensing and distribution design

Checked 2026-12-04. This is an engineering dependency record, not a legal determination.

Both installed `@coinbase/cdp-core@0.0.133` and `@coinbase/cdp-api-client@0.0.133` omit a `license` field and a package license text. The separate Coinbase **server** SDK's MIT license is not evidence for these Frontend SDK packages.

The [official Frontend SDK guide](https://coinbase.github.io/cdp-web/) documents integration. The [CDP Terms of Service](https://www.coinbase.com/legal/developer-platform/terms-of-service), last modified June 23, 2026, provide a limited license in section 6 and restrict modification and distribution in section 9, subject to applicable separate licenses/agreements. We have not found a Frontend-SDK-specific grant establishing permission to redistribute a locally modified bundle.

Under that earlier distribution design, `package.json` remained private and release checks failed closed. No compiled browser bundle or SDK artifact was published in Git. Source availability and a successful dependency audit do not resolve this question. No contact with Coinbase has been made on the maintainer's behalf.

The release-preparation recheck found the same missing metadata/text in both pinned packages. The documented `coinbase/cdp-web` repository was not accessible through GitHub's repository API, so no repository license was verified. The official integration documentation still does not establish a separate grant covering this modified bundled distribution. These observations leave the question unresolved; they are not a determination that all SDK usage is prohibited.

## Prepared question for Coinbase

Please identify the license applicable to `@coinbase/cdp-core@0.0.133` and `@coinbase/cdp-api-client@0.0.133`. May an Apache-2.0 local CLI application distribute a browser bundle containing these packages? May the integration apply a narrowly scoped modification to forward the documented per-call `overrideGasLimit`, currently omitted by `sendUserOperation`? What license text/notices should accompany that distribution? If modification is not permitted, is there a supported API or upcoming release that forwards this field without modifying SDK code?

The application runs entirely on the user's machine, uses each user's own CDP project and has no maintainer-hosted service or shared credentials.

## Design response (2026-12-05)

Re-checked on the registry: `@coinbase/cdp-core@0.0.134` and `@coinbase/cdp-api-client@0.0.134` still ship without a `license` field or license text. In 0.0.134, `sendUserOperation` forwards per-call `overrideGasLimit`, so no modification is needed.

Instead of waiting for a redistribution grant, the project removes both triggers:

- no modification: upgrade to 0.0.134+ and delete the build-time patch;
- no redistribution: the CDP signer becomes the separate `morpho-direct-cdp` package, which depends on cdp-core from the npm registry and assembles the approval page on the user's machine. No published tarball contains `@coinbase/*` code.

Users obtain the SDK directly from Coinbase under Coinbase's terms, as with any project that depends on it. This is an engineering decision, not a legal determination. The prepared question remains worth sending (asking only for the license of the unmodified packages), but its answer no longer gates release.

Gate change: replace "redistribution permission" with "package test proves no `@coinbase/*` code in any published tarball, and the build applies no SDK modification". See `design.md`, Packaging and signer adapters.

## Engineering resolution record (2026-12-05)

The adapter now imports unmodified 0.0.134 from npm and assembles the page only in the user's cache. The repository build produces unbundled original integration code. The two-tarball ownership/consumer test replaces the former redistribution-permission gate in `release-gates.json`. The gate requires evidence bound to the current runtime and is rerun before publication. This implements the design response above; it does not assert a newly discovered SDK license or permission agreement. The earlier sections describe the old distribution design and its unresolved permission question.
