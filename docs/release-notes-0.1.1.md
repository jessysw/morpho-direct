# Version 0.1.1

Corrects the npm installation command for the optional CDP adapter. The override must use the bracketed package key, so npm preserves the dot in `@solana/web3.js`:

```sh
npm pkg set 'overrides[@solana/web3.js].jayson=5.1.0'
npm install morpho-direct@0.1.1 morpho-direct-cdp@0.1.1 react@19.3.1
```

Run these commands in a local installation project with a `package.json`. For an existing project created with the incorrect 0.1.0 command, use a fresh installation project. The adapter's dependency error message still prints the old dotted command; follow the corrected command here. The package-consumer test now runs this exact command and checks the resulting manifest before auditing dependencies and assembling the page.

This release changes package metadata, documentation and the consumer verification script. The borrowing/signing runtime retains the fingerprint of the completed CDP 0.0.134 live check and 14-scenario Base-fork report. No new live EOA/Safe coverage or gas-efficiency improvement is claimed. See the [verification scope](verification/README.md).

The standalone core requires no Coinbase SDK. Browser signing uses the optional adapter, an unmodified npm SDK and a page assembled on the user's machine. Generic EOA and Safe exports use external signing. Requires Node 24.12 or newer within Node 24; experimental and unaudited.
