import { ToolError } from '../errors.js';

export const WAD = 10n ** 18n;
export const ORACLE_SCALE = 10n ** 36n;
export const VIRTUAL_SHARES = 1_000_000n;
export const MAX_UINT256 = 2n ** 256n - 1n;
export function ceilDiv(a: bigint, b: bigint): bigint {
  if (a < 0n || b <= 0n) throw new ToolError('REFUSED', 'Invalid unsigned division.');
  return (a + b - 1n) / b;
}
export function units(input: string, decimals: number): bigint {
  if (input.length > 100 || !/^\d+(\.\d+)?$/.test(input))
    throw new ToolError('REFUSED', 'Amount must be a nonnegative decimal string.');
  const [whole = '0', fraction = ''] = input.split('.');
  if (fraction.replace(/0+$/, '').length > decimals)
    throw new ToolError('REFUSED', `Amount exceeds ${decimals} decimal places.`);
  const value =
    BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt(fraction.slice(0, decimals).padEnd(decimals, '0') || '0');
  if (value > MAX_UINT256) throw new ToolError('REFUSED', 'Amount exceeds uint256.');
  return value;
}
export function decimal(value: bigint, decimals = 18): string {
  const scale = 10n ** BigInt(decimals);
  const tail = (value % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${value / scale}${tail ? `.${tail}` : ''}`;
}
export function taylorCompounded(rate: bigint, elapsed: bigint): bigint {
  const first = rate * elapsed;
  const second = (first * first) / (2n * WAD);
  const third = (second * first) / (3n * WAD);
  return first + second + third;
}
export function debtAssets(shares: bigint, assets: bigint, totalShares: bigint): bigint {
  return ceilDiv(shares * (assets + 1n), totalShares + VIRTUAL_SHARES);
}
export function ltv(debt: bigint, collateral: bigint, price: bigint): bigint | null {
  if (debt === 0n) return 0n;
  const value = (collateral * price) / ORACLE_SCALE;
  return value > 0n ? ceilDiv(debt * WAD, value) : null;
}
export function liquidationPrice(
  debt: bigint,
  collateral: bigint,
  lltv: bigint,
  collateralDecimals: number,
): string | null {
  if (debt === 0n) return '0';
  if (collateral === 0n || lltv === 0n) return null;
  // USDC base units per whole collateral token, conservatively rounded up.
  return decimal(ceilDiv(debt * WAD * 10n ** BigInt(collateralDecimals), collateral * lltv), 6);
}
export const repayMinimum = (debt: bigint) => ceilDiv(debt * 100002n, 100000n);
export const repayAllowance = (debt: bigint) => ceilDiv(debt * 100020n, 100000n);
