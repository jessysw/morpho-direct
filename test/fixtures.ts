import type { Address, Hex, PublicClient } from 'viem';
import { validateConfig, type Config } from '../src/config.js';
import type { Snapshot } from '../src/chain/read.js';
import { TOKENS, type MarketKey } from '../src/chain/registry.js';
import { units, WAD } from '../src/morpho/math.js';
import { Service } from '../src/service.js';
import { Store } from '../src/store.js';
import type { Simulation } from '../src/plan.js';

// Synthetic identities: no personal accounts, RPC credentials or production state.
export const ACCOUNT = '0x1111111111111111111111111111111111111111' as Address;
export const RECEIVER = '0x2222222222222222222222222222222222222222' as Address;
export const HASH = `0x${'ab'.repeat(32)}` as Hex;
export const TX = `0x${'cd'.repeat(32)}` as Hex;
export function config(): Config {
  return validateConfig({
    schema: 1,
    chain: { chain_id: 8453 },
    signer: { kind: 'unsigned-export', account: ACCOUNT },
    receivers: {
      'my-usdc': { address: RECEIVER, assets: ['USDC'] },
      'my-eth': { address: RECEIVER, assets: ['ETH'] },
      'my-btc': { address: RECEIVER, assets: ['cbBTC'] },
    },
    limits: { max_collateral_withdraw_per_action: { cbBTC: '2', WETH: '20' } },
  });
}
export function snapshot(
  market: MarketKey = 'cbbtc-usdc',
  overrides: Partial<Snapshot> = {},
): Snapshot {
  const eth = market === 'weth-usdc';
  return {
    block: 123456n,
    blockHash: HASH,
    timestamp: BigInt(Math.floor(Date.now() / 1000)),
    account: ACCOUNT,
    market,
    params: {
      loanToken: TOKENS.USDC.address,
      collateralToken: TOKENS[eth ? 'WETH' : 'cbBTC'].address,
      oracle: RECEIVER,
      irm: RECEIVER,
      lltv: 860000000000000000n,
    },
    collateral: units(eth ? '10' : '1', eth ? 18 : 8),
    borrowShares: 40_000_000_000_000_000n,
    debt: units('40000', 6),
    price: eth ? 4_000n * 10n ** 24n : 100_000n * 10n ** 34n,
    rate: 1585489599n,
    liquidity: units('1000000', 6),
    balances: { USDC: units('100000', 6), cbBTC: units('1', 8), WETH: 2n * WAD, ETH: WAD },
    ...overrides,
  };
}
export const SIMULATION: Simulation = {
  ok: true,
  block: '123457',
  gas: '226104',
  gas_limit_override: '389156',
  checked_at: new Date().toISOString(),
};
export function service(s = snapshot(), cfg = config(), store = new Store(':memory:')) {
  return new Service(
    cfg,
    store,
    async () => s,
    {} as PublicClient,
    async () => SIMULATION,
  );
}
