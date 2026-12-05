import { z } from 'zod';
import { intentSchema } from './plan.js';

const decimal = z.string().regex(/^\d+(\.\d+)?$/);
const integer = z.string().regex(/^\d+$/);
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const hash = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
const hex = z.string().regex(/^0x([0-9a-fA-F]{2})*$/);
const market = z.enum(['cbbtc-usdc', 'weth-usdc']);
const id = z.string().regex(/^pln_[0-9a-f]{64}$/);
const asset = z.enum(['USDC', 'cbBTC', 'WETH', 'ETH']);
export const callSchema = z
  .object({ to: address, value: integer, data: hex, label: z.string() })
  .strict();
export const planSchema = z
  .object({
    schema: z.literal('morpho-direct/plan/v1'),
    plan_id: id,
    created_at: z.iso.datetime(),
    expires_at: z.iso.datetime(),
    chain_id: z.literal(8453),
    account: address,
    account_type: z.enum(['coinbase-smart-wallet', 'eoa', 'safe']).optional(),
    market,
    block: integer,
    block_hash: hash,
    source: z.enum(['cli', 'mcp']),
    intent: intentSchema,
    calls: z.array(callSchema).nonempty(),
    flows: z.array(z.object({ asset, amount: decimal, from: z.string(), to: z.string() }).strict()),
    projection: z
      .object({
        ltv_before: decimal.nullable(),
        ltv_after: decimal,
        lltv: decimal,
        liquidation_price_after: decimal.nullable(),
        risk: z.enum(['increasing', 'reducing', 'unchanged']),
      })
      .strict(),
    warnings: z.array(z.string()),
  })
  .strict();
export const simulationSchema = z
  .object({
    ok: z.literal(true),
    block: integer,
    gas: integer,
    gas_limit_override: integer,
    checked_at: z.iso.datetime(),
  })
  .strict();
export const positionSchema = z
  .object({
    market,
    account: address,
    block: integer,
    block_hash: hash,
    collateral_asset: z.enum(['cbBTC', 'WETH']),
    collateral: decimal,
    debt_usdc: decimal,
    ltv: decimal.nullable(),
    lltv: decimal,
    oracle_price_usdc: decimal,
    liquidation_price_usdc: decimal.nullable(),
    borrow_apr: decimal,
    rate_convention: z.string(),
    balances: z.object({ USDC: decimal, cbBTC: decimal, WETH: decimal, ETH: decimal }).strict(),
    liquidity_usdc: decimal,
    health: z.enum(['no-debt', 'healthy', 'liquidatable', 'unavailable']),
  })
  .strict();
export const operationSchema = z
  .object({
    plan: planSchema,
    state: z.enum([
      'planned',
      'simulated',
      'refused',
      'expired',
      'cancelled',
      'submitting',
      'submitted',
      'unknown',
      'succeeded',
      'reverted',
      'exported',
      'partial',
    ]),
    simulation: simulationSchema.nullable(),
    user_op_hash: hash.nullable(),
    tx_hash: hash.nullable(),
    tx_hashes: z.array(hash).optional(),
    export_format: z.enum(['coinbase', 'generic', 'safe']).nullable().optional(),
    start_block: integer.nullable(),
    attempt_key: z.string().uuid().nullable(),
    outcome: z.record(z.string(), z.unknown()).nullable(),
  })
  .passthrough();
const positions = z.array(positionSchema);
const approvalRequest = z
  .object({
    plan_id: id,
    approve_command: z.string(),
    expires_at: z.iso.datetime(),
    instruction: z.string(),
  })
  .strict();
export const dataSchemas = {
  help: z.object({ help: z.string() }).strict(),
  init: z.object({ config: z.string(), next: z.string() }).strict(),
  markets: positions,
  status: positions,
  plan: operationSchema,
  show: operationSchema,
  approve: operationSchema,
  confirm: operationSchema,
  ops: z.array(operationSchema),
  export: z.union([
    operationSchema.extend({
      execute_batch: hex.optional(),
      format: z.enum(['coinbase', 'generic', 'safe']).optional(),
      artifact: z.record(z.string(), z.unknown()).optional(),
      warning: z.string(),
      calls: z.array(callSchema),
      chain_id: z.literal(8453),
      account: address,
    }),
    z.object({ file: z.string(), state: z.literal('exported') }).strict(),
  ]),
  doctor: z
    .object({
      config: z.string(),
      account: address,
      chain_id: z.literal(8453),
      deployed: z.boolean(),
      signer: z.enum(['cdp-embedded', 'unsigned-export']),
      approval_origin: z.string().nullable(),
      note: z.string(),
      markets: positions,
    })
    .strict(),
  list_markets: positions,
  get_account: z
    .object({ account: address, gas_reserve_eth: decimal, markets: positions })
    .strict(),
  get_position: positions,
  plan_borrow: operationSchema,
  plan_repay: operationSchema,
  plan_add_collateral: operationSchema,
  plan_withdraw_collateral: operationSchema,
  plan_close: operationSchema,
  get_plan: operationSchema,
  request_approval: approvalRequest,
  list_operations: z.array(operationSchema),
  get_operation_status: operationSchema,
};
export type OutputKind = keyof typeof dataSchemas;
export const errorSchema = z
  .object({
    schema: z.literal('morpho-direct/v1'),
    error: z
      .object({
        code: z.enum(['REFUSED', 'SIMULATION_FAILED', 'CONFIG', 'CHAIN', 'STATE', 'INTERNAL']),
        message: z.string(),
        details: z.record(z.string(), z.unknown()).optional(),
      })
      .strict(),
  })
  .strict();
export const outputSchema = z.union([
  ...Object.entries(dataSchemas).map(([kind, schema]) =>
    z
      .object({ schema: z.literal('morpho-direct/v1'), kind: z.literal(kind), data: schema })
      .strict(),
  ),
  errorSchema,
]);
export function response(kind: OutputKind, data: unknown) {
  dataSchemas[kind].parse(data);
  return { schema: 'morpho-direct/v1' as const, kind, data };
}

function percent(value: string | null): string {
  if (value === null) return 'unavailable';
  const [whole = '0', fraction = ''] = value.split('.');
  const n = BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, '0').slice(0, 4));
  return `${n / 100n}.${(n % 100n).toString().padStart(2, '0')}%`;
}
function positionText(p: z.infer<typeof positionSchema>) {
  return `${p.market} · ${p.health}\n  Collateral: ${p.collateral} ${p.collateral_asset} | Debt: ${p.debt_usdc} USDC\n  LTV ≈ ${percent(p.ltv)} | Liquidation LTV: ${percent(p.lltv)}\n  Liquidation price: ${p.liquidation_price_usdc ?? 'unavailable'} USDC | Borrow APR ≈ ${percent(p.borrow_apr)}\n  Wallet: ${Object.entries(
    p.balances,
  )
    .map(([a, n]) => `${n} ${a}`)
    .join(', ')}\n  Read at Base block ${p.block}`;
}
export function humanOutput(kind: OutputKind, value: unknown): string {
  if (['status', 'markets', 'list_markets', 'get_position'].includes(kind))
    return positions.parse(value).map(positionText).join('\n\n');
  const op = operationSchema.safeParse(value);
  if (op.success) {
    const p = op.data.plan;
    const lines = [
      `${p.intent.action} · ${p.market} · ${op.data.state}`,
      `Plan: ${p.plan_id}`,
      `Account: ${p.account}`,
      `LTV ≈ ${percent(p.projection.ltv_before)} → ${percent(p.projection.ltv_after)} (${p.projection.risk})`,
      ...p.flows.map((f) => `  ${f.amount} ${f.asset}: ${f.from} → ${f.to}`),
      ...p.warnings.map((w) => `Warning: ${w}`),
      `Expires: ${p.expires_at}`,
      ...p.calls.map((c, i) => `  ${i + 1}. ${c.label}`),
    ];
    if (op.data.user_op_hash) lines.push(`User operation: ${op.data.user_op_hash}`);
    if (op.data.tx_hash) lines.push(`Transaction: ${op.data.tx_hash}`);
    if ('warning' in op.data) lines.push(`Warning: ${String(op.data.warning)}`);
    if (op.data.state === 'partial')
      lines.push(
        'Partially executed. Do not resume this plan; reconcile pending hashes, then create a new plan from current state.',
      );
    if ('note' in op.data) lines.push(String(op.data.note));
    if (op.data.outcome?.position_read)
      lines.push(`Position observation: ${JSON.stringify(op.data.outcome.position_read, null, 2)}`);
    if (kind === 'show' || kind === 'export')
      lines.push(`Exact calls:\n${JSON.stringify(p.calls, null, 2)}`);
    if (op.data.state === 'simulated')
      lines.push(
        `Next: morpho-direct approve ${p.plan_id}\nNo transaction has been signed or submitted.`,
      );
    if (['submitting', 'submitted', 'unknown', 'exported', 'partial'].includes(op.data.state))
      lines.push(`Next: morpho-direct confirm ${p.plan_id}\nDo not sign this plan again.`);
    return lines.join('\n');
  }
  return JSON.stringify(value, null, 2);
}
