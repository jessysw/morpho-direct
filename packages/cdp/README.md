# morpho-direct-cdp

Optional local browser signer adapter for `morpho-direct`. Version 0.1.1; experimental and unaudited.

This package contains our approval UI and loopback server. It obtains unmodified `@coinbase/cdp-core@0.0.134` through npm. On the first approval it assembles a browser page from locally installed dependencies in an owner-only cache. Subsequent approvals verify input/output hashes before reusing it. There is no hosted service or remote script CDN.

The published tarball must not contain SDK source, a bundled SDK, node_modules or a cache. React is an explicit peer. npm ignores overrides inside dependencies. In your installation project (the same directory as the core installation):

```sh
npm pkg set 'overrides[@solana/web3.js].jayson=5.1.0'
npm install morpho-direct@0.1.1 morpho-direct-cdp@0.1.1 react@19.3.1
```

Use the bracketed package key exactly as shown: a dotted `npm pkg set` path incorrectly splits `web3.js`. The dependency error text in this runtime still shows that old dotted command; use the corrected command above. For an existing installation with the wrong override, start a clean local installation project.

The adapter refuses to assemble with a different resolved Jayson version. It never rewrites your manifest automatically. Global adapter installation is not a tested setup. Users obtain dependency code directly from npm.

The core loads this adapter only for `kind = "cdp-embedded"`. Use your own CDP project, allow its exact localhost origin, and sign with the email owning the configured smart account. See the main repository's configuration and verification documents. Coinbase's SDK and services remain subject to their own terms; this package's Apache-2.0 license covers our original integration code only.
