import { describe, it, expect } from 'vitest';
import { decodeFunctionData } from 'viem';
import { buildPlan, verifyPlan } from '../src/plan.js';
import { erc20Abi, morphoAbi, TOKENS, walletAbi } from '../src/chain/registry.js';
import { units, WAD } from '../src/morpho/math.js';
import { batchCalldata } from '../src/simulate.js';
import { config, snapshot, RECEIVER } from './fixtures.js';

describe('action plans', () => {
  it('builds approve, supply, borrow with an allowlisted destination', () => {
    const p = buildPlan(config(), snapshot(), {
      action: 'borrow',
      market: 'cbbtc-usdc',
      amount: '1500',
      add_collateral: '0.03',
      to: 'my-usdc',
    });
    expect(p.calls).toHaveLength(3);
    expect(decodeFunctionData({ abi: erc20Abi, data: p.calls[0]!.data }).args?.[1]).toBe(
      3_000_000n,
    );
    const decoded = decodeFunctionData({ abi: morphoAbi, data: p.calls[2]!.data });
    expect(decoded.functionName).toBe('borrow');
    expect(decoded.args.at(-1)).toBe(RECEIVER);
    expect(p.flows[1]!.amount).toBe('1500');
    expect(() => verifyPlan(p)).not.toThrow();
    expect(decodeFunctionData({ abi: walletAbi, data: batchCalldata(p) }).args[0]).toHaveLength(3);
  });
  it('repays from 80% to 78% instead of blocking risk reduction', () => {
    const p = buildPlan(config(), snapshot('cbbtc-usdc', { debt: units('80000', 6) }), {
      action: 'repay',
      market: 'cbbtc-usdc',
      amount: '2000',
    });
    expect(p.projection.ltv_after).toBe('0.78');
    expect(p.projection.risk).toBe('reducing');
  });
  it('allows pure collateral addition above the limit, but refuses an unsafe borrow', () => {
    const s = snapshot('cbbtc-usdc', { debt: units('85000', 6) });
    expect(
      buildPlan(config(), s, { action: 'add-collateral', market: s.market, amount: '0.01' })
        .projection.risk,
    ).toBe('reducing');
    expect(() =>
      buildPlan(config(), s, { action: 'borrow', market: s.market, amount: '1' }),
    ).toThrow(/max_ltv/);
  });
  it('repay-all uses shares, revokes residual approval, and can close', () => {
    const s = snapshot(),
      p = buildPlan(config(), s, { action: 'close', market: s.market, to: 'my-btc' });
    const repay = decodeFunctionData({ abi: morphoAbi, data: p.calls[1]!.data });
    expect(repay.functionName).toBe('repay');
    expect(repay.args[1]).toBe(0n);
    expect(repay.args[2]).toBe(s.borrowShares);
    expect(decodeFunctionData({ abi: erc20Abi, data: p.calls[2]!.data }).args?.[1]).toBe(0n);
    expect(p.projection.ltv_after).toBe('0');
  });
  it('wraps only the WETH shortfall and keeps native gas reserve', () => {
    const s = snapshot('weth-usdc', { debt: 0n, borrowShares: 0n });
    const p = buildPlan(config(), s, {
      action: 'borrow',
      market: s.market,
      amount: '100',
      add_collateral: '2.5',
    });
    expect(p.calls[0]!.to).toBe(TOKENS.WETH.address);
    expect(p.calls[0]!.value).toBe((WAD / 2n).toString());
    expect(() =>
      buildPlan(config(), s, { action: 'add-collateral', market: s.market, amount: '3' }),
    ).toThrow(/gas reserve/);
  });
  it('withdraws, unwraps, and sends ETH to the configured ETH receiver', () => {
    const p = buildPlan(config(), snapshot('weth-usdc'), {
      action: 'close',
      market: 'weth-usdc',
      to: 'my-eth',
    });
    expect(p.calls.at(-1)).toMatchObject({
      to: RECEIVER,
      data: '0x',
      value: (10n * WAD).toString(),
    });
    expect(p.flows.at(-1)!.asset).toBe('ETH');
  });
  it('rejects invalid receivers, depleted balances, caps, oracle failures and hash changes', () => {
    const c = config(),
      s = snapshot();
    expect(() =>
      buildPlan(c, s, { action: 'borrow', market: s.market, amount: '1', to: RECEIVER }),
    ).toThrow();
    expect(() =>
      buildPlan(c, s, { action: 'borrow', market: s.market, amount: '1', to: 'my-btc' }),
    ).toThrow(/Receiver/);
    expect(() => buildPlan(c, s, { action: 'borrow', market: s.market, amount: '25001' })).toThrow(
      /cap/,
    );
    expect(() =>
      buildPlan(c, { ...s, price: 0n }, { action: 'repay', market: s.market, amount: '1' }),
    ).toThrow(/oracle/);
    expect(() =>
      buildPlan(
        c,
        { ...s, balances: { ...s.balances, USDC: s.debt } },
        { action: 'close', market: s.market },
      ),
    ).toThrow(/cushion/);
    const p = buildPlan(c, s, { action: 'borrow', market: s.market, amount: '1' });
    p.calls[0]!.value = '1';
    expect(() => verifyPlan(p)).toThrow(/integrity/);
  });
  it('cannot add an increasing withdrawal to a risk-reducing repayment to evade liquidation safety', () => {
    expect(() =>
      buildPlan(config(), snapshot(), {
        action: 'repay',
        market: 'cbbtc-usdc',
        amount: '1',
        withdraw: '0.9',
      }),
    ).toThrow();
  });
  it('does not accept action fields that will be silently ignored', () => {
    expect(() =>
      buildPlan(config(), snapshot(), { action: 'close', market: 'cbbtc-usdc', amount: '2' }),
    ).toThrow();
  });
});
