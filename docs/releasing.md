# Release procedure

The repository is currently a source development preview. npm publishing is intentionally blocked by `package.private` and `release-gates.json`.

1. Run `npm run check`, `npm run test:browser`, `npm run test:fork`, and `npm run test:package`. The package test installs a local tarball into an empty temporary consumer, audits its resolved runtime dependencies and checks the installed CLI/MCP; it does not publish. Browser-only SDK dependencies are bundled at build time, so users do not install a second SDK tree. A repository audit alone is insufficient because npm applies overrides only in the consuming root package ([npm documentation](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/)).
2. Review the design acceptance matrix, dependency/license record, runtime changes and reproducible fork report. Complete the real-wallet runbook with separate user authorization for the concrete transactions.
3. Record authoritative SDK redistribution/modification permission and applicable notices. Record real-wallet evidence and matching runtime fingerprint. A later runtime/dependency change invalidates earlier evidence; rerun affected checks.
4. Set the stable version only after these gates pass. Update the package lock metadata and README; MCP reads the package version automatically. Set `private` to `false` explicitly. Run `npm run release:check`; all gates must pass.
5. Configure npm trusted publishing for repository `jessysw/morpho-direct`, workflow `release.yml`, environment `npm-release`. Explicitly permit direct publishing if the trusted-publisher configuration defaults to staged publishing only. No npm token belongs in this repo. If the package has not been initialized yet, follow npm's current package/trusted-publisher setup before dispatch; the workflow does not claim this external setup is complete.
6. Manually dispatch **Publish reviewed release** for the reviewed commit. It repeats checks, requires OIDC provenance and publishes only on explicit dispatch. Inspect the registry integrity/provenance record before publishing the matching GitHub release and installation announcement.

The workflow cannot decide whether a license is sufficient or whether public evidence has the user's consent. Those records must be reviewed before marking their gates passed. There is no release on an ordinary push or tag.

Official references: [npm provenance](https://docs.npmjs.com/generating-provenance-statements), [npm trusted publishing](https://docs.npmjs.com/trusted-publishers).
