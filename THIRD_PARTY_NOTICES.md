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

The pinned `@coinbase/cdp-core@0.0.133` and `@coinbase/cdp-api-client` artifacts do not supply a license identifier or license text. We do **not** infer their license from the separate `coinbase/cdp-sdk` repository. The [official Frontend SDK documentation](https://coinbase.github.io/cdp-web/) describes installation and integration, but is not treated here as a redistribution license. Using CDP also requires the user's own project and applicable Coinbase terms.

This repository publishes original integration source and dependency references, not a vendored SDK or compiled browser bundle. `dist/` and `node_modules/` are ignored. `package.json` is marked `private` to block npm publication. Verify the Frontend SDK's applicable licensing and redistribution terms before distributing bundled binaries/packages or enabling a package release. Missing metadata is an unresolved release gate, not a claim that the dependency is open source.

The browser SDK and React are build dependencies: they are included in the browser bundle rather than installed again as Node CLI dependencies. The browser build preserves any available bundled legal comments in `dist/approval/page.js.LEGAL.txt` when such comments are present. `scripts/collect-licenses.mjs` collects license texts for Node runtime dependencies and packages found in the browser build input manifest, including build-only SDK dependencies, into `dist/third-party-licenses/`. Those texts remain authoritative. No third-party source history is imported into this repository.
