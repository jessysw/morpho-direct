# morpho-direct

**A local borrowing toolkit for Morpho on Base.** One core, a CLI for people and scripts, and a read/plan-only MCP server for agents.

[![Checks](https://github.com/jessysw/morpho-direct/actions/workflows/ci.yml/badge.svg)](https://github.com/jessysw/morpho-direct/actions/workflows/ci.yml)

**Version 0.1.1 · experimental and unaudited.** User-signed Base mainnet borrow → partial repay → close round trips were completed on both supported markets on 2026-12-04. This is not an audit or a production safety guarantee. Those round trips cover the old runtime. A separate [user-signed collateral-addition operation](docs/verification/cdp-upgrade-2026-12-05.md) verified the new unmodified CDP 0.0.134 adapter on 2026-12-05. Read the [verification scope and limits](docs/verification/live-2026-12-04.md).

## Why this exists

Borrowing has plenty of interfaces. The difficult part of a small integration is getting the details right: interest between reads, repayment shares, decimal precision, atomic calls, transaction outcomes, and a crash after submission.

This project makes those details visible and testable. It adapts borrowing flows developed in a private trading system into a standalone tool. The earlier system's real-world experience informs the implementation; it does **not** establish that this new implementation is verified.

Direct Morpho calls avoid the loan-processing fee of an intermediary borrowing interface. **Market interest and network gas still apply**, along with liquidation, oracle, smart-contract and underlying-asset risks. No fixed saving or borrowing rate is promised. This tool does not call Coinbase's managed Borrow API or charge an author fee.

## Boundaries

- Runs on **your** machine. No author-hosted backend, account system, telemetry or log upload.
- Uses **your** RPC and, optionally, **your** CDP project. No shared service credentials.
- Never accepts or stores a private key. The CDP signer authenticates in the user's browser.
- MCP can read, build plans and simulate. It has **no sign, execute or send tool**.
- The optional approval page binds only to `127.0.0.1`. It is a temporary local UI, not a hosted service.
- One supported chain (Base, `8453`); two reviewed-in-code market IDs (cbBTC/USDC and WETH/USDC).
- No Coinbase account API access in v0.1. Fund the wallet manually. The optional transfer adapter is future work.
- No trading strategies, unattended borrowing, Coinbase-app loan management or built-in EOA/Safe signing. EOA and Safe calls can be exported for external signing.

Local software still contacts your RPC and Coinbase CDP when used. Blockchain activity is public. Your agent/model provider may receive tool outputs such as addresses and balances. Nothing is sent to the author by this software.

## Install

Requires **Node.js 24 (24.12 or newer)** and npm. Node's built-in SQLite avoids a native addon; its API is still evolving in Node 24. The supported Node range and CI are deliberately narrow.

The optional CDP adapter depends on Coinbase's Frontend SDK. Its pinned npm artifacts do not specify a license; this repository does not relicense or redistribute that SDK. See [third-party notices](THIRD_PARTY_NOTICES.md) before building/distributing a bundle. The optional adapter assembles locally from npm dependencies; neither package distributes the SDK.

Install the core in a local project. It has no Coinbase SDK dependency:

```sh
mkdir my-morpho && cd my-morpho
npm init -y
npm install morpho-direct@0.1.1
npx morpho-direct --help
```

For browser signing with CDP, add the optional adapter in the **same project**. npm applies dependency overrides only from the consuming project's manifest:

```sh
npm pkg set 'overrides[@solana/web3.js].jayson=5.1.0'
npm install morpho-direct-cdp@0.1.1 react@19.3.1
```

Use `npx morpho-direct` in place of `morpho-direct` in the examples below. Global adapter installation is not a tested setup.

To build from source instead:

```sh
git clone https://github.com/jessysw/morpho-direct.git
cd morpho-direct
npm ci --ignore-scripts
npm run build
node dist/cli.js --help
```

Use `node /absolute/path/to/morpho-direct/dist/cli.js` in place of `morpho-direct` in the examples below. Alternatively, `npm link --ignore-scripts` installs the local command.

```sh
morpho-direct init
# Edit ~/.config/morpho-direct/config.toml with YOUR account.
# Set the RPC environment variable through your preferred secret manager.
export MORPHO_DIRECT_RPC_URL="https://YOUR_BASE_RPC"
morpho-direct doctor
morpho-direct status --json
```

`init` creates a mode-0600 template and never overwrites a file. It does not create a wallet or send any transaction. `doctor` verifies chain/market reads and deployment; it cannot verify ownership or fund the account. See [configuration](docs/configuration.md).

## A complete CDP workflow

Start with an **already deployed Coinbase Smart Wallet-compatible account** on Base. Have collateral in that account, USDC for repayment, and ETH for gas. Requesting sponsorship does not guarantee it: the live verification used self-funded gas despite requesting a paymaster. The CDP workflow requires a deployed compatible smart account; external EOA and Safe signing use the export workflow described below.

```sh
morpho-direct plan borrow --market cbbtc-usdc --add-collateral 0.03 --amount 1500
morpho-direct show pln_REPLACE_WITH_RETURNED_ID

# Human terminal only; configure your own CDP project first:
morpho-direct approve pln_REPLACE_WITH_RETURNED_ID

# A submitted hash is not proof of success:
morpho-direct confirm pln_REPLACE_WITH_RETURNED_ID

morpho-direct plan repay --market cbbtc-usdc --amount 250
morpho-direct plan close --market cbbtc-usdc
```

Machine output uses `schema: "morpho-direct/v1"` and a `kind` discriminator; published [JSON schemas](schemas/) cover CLI and MCP results. Funding refusals include exact required, available and missing amounts.

Each `plan` returns an immutable plan ID, exact calls, fund flows, projected LTV, liquidation price, expiry and simulation result. `approve` prints a private local URL to the human terminal. Review the page, authenticate with your own CDP project, type the plan suffix, and click **Approve & sign**. No terminal `--yes` bypass exists.

Other actions: `plan add-collateral`, `plan withdraw`, and `plan repay --amount all --withdraw all`. Default receivers are your own account. Named external receivers must be configured with permitted assets. With a WETH position, an ETH receiver triggers withdraw → unwrap → send; the default self receiver keeps WETH.

`export PLAN_ID --format coinbase|generic|safe --out unsigned.json` writes the unsigned artifact directly (no CLI response envelope). The default `coinbase` format retains `executeBatch`. Generic exports contain ordered calls; Safe exports use Transaction Builder's raw-calldata BatchFile format. Set `signer.account_type = "eoa"` or `"safe"` before planning with those accounts; their RPC must support stateful `eth_simulateV1`. No transaction is broadcast by export.

Confirm sequential transactions with `confirm PLAN_ID --tx HASH1 --tx HASH2`, in execution order. A proven subset is `partial`; pending hashes keep the local lock. Never resume/sign the remaining calls from a partially executed plan: reconcile known transactions, then create a fresh plan from current state. Exported files can be copied, so local software cannot enforce external one-time use. See the [tested signer matrix](docs/design.md#signer-support) for limits, including Safe encodings.

## Use with an agent

Configure a local stdio MCP process in a client that supports it:

```json
{
  "mcpServers": {
    "morpho-direct": {
      "command": "node",
      "args": ["/absolute/path/to/morpho-direct/dist/cli.js", "mcp"],
      "env": {
        "MORPHO_DIRECT_CONFIG": "/absolute/path/to/your/config.toml"
      }
    }
  }
}
```

Pass your RPC environment variable securely to the client process. Do not paste private RPC URLs or credentials into chat. The MCP server has no network listener. It offers 12 tools: markets/account/position reads, five plan actions, plan/operation reads, and `request_approval` (which returns only a **command for the human**).

An appropriate prompt: “Read my position and prepare a plan to repay 500 USDC. Explain the before/after LTV. Do not execute it.”

MCP restrictions are an application boundary, not a sandbox against an agent with independent shell/browser access to your machine. See the [threat model](docs/security-model.md).

## Failure recovery

Local plans and events live in `~/.local/state/morpho-direct/ops.sqlite` (owner-only permissions). Submission intent and a stable CDP idempotency key are committed **before** the browser can call the provider. Only one outstanding submission/export is permitted per state directory.

If submission times out or the browser closes, run `ops` and `confirm`. An unknown outcome stays locked. If the callback hash was lost, recover it from wallet history:

```sh
morpho-direct confirm PLAN_ID --user-op 0xUSER_OPERATION_HASH
# or
morpho-direct confirm PLAN_ID --tx 0xTRANSACTION_HASH
```

Repeated `approve` on a submitted or uncertain operation reconciles its status without signing again. Confirmation records the resulting position (or a separate read-unavailable result); a later RPC failure does not erase a proven transaction outcome. It verifies the account, exact batch, canonical receipt and EntryPoint event; it waits for three block inclusions. It never retries a financial operation. There is intentionally no automatic “reset unknown and resend” command. See [recovery limits](docs/design.md).

## Develop

```sh
npm run check          # types, lint, offline unit/integration tests, unbundled workspace build
npm run test:browser   # local mock wallet flow + real bundle rendering; no real signing
npm run test:package   # check both tarballs and an isolated consumer; no publication
npm audit
# Optional: install Anvil v1.10.1, then run the pinned local fork:
ANVIL_BIN=/absolute/path/to/anvil npm run test:fork
```

Tests cross-check integer debt and interest calculations against the official Morpho SDK. They cover reducing risk above policy limits, allowances, ETH wrapping, concurrency, failed simulations, MCP protocol behavior and loopback request validation. The pinned Base-fork suite executes both market lifecycles against real forked contracts, including signed EntryPoint validation, share repayment and atomic rollback. None of these tests substitutes for an audit or user-authorized live CDP verification. See the [design acceptance matrix](docs/acceptance.md) and [release procedure](docs/releasing.md).

[Design](docs/design.md) · [Configuration](docs/configuration.md) · [Security model](docs/security-model.md) · [SDK dependency notes](docs/cdp-sdk-patch.md) · [Verification](docs/verification/README.md)

## License and maintenance

Apache-2.0. Copyright 2026 jessysw. Contributions welcome; maintenance is best effort, with no SLA, support commitment or bug bounty. See [SECURITY.md](SECURITY.md) for private vulnerability reporting. Unofficial; not affiliated with, endorsed by or sponsored by Morpho or Coinbase. No third-party logos are used.
