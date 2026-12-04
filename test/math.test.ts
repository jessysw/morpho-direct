import { describe, it, expect } from 'vitest';
import { MarketUtils } from '@morpho-org/blue-sdk';
import {
  WAD,
  ceilDiv,
  decimal,
  debtAssets,
  ltv,
  liquidationPrice,
  repayMinimum,
  taylorCompounded,
  units,
} from '../src/morpho/math.js';

describe('exact arithmetic', () => {
  it('preserves values beyond Number precision', () => {
    expect(units('9007199254740993.123456', 6)).toBe(9007199254740993123456n);
    expect(decimal(units('0.000000000000000001', 18), 18)).toBe('0.000000000000000001');
    expect(units('1.0000000', 6)).toBe(1000000n);
  });
  it.each([
    '1e10',
    '-1',
    'NaN',
    'Infinity',
    '.2',
    '0.0000001',
    '1;send',
    '9'.repeat(101),
  ])('rejects invalid USDC amount %s', (input) => expect(() => units(input, 6)).toThrow());
  it('repay cushion always rounds upward to a reachable base unit', () => {
    expect(repayMinimum(1n)).toBe(2n);
    expect(repayMinimum(6_000_001n)).toBe(6_000_122n);
  });
  it('matches Morpho SDK share conversions across boundary and large values', () => {
    for (const shares of [0n, 1n, 999999n, 10n ** 18n, 2n ** 96n]) {
      for (const assets of [0n, 1n, 1000000000000n]) {
        const totalShares = 10n ** 24n;
        expect(debtAssets(shares, assets, totalShares)).toBe(
          MarketUtils.toBorrowAssets(shares, {
            totalBorrowAssets: assets,
            totalBorrowShares: totalShares,
          }),
        );
      }
    }
  });
  it('uses Morpho integer Taylor compounding, including its truncation', () => {
    const rate = 1585489599n,
      elapsed = 3600n,
      assets = 1000000000000n;
    const accrued = MarketUtils.getAccruedInterest(
      rate,
      {
        totalSupplyAssets: assets * 2n,
        totalSupplyShares: 2n * 10n ** 18n,
        totalBorrowAssets: assets,
        fee: 0n,
      },
      elapsed,
    );
    expect((assets * taylorCompounded(rate, elapsed)) / WAD).toBe(accrued.interest);
  });
  it('scales cbBTC oracle prices and liquidation prices correctly', () => {
    expect(ltv(80000n * 10n ** 6n, 10n ** 8n, 100000n * 10n ** 34n)).toBe((8n * WAD) / 10n);
    expect(liquidationPrice(40000n * 10n ** 6n, 10n ** 8n, (86n * WAD) / 100n, 8)).toBe(
      '46511.627907',
    );
    expect(ltv(1n, 0n, WAD)).toBeNull();
    expect(ltv(0n, 0n, WAD)).toBe(0n);
    expect(ceilDiv(5n, 2n)).toBe(3n);
  });
});
