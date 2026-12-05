#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { writeFileSync } from 'node:fs';
import { configPath, initConfig, loadConfig, privateEnvFile, statePath } from './config.js';
import { safeError, ToolError } from './errors.js';
import { Store } from './store.js';
import { Service } from './service.js';
import { intentSchema } from './plan.js';
import { MARKETS, type MarketKey } from './chain/registry.js';
import { exportFormatSchema } from './export.js';
import { startMcp } from './mcp.js';
import { startApproval } from './approval/server.js';
import { response, humanOutput, type OutputKind } from './output.js';

const HELP = `morpho-direct — local Morpho borrowing on Base (experimental)

  init                              Write a private config template; never overwrite
  markets                           Read supported markets and rates
  status [--market KEY]             Read positions and balances
  plan borrow --market KEY --amount USDC [--add-collateral AMOUNT] [--to NAME]
  plan repay --market KEY --amount USDC|all [--withdraw AMOUNT|all] [--to NAME]
  plan add-collateral --market KEY --amount AMOUNT
  plan withdraw --market KEY --amount AMOUNT|all [--to NAME]
  plan close --market KEY [--to NAME]
  show PLAN_ID                      Inspect the exact stored plan
  approve PLAN_ID                   Human-only local browser approval (interactive TTY)
  export PLAN_ID [--format coinbase|generic|safe] [--out FILE]
                                    Unsigned export; never broadcasts
  confirm PLAN_ID [--tx HASH ...] [--user-op HASH]
  ops [--limit N]                    Local operation journal
  doctor                            Check configuration, RPC and deployed smart account
  mcp                               Local stdio MCP; read/plan-only

Global options: --json --config FILE --env-file FILE --help
Supported market keys: cbbtc-usdc, weth-usdc
Run approve with the same config/environment/state directory as plan.
No author-hosted service, telemetry, Coinbase transfer API or private key storage.
`;
let store: Store | undefined;
let json = process.argv.includes('--json');
let outputKind: OutputKind = 'help';
function output(data: unknown) {
  const envelope = response(outputKind, data);
  process.stdout.write(`${json ? JSON.stringify(envelope) : humanOutput(outputKind, data)}\n`);
}
try {
  const { values: v, positionals: p } = parseArgs({
    allowPositionals: true,
    strict: true,
    options: {
      json: { type: 'boolean' },
      help: { type: 'boolean' },
      config: { type: 'string' },
      'env-file': { type: 'string' },
      market: { type: 'string' },
      amount: { type: 'string' },
      'add-collateral': { type: 'string' },
      withdraw: { type: 'string' },
      to: { type: 'string' },
      out: { type: 'string' },
      tx: { type: 'string', multiple: true },
      format: { type: 'string' },
      'user-op': { type: 'string' },
      limit: { type: 'string' },
    },
  });
  json = Boolean(v.json);
  const command = p[0] ?? 'help';
  outputKind = v.help ? 'help' : (command as OutputKind);
  if (v.help || command === 'help') {
    if (json) output({ help: HELP });
    else process.stdout.write(HELP);
  } else {
    const extra: Record<string, string[]> = {
      init: [],
      markets: [],
      status: ['market'],
      plan: ['market', 'amount', 'add-collateral', 'withdraw', 'to'],
      show: [],
      approve: [],
      export: ['out', 'format'],
      confirm: ['tx', 'user-op'],
      ops: ['limit'],
      doctor: [],
      mcp: [],
    };
    if (!Object.hasOwn(extra, command))
      throw new ToolError('CONFIG', 'Unknown command. Run --help.');
    if (p.length !== (['plan', 'show', 'approve', 'export', 'confirm'].includes(command) ? 2 : 1))
      throw new ToolError('CONFIG', 'Unexpected or missing positional argument. Run --help.');
    for (const key of Object.keys(v))
      if (!['json', 'help', 'config', 'env-file', ...extra[command]!].includes(key))
        throw new ToolError('CONFIG', 'Option is not supported by this command.');
    if (v['env-file']) privateEnvFile(v['env-file'], v.config);
    if (command === 'init')
      output({
        config: initConfig(v.config),
        next: 'Edit your account and signer settings, set the RPC environment variable, then run doctor.',
      });
    else {
      const config = loadConfig(v.config);
      store = new Store(statePath());
      const id = p[1];
      if (id && command !== 'plan' && !/^pln_[a-f0-9]{64}$/.test(id))
        throw new ToolError('CONFIG', 'Invalid plan ID.');
      // Journal reads work offline: do not construct an RPC client for them.
      if (command === 'show') output(store.get(id!));
      else if (command === 'ops') {
        if (v.limit && !/^\d+$/.test(v.limit))
          throw new ToolError('CONFIG', 'limit must be an integer.');
        output(store.list(Number(v.limit ?? '20')));
      } else {
        const service = new Service(config, store);
        if (v.market && !Object.hasOwn(MARKETS, v.market))
          throw new ToolError('CONFIG', 'Unsupported market key.');
        switch (command) {
          case 'markets':
          case 'status':
            output(await service.status(v.market as MarketKey | undefined));
            break;
          case 'plan': {
            const parsed = intentSchema.safeParse({
              action: id,
              market: v.market,
              amount: v.amount,
              add_collateral: v['add-collateral'],
              withdraw: v.withdraw,
              to: v.to,
            });
            if (!parsed.success) throw new ToolError('CONFIG', 'Invalid plan options. Run --help.');
            output(await service.plan(parsed.data));
            break;
          }
          case 'doctor': {
            const markets = await service.status();
            const code = await service.rpc.getCode({ address: config.signer.account });
            output({
              config: configPath(v.config),
              account: config.signer.account,
              chain_id: 8453,
              deployed: Boolean(code && code !== '0x'),
              signer: config.signer.kind,
              approval_origin:
                config.signer.kind === 'cdp-embedded'
                  ? `http://localhost:${config.signer.approval_port}`
                  : null,
              note: 'RPC reads verified. CDP ownership, allowed origin, funding and live signing must be verified by the user. APR is not APY.',
              markets,
            });
            if (Boolean(code && code !== '0x') !== (config.signer.account_type !== 'eoa'))
              process.exitCode = 4;
            break;
          }
          case 'export': {
            const parsed = exportFormatSchema.safeParse(v.format ?? 'coinbase');
            if (!parsed.success) throw new ToolError('CONFIG', 'Unknown export format.');
            const data = await service.export(id!, parsed.data);
            if (v.out) {
              writeFileSync(v.out, JSON.stringify(data.artifact, null, 2), {
                flag: 'wx',
                mode: 0o600,
              });
              output({ file: v.out, state: 'exported' });
            } else output(data);
            break;
          }
          case 'confirm':
            output(await service.confirm(id!, v.tx, v['user-op']));
            break;
          case 'approve': {
            const previous = await service.reconcileApproval(id!);
            if (previous) {
              output(previous);
              break;
            }
            if (json || !process.stdin.isTTY)
              throw new ToolError(
                'REFUSED',
                'Approval requires a human terminal. No JSON/noninteractive signing mode exists.',
              );
            const approval = await startApproval(service, id!);
            process.stderr.write(
              `Open this private local URL in your browser (do not paste it into an agent):\n${approval.url}\n`,
            );
            await approval.closed;
            output(store.get(id!));
            break;
          }
          case 'mcp': {
            await startMcp(service);
            store = undefined;
            break;
          }
        }
      }
    }
  }
} catch (e) {
  let cause = e;
  if (
    e &&
    typeof e === 'object' &&
    'code' in e &&
    typeof e.code === 'string' &&
    e.code.startsWith('ERR_PARSE_ARGS_')
  )
    cause = new ToolError('CONFIG', 'Invalid command arguments. Run --help.');
  const error = safeError(cause);
  const result = JSON.stringify({ schema: 'morpho-direct/v1', error });
  (json ? process.stdout : process.stderr).write(`${result}\n`);
  process.exitCode =
    ({ REFUSED: 2, STATE: 2, SIMULATION_FAILED: 3, CONFIG: 4, CHAIN: 5 } as Record<string, number>)[
      error.code
    ] ?? 1;
} finally {
  store?.close();
}
