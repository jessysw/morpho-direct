# Configuration

Generate the current schema with `morpho-direct init`. File selection: `--config`, then `MORPHO_DIRECT_CONFIG`, then `$XDG_CONFIG_HOME/morpho-direct/config.toml` (default `~/.config/...`). State uses `MORPHO_DIRECT_STATE_DIR` or `$XDG_STATE_HOME/morpho-direct` (default `~/.local/state/...`). Keep plan, approve and confirm pointed at the same state directory.

Configuration contains public identities and policy, not private keys or API secrets. RPC URLs are read only from named environment variables. An explicit `--env-file` is supported and requires owner-only permissions; no env file is loaded implicitly. Raw provider errors are suppressed because they may contain URLs or credentials.

The default signer is `unsigned-export` so an initial config cannot silently enable signing. Account addresses must pass strict viem validation. Native gas reserve is 0.0005 ETH; max LTV 0.75; notice LTV 0.70; plan lifetime 600 seconds. Per-action caps apply to all actions, including close. These are software defaults, not financial recommendations.

## Export account types

`signer.account_type` is `coinbase-smart-wallet` by default for existing configs. Select `eoa` for a plain EOA, or `safe` for a deployed Safe. The account must hold the collateral and own the Morpho position. `kind = "unsigned-export"` never signs. EOA/Safe call simulation requires `eth_simulateV1` and checks the whole ordered sequence in one stateful request; there is no unsafe fallback to independent calls. It does not validate wallet signatures/owners or guarantee future inclusion.

`export --format safe --out batch.json` creates the raw Safe Transaction Builder file. `--format generic` creates the ordered generic call file. `--format coinbase` retains the Coinbase `executeBatch` option. Safe receipt verification currently supports `execTransaction`, zero refund, and direct calls or v1.4.1 canonical Base MultiSendCallOnly. UI import and live Safe execution are not claimed as tested.

## CDP browser signer

Install the optional `morpho-direct-cdp` adapter beside the core; see its [npm override and React peer instructions](../packages/cdp/README.md). The page is bundled on first approval into your local owner-only cache. No author service serves it.

Use your **own dedicated CDP project**, an already created/deployed smart account, and the owning email. Configure:

```toml
[signer]
kind = "cdp-embedded"
account = "0xYOUR_ACCOUNT"
cdp_project_id = "YOUR_PROJECT_UUID"
use_paymaster = false
approval_port = 8787
```

In CDP Portal, open **Wallets → Non-custodial Wallet → Clients → Web → Add domain** and register the exact origin `http://localhost:8787`. It is under **Clients**, not the signing/policy controls under Security. A fixed configurable port is intentional: the official guide documents explicit origins, not a reliable arbitrary-port wildcard. Coinbase advises against adding localhost to production projects; use a dedicated local-development project. Any separately reviewed temporary test access must be removed after testing, without changing existing production domains. The listener binds to IPv4 loopback only; if the port is occupied the command fails instead of silently changing origin.

The SDK authenticates directly with Coinbase, using email OTP and its own browser session storage. This tool neither receives OTPs on its local server nor stores signing keys. Sign-out is available on the approval page. The project ID is public configuration, not an API secret. Paymaster usage, availability and billing belong to the user's project; no sponsorship is provided by the author.

Opening the approval page does not send an email. Enter the owning email and press **Send code**; check the status text below the approval controls for acknowledgement or failure. `Check your email for the verification code.` means the provider accepted the request, not that delivery is proven. A generic wallet/network failure can mean the exact scheme, host and port are missing from the project's domain list. Do not repeatedly resend while diagnosing it. If the plan expires during login, create a fresh plan and open its new private URL; reloading a token-free old URL does not restore approval access.

Keep self-funded gas available even with `use_paymaster = true`. In live verification, successful operations used the account's EntryPoint deposit without a paymaster. A transaction may top up that deposit from native ETH; a drop in the wallet's native balance is therefore not necessarily all spent as gas. See the [live observations](verification/live-2026-12-04.md).

[Official CDP user-wallet setup](https://docs.cdp.coinbase.com/wallets/quickstart/user-auth)

## Named receivers

```toml
[receivers.my-usdc]
address = "0xYOUR_BASE_USDC_DEPOSIT_ADDRESS"
assets = ["USDC"]

[receivers.my-eth]
address = "0xYOUR_BASE_ETH_DEPOSIT_ADDRESS"
assets = ["ETH"]

[defaults]
borrow_to = "my-usdc"
withdraw_to.WETH = "my-eth"
```

The examples contain placeholders and are deliberately not valid addresses. Verify the chain, asset and deposit eligibility at your destination. The tool can validate format/allowlist membership, not whether an exchange will credit a deposit. Receiver names are allowed through CLI/MCP; arbitrary destinations are rejected. `self` is reserved for the configured account.

Markets can be disabled or assigned a stricter `max_ltv` in `[markets.cbbtc-usdc]` / `[markets.weth-usdc]`. All market parameters are read from chain and checked against the hardcoded market ID and expected assets. Configuration cannot add a new market or chain.

## JSON and exit codes

Every CLI result has an envelope `{ "schema": "morpho-direct/v1", "data": ... }` or `error`. `--json` emits one compact JSON record to stdout, without human prompts. Approval deliberately refuses JSON/noninteractive mode and never outputs a capability URL through MCP.

Exit codes: 0 success; 2 policy/state refusal; 3 simulation failure; 4 configuration error; 5 chain read failure; 1 unexpected internal error. Large integers and token amounts are strings. LTV is a unit ratio (0.75 means 75%). Rates are explicitly labeled **APR**, not APY; no floating-point conversion is used for financial quantities.
