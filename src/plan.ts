import { createHash } from 'node:crypto';
import { encodeFunctionData, type Address, type Hex } from 'viem';
import { z } from 'zod';
import {
  MARKETS,
  MORPHO,
  TOKENS,
  erc20Abi,
  morphoAbi,
  wethAbi,
  type Asset,
  type MarketKey,
} from './chain/registry.js';
import type { Snapshot } from './chain/read.js';
import { type Config, maxLtv, receiver } from './config.js';
import { refuse, ToolError } from './errors.js';
import {
  decimal,
  liquidationPrice,
  ltv,
  repayAllowance,
  repayMinimum,
  units,
} from './morpho/math.js';

const quantity = z
  .string()
  .max(100)
  .regex(/^\d+(\.\d+)?$/);
export const intentSchema = z
  .object({
    action: z.enum(['borrow', 'repay', 'add-collateral', 'withdraw', 'close']),
    market: z.enum(['cbbtc-usdc', 'weth-usdc']),
    amount: z.union([quantity, z.literal('all')]).optional(),
    add_collateral: quantity.optional(),
    withdraw: z.union([quantity, z.literal('all')]).optional(),
    to: z
      .string()
      .regex(/^[a-z][a-z0-9-]{0,63}$/)
      .optional(),
  })
  .strict();
export type Intent = z.infer<typeof intentSchema>;
export type Call = { to: Address; value: string; data: Hex; label: string };
export type Plan = {
  schema: 'morpho-direct/plan/v1';
  plan_id: string;
  created_at: string;
  expires_at: string;
  chain_id: 8453;
  account: Address;
  account_type?: Config['signer']['account_type'];
  market: MarketKey;
  block: string;
  block_hash: Hex;
  source: 'cli' | 'mcp';
  intent: Intent;
  calls: Call[];
  flows: { asset: Asset; amount: string; from: string; to: string }[];
  projection: {
    ltv_before: string | null;
    ltv_after: string;
    lltv: string;
    liquidation_price_after: string | null;
    risk: 'increasing' | 'reducing' | 'unchanged';
  };
  warnings: string[];
};
export type Simulation = {
  ok: true;
  block: string;
  gas: string;
  gas_limit_override: string;
  checked_at: string;
};
export function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
    .join(',')}}`;
}
export function planHash(value: Omit<Plan, 'plan_id'>): string {
  return `pln_${createHash('sha256').update(canonical(value)).digest('hex')}`;
}
export function verifyPlan(plan: Plan): void {
  const { plan_id, ...body } = plan;
  refuse(plan_id === planHash(body), 'Plan integrity check failed.');
}
function approve(asset: keyof typeof TOKENS, amount: bigint): Call {
  return {
    to: TOKENS[asset].address,
    value: '0',
    label: `Approve at most ${decimal(amount, TOKENS[asset].decimals)} ${asset} to Morpho`,
    data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [MORPHO, amount] }),
  };
}
export function buildPlan(
  c: Config,
  s: Snapshot,
  input: unknown,
  source: 'cli' | 'mcp' = 'cli',
  now = new Date(),
): Plan {
  const parsed = intentSchema.safeParse(input);
  if (!parsed.success)
    throw new ToolError(
      'REFUSED',
      'Invalid action inputs. Amounts are decimal strings; destinations are allowlist names.',
    );
  const i = parsed.data;
  refuse(
    i.market === s.market && s.account.toLowerCase() === c.signer.account.toLowerCase(),
    'Snapshot account or market mismatch.',
  );
  refuse(c.markets[i.market].enabled, 'Market is disabled.');
  refuse(s.price > 0n, 'A readable nonzero oracle price is required.');
  const asset = MARKETS[i.market].collateral,
    decimals = TOKENS[asset].decimals;
  refuse(
    s.params.collateralToken.toLowerCase() === TOKENS[asset].address.toLowerCase() &&
      s.params.loanToken.toLowerCase() === TOKENS.USDC.address.toLowerCase(),
    'Market assets mismatch.',
  );
  refuse(
    maxLtv(c, i.market) < s.params.lltv,
    'Configured max_ltv must be below the market liquidation threshold.',
  );
  let add = 0n,
    borrow = 0n,
    repay = 0n,
    withdraw = 0n;
  let all = false;
  if (i.action === 'borrow') {
    refuse(i.amount !== 'all' && !i.withdraw, 'Borrow accepts amount and add_collateral only.');
    borrow = units(i.amount ?? '0', 6);
    add = units(i.add_collateral ?? '0', decimals);
  } else if (i.action === 'add-collateral') {
    refuse(
      i.amount && i.amount !== 'all' && !i.add_collateral && !i.withdraw && !i.to,
      'Add collateral requires an explicit amount only.',
    );
    add = units(i.amount, decimals);
  } else if (i.action === 'withdraw') {
    refuse(i.amount && !i.add_collateral && !i.withdraw, 'Withdraw requires an amount or all.');
    withdraw = i.amount === 'all' ? s.collateral : units(i.amount, decimals);
  } else {
    refuse(!i.add_collateral, 'Repay and close cannot add collateral.');
    if (i.action === 'close')
      refuse(!i.amount && !i.withdraw, 'Close computes all debt and collateral automatically.');
    else refuse(i.amount, 'Repay requires an amount or all.');
    all = i.action === 'close' || i.amount === 'all';
    repay = all ? s.debt : units(i.amount!, 6);
    withdraw =
      i.action === 'close' || i.withdraw === 'all'
        ? s.collateral
        : units(i.withdraw ?? '0', decimals);
  }
  refuse(add + borrow + repay + withdraw > 0n, 'Nothing to do.');
  refuse(repay <= s.debt, 'Partial repayment exceeds debt; use all.');
  refuse(withdraw <= s.collateral, 'Withdrawal exceeds collateral.');
  refuse(borrow <= units(c.limits.max_borrow_per_action, 6), 'Borrow exceeds the per-action cap.');
  refuse(
    withdraw <= units(c.limits.max_collateral_withdraw_per_action[asset], decimals),
    'Withdrawal exceeds the per-action cap, including close.',
  );
  refuse(borrow <= s.liquidity, 'Market liquidity cannot cover this borrow.');
  let wrap = 0n;
  if (asset === 'WETH' && add > s.balances.WETH) wrap = add - s.balances.WETH;
  const reserve = units(c.limits.gas_reserve_eth, 18);
  const funding: { asset: Asset; required: string; available: string; missing: string }[] = [];
  const need = (symbol: Asset, required: bigint, precision: number) => {
    const available = s.balances[symbol];
    if (required > available)
      funding.push({
        asset: symbol,
        required: decimal(required, precision),
        available: decimal(available, precision),
        missing: decimal(required - available, precision),
      });
  };
  if (asset === 'cbBTC') need('cbBTC', add, 8);
  if (wrap > 0n) need('ETH', wrap + reserve, 18);
  need('USDC', all && repay > 0n ? repayMinimum(s.debt) : repay, 6);
  if (funding.length)
    throw new ToolError(
      'REFUSED',
      `Insufficient balance: ${funding.map((f) => `add ${f.missing} ${f.asset}`).join(', ')}. Requirements include the repayment cushion and any ETH gas reserve.`,
      { funding },
    );
  const before = ltv(s.debt, s.collateral, s.price);
  const after = ltv(s.debt + borrow - repay, s.collateral + add - withdraw, s.price);
  refuse(after !== null, 'Resulting LTV cannot be computed.');
  const pureReducing = borrow === 0n && withdraw === 0n && (add > 0n || repay > 0n);
  const closed = s.debt + borrow - repay === 0n;
  const reducing = pureReducing || closed || (before !== null && after < before);
  // Equal-LTV actions that increase debt/withdraw collateral still obey the limit.
  if (!reducing) refuse(after <= maxLtv(c, i.market), 'Resulting LTV exceeds max_ltv.');
  if (!pureReducing && !closed)
    refuse(after < s.params.lltv, 'Resulting position remains eligible for liquidation.');
  const calls: Call[] = [],
    flows: Plan['flows'] = [],
    warnings: string[] = [];
  const call = (label: string, data: Hex, to: Address = MORPHO, value = 0n) =>
    calls.push({ to, value: value.toString(), data, label });
  const flow = (a: Asset, n: bigint, from: string, to: string) =>
    flows.push({ asset: a, amount: decimal(n, a === 'ETH' ? 18 : TOKENS[a].decimals), from, to });
  if (wrap > 0n) {
    call(
      `Wrap ${decimal(wrap, 18)} ETH`,
      encodeFunctionData({ abi: wethAbi, functionName: 'deposit' }),
      TOKENS.WETH.address,
      wrap,
    );
    flow('ETH', wrap, s.account, 'WETH');
  }
  if (add > 0n) {
    calls.push(approve(asset, add));
    call(
      `Supply ${decimal(add, decimals)} ${asset}`,
      encodeFunctionData({
        abi: morphoAbi,
        functionName: 'supplyCollateral',
        args: [s.params, add, s.account, '0x'],
      }),
    );
    flow(asset, add, s.account, 'Morpho');
  }
  if (borrow > 0n) {
    const to = receiver(c, i.to ?? c.defaults.borrow_to, 'USDC');
    call(
      `Borrow ${decimal(borrow, 6)} USDC to ${to}`,
      encodeFunctionData({
        abi: morphoAbi,
        functionName: 'borrow',
        args: [s.params, borrow, 0n, s.account, to],
      }),
    );
    flow('USDC', borrow, 'Morpho', to);
  }
  if (repay > 0n) {
    calls.push(approve('USDC', all ? repayAllowance(s.debt) : repay));
    call(
      all
        ? 'Repay all borrow shares (interest accrues until inclusion)'
        : `Repay ${decimal(repay, 6)} USDC`,
      encodeFunctionData({
        abi: morphoAbi,
        functionName: 'repay',
        args: [s.params, all ? 0n : repay, all ? s.borrowShares : 0n, s.account, '0x'],
      }),
    );
    flow('USDC', repay, s.account, 'Morpho');
    if (all) {
      warnings.push(
        `Repay-all amount is an estimate. Approval ceiling: ${decimal(repayAllowance(s.debt), 6)} USDC. Exceeding it reverts.`,
      );
      calls.push(approve('USDC', 0n));
    }
  }
  if (withdraw > 0n) {
    const name = i.to ?? c.defaults.withdraw_to[asset];
    const unwrap =
      asset === 'WETH' &&
      Boolean(name && name !== 'self' && c.receivers[name]?.assets.includes('ETH'));
    const to = receiver(c, name, unwrap ? 'ETH' : asset);
    call(
      `Withdraw ${decimal(withdraw, decimals)} ${asset}`,
      encodeFunctionData({
        abi: morphoAbi,
        functionName: 'withdrawCollateral',
        args: [s.params, withdraw, s.account, unwrap ? s.account : to],
      }),
    );
    if (unwrap) {
      call(
        `Unwrap ${decimal(withdraw, 18)} WETH`,
        encodeFunctionData({ abi: wethAbi, functionName: 'withdraw', args: [withdraw] }),
        TOKENS.WETH.address,
      );
      call(`Send ${decimal(withdraw, 18)} ETH to ${to}`, '0x', to, withdraw);
    }
    flow(unwrap ? 'ETH' : asset, withdraw, 'Morpho', to);
  }
  if (after >= units(c.limits.notice_ltv, 18))
    warnings.push('Projected LTV is at or above notice_ltv.');
  if (after >= maxLtv(c, i.market) && reducing)
    warnings.push(
      'Risk is reduced but LTV remains at or above max_ltv. Further risk reduction may be necessary.',
    );
  if (before !== null && before >= s.params.lltv)
    warnings.push(
      'Current position is eligible for liquidation. This plan cannot prevent a competing liquidation.',
    );
  const body: Omit<Plan, 'plan_id'> = {
    schema: 'morpho-direct/plan/v1',
    created_at: now.toISOString(),
    expires_at: new Date(now.getTime() + c.limits.plan_ttl_seconds * 1000).toISOString(),
    chain_id: 8453,
    account: s.account,
    account_type: c.signer.account_type,
    market: s.market,
    block: s.block.toString(),
    block_hash: s.blockHash,
    source,
    intent: i,
    calls,
    flows,
    projection: {
      ltv_before: before === null ? null : decimal(before),
      ltv_after: decimal(after),
      lltv: decimal(s.params.lltv),
      liquidation_price_after: liquidationPrice(
        s.debt + borrow - repay,
        s.collateral + add - withdraw,
        s.params.lltv,
        decimals,
      ),
      risk: reducing ? 'reducing' : before === after ? 'unchanged' : 'increasing',
    },
    warnings,
  };
  return { ...body, plan_id: planHash(body) };
}
