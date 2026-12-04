# Contributing

Small, reviewable improvements to the local Base borrowing workflow are welcome. Keep hosting, telemetry, shared credentials, unattended execution and generic trading strategies outside this repository's scope.

Use Node 24.12 or newer in the Node 24 series, `npm ci --ignore-scripts`, and `npm run check`. Browser checks require Chrome locally or `npx playwright install chromium`, followed by `npm run test:browser`. Tests use synthetic fixtures; never add personal accounts, keys, provider URLs, real state databases or private-system history.

For protocol changes, explain the exact calls, rounding, policy impact and failure recovery. Include meaningful tests for changed behavior. Do not use real funds or shared production credentials in CI. External signer integration and dependency updates require explicit review of their trust and license boundaries.

The repository's code is Apache-2.0. Contributions are submitted under that license. Dependencies retain their own licenses/terms. No CLA or support SLA is currently required or offered. Report vulnerabilities privately using [SECURITY.md](SECURITY.md).
