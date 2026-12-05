# Frontend SDK licensing: unresolved distribution gate

Checked 2026-12-04. This is an engineering dependency record, not a legal determination.

Both installed `@coinbase/cdp-core@0.0.133` and `@coinbase/cdp-api-client@0.0.133` omit a `license` field and a package license text. The separate Coinbase **server** SDK's MIT license is not evidence for these Frontend SDK packages.

The [official Frontend SDK guide](https://coinbase.github.io/cdp-web/) documents integration. The [CDP Terms of Service](https://www.coinbase.com/legal/developer-platform/terms-of-service), last modified June 23, 2026, provide a limited license in section 6 and restrict modification and distribution in section 9, subject to applicable separate licenses/agreements. We have not found a Frontend-SDK-specific grant establishing permission to redistribute a locally modified bundle.

Consequently `package.json` remains private, release checks fail closed, and no compiled browser bundle or SDK artifact is published in Git. Source availability and a successful dependency audit do not resolve this question. No contact with Coinbase has been made on the maintainer's behalf.

The release-preparation recheck found the same missing metadata/text in both pinned packages. The documented `coinbase/cdp-web` repository was not accessible through GitHub's repository API, so no repository license was verified. The official integration documentation still does not establish a separate grant covering this modified bundled distribution. These observations leave the question unresolved; they are not a determination that all SDK usage is prohibited.

## Prepared question for Coinbase

Please identify the license applicable to `@coinbase/cdp-core@0.0.133` and `@coinbase/cdp-api-client@0.0.133`. May an Apache-2.0 local CLI application distribute a browser bundle containing these packages? May the integration apply a narrowly scoped modification to forward the documented per-call `overrideGasLimit`, currently omitted by `sendUserOperation`? What license text/notices should accompany that distribution? If modification is not permitted, is there a supported API or upcoming release that forwards this field without modifying SDK code?

The application runs entirely on the user's machine, uses each user's own CDP project and has no maintainer-hosted service or shared credentials.

## Resolution record

Pending. Add an authoritative license/permission reference, the covered package versions, modification/redistribution scope and required notices before marking the release gate passed. If permission is unavailable, change the signer/distribution design explicitly and verify it; do not silently ship an unverified replacement.
