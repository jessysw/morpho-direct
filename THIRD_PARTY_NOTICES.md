# Third-party notices

This project uses third-party software under its own licenses. The lockfile records exact resolved versions. No Morpho or Coinbase trademarks or logos are licensed by this repository.

| Direct dependency | License | Purpose |
| --- | --- | --- |
| viem | MIT | RPC, ABI and Ethereum types |
| @coinbase/cdp-core | No license metadata/text in pinned npm artifact; see below | User-owned browser wallet signer |
| @modelcontextprotocol/sdk | MIT | Local stdio MCP |
| @iarna/toml | ISC | Local configuration parsing |
| zod | MIT | Input/config validation |
| React | MIT | CDP state-library peer dependency |

Development dependencies include the Morpho Blue SDK (MIT; used only for test cross-checks, not imported into shipped runtime), TypeScript (Apache-2.0), esbuild (MIT), Vitest (MIT), Biome (MIT/Apache-2.0), Playwright (Apache-2.0), and Node type declarations (MIT).

The pinned `@coinbase/cdp-core@0.0.134` and `@coinbase/cdp-api-client` artifacts do not supply a license identifier or license text. We do **not** infer their license from the separate `coinbase/cdp-sdk` repository. The [official Frontend SDK documentation](https://coinbase.github.io/cdp-web/) describes installation and integration, but is not treated here as a redistribution license. Using CDP also requires the user's own project and applicable Coinbase terms.

This repository publishes original integration source and dependency references, not a vendored SDK or compiled browser bundle. `dist/` and `node_modules/` are ignored. The split adapter imports the SDK from npm and assembles locally on the user’s machine. Release gates verify that neither tarball contains Coinbase SDK code and that no SDK patch is applied. Missing SDK metadata is not treated as an open-source license; see the engineering decision in docs/sdk-license-review.md.

The optional adapter declares the browser SDK as an npm dependency and React as a peer. They are assembled into a browser bundle only on the user's machine; that bundle and its cache are excluded from both published packages. The local assembly preserves available legal comments. `scripts/collect-licenses.mjs` collects license texts for the core's Node runtime dependencies into `dist/third-party-licenses/`; the adapter's dependencies retain their own installed metadata and license files. No third-party source history is imported into this repository.
