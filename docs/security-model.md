# Security model

## Trust boundaries

The user controls the machine, config, state directory, RPC and wallet. This tool has no custody or author-side storage. A local agent can read and plan through MCP. It cannot request execution through this MCP server.

**This is not a security sandbox for a hostile agent with shell/browser/filesystem access.** Such an agent may edit policy, read files, drive the browser, invoke other wallet software or steal browser sessions. `isTrusted` clicks, a typed plan suffix and a TTY requirement are review friction, not cryptographic proof of a human. Use trusted local software and wallet-level controls. A future external signer can provide a stronger independent boundary.

The approval listener binds to IPv4 loopback; exact Host/Origin checks, bearer capability, JSON POST requirements, a short lifetime, CSP, no-referrer and no-store headers reduce cross-site attacks. Capability tokens are not returned to MCP, journaled or included in logs. The browser removes the fragment from history immediately. CDP project IDs are public; OTPs/session tokens remain between the browser SDK and CDP. SDK analytics are explicitly disabled.

An allowlisted receiver proves only local intent, not address ownership or exchange crediting. Onchain market parameters and recomputed IDs bind the plan to known assets/market identities; they do not eliminate oracle, asset issuer, RPC, sequencer or contract risk. A malicious RPC can lie. Consider a trusted RPC, independent review and wallet verification before signing.

## Submission

The program writes durable intent and a fixed idempotency UUID before permitting submission. It never unlocks an uncertain operation for an automatic retry. Signature/call data must match the plan, but the actual SDK wallet/provider remains trusted to sign the requested operation. Inclusion is distinct from execution success. Confirmation verifies calldata and event identity rather than accepting a user-supplied success boolean.

Local state permissions protect against other ordinary OS users, not the same user or administrator. Back up the database privately. Do not copy it between concurrently active installations. Do not delete an unknown operation to get around the lock.

Unsigned exports are reusable data; this tool cannot enforce single execution outside its signing path. EOA sequences, undeployed accounts, arbitrary calldata, generic Safe execution, server-held keys and unattended execution are deliberately unsupported.

## Release claims

No claim of an audit, guaranteed savings, loss prevention, flawless idempotency or guaranteed compatibility is made. Public test fixtures are synthetic. Earlier implementation experience is not represented as new-port live verification. Security fixes are best effort; a license and disclaimer do not eliminate every legal or operational risk.
