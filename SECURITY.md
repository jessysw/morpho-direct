# Security

This project is experimental, unaudited and maintained on a best-effort basis. There is no SLA or bug bounty.

Use GitHub's **Report a vulnerability** feature on this repository for private disclosure. If private reporting is unavailable, open an issue requesting a private contact channel **without including exploit details, keys, session tokens, private RPC URLs or account logs**.

Relevant reports include unexpected fund movement, receiver/policy bypasses, secret exposure, duplicate submission and approval-boundary failures. Include the version, a minimal synthetic reproduction and expected/actual behavior. Do not test an exploit against someone else's wallet or a live funded account.

Never post secrets in issues or pull requests. If a credential is exposed, revoke it at its issuer; removing an issue does not revoke it. See [the security model](docs/security-model.md) for the exact trust boundaries.
