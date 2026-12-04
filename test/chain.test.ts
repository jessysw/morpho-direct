import { describe, expect, it, vi } from 'vitest';
import type { PublicClient } from 'viem';
import { readSnapshot } from '../src/chain/read.js';
import { ENTRYPOINT, TOKENS } from '../src/chain/registry.js';
import { simulate, batchCalldata } from '../src/simulate.js';
import { buildPlan } from '../src/plan.js';
import { config, snapshot, HASH } from './fixtures.js';

function reader(
  options: { stale?: boolean; reorg?: boolean; wrongChain?: boolean; wrongAsset?: boolean } = {},
) {
  let blockCalls = 0;
  const params = {
    loanToken: options.wrongAsset ? TOKENS.cbBTC.address : TOKENS.USDC.address,
    collateralToken: TOKENS.WETH.address,
    oracle: '0xFEa2D58cEfCb9fcb597723c6bAE66fFE4193aFE4',
    irm: '0x46415998764C29aB2a25CbeA6254146D50D22687',
    lltv: 860000000000000000n,
  };
  const mock = {
    getChainId: vi.fn(async () => (options.wrongChain ? 1 : 8453)),
    getBlock: vi.fn(async (arg?: { blockNumber?: bigint }) => ({
      number: arg?.blockNumber ?? 100n,
      timestamp: BigInt(Math.floor(Date.now() / 1000) - (options.stale ? 121 : 4)),
      hash: options.reorg && ++blockCalls >= 3 ? `0x${'ef'.repeat(32)}` : HASH,
    })),
    getBalance: vi.fn(async () => 10n ** 18n),
    readContract: vi.fn(async ({ functionName }: { functionName: string }) => {
      switch (functionName) {
        case 'idToMarketParams':
          return params;
        case 'market':
          return [
            1000000000000n,
            1000000000000000000n,
            100000000n,
            100000000000000n,
            BigInt(Math.floor(Date.now() / 1000) - 10),
            0n,
          ];
        case 'position':
          return [0n, 1000000000000n, 10n ** 18n];
        case 'balanceOf':
          return 1000000n;
        case 'price':
          return 1500n * 10n ** 24n;
        case 'borrowRateView':
          return 1500000000n;
        default:
          throw new Error('Unexpected call');
      }
    }),
  };
  return { mock, rpc: mock as unknown as PublicClient };
}
describe('chain snapshot and execution simulation', () => {
  it('pins every state read and verifies market identity and the canonical block', async () => {
    const { rpc, mock } = reader();
    const state = await readSnapshot(config(), 'weth-usdc', rpc);
    expect(state.block).toBe(98n);
    expect(state.debt).toBeGreaterThanOrEqual(1000000n);
    for (const [arg] of mock.readContract.mock.calls)
      expect(arg).toHaveProperty('blockNumber', 98n);
    expect(mock.getBlock).toHaveBeenLastCalledWith({ blockNumber: 98n });
  });
  it.each([
    { stale: true },
    { reorg: true },
    { wrongChain: true },
    { wrongAsset: true },
  ])('refuses inconsistent chain data: %j', async (options) => {
    await expect(readSnapshot(config(), 'weth-usdc', reader(options).rpc)).rejects.toThrow();
  });
  it('simulates the exact batch from EntryPoint and refuses EOAs and reverts', async () => {
    const plan = buildPlan(config(), snapshot(), {
      action: 'borrow',
      market: 'cbbtc-usdc',
      amount: '1',
    });
    const mock = {
      getBlockNumber: async () => 123456n,
      getCode: async () => '0x1234',
      estimateGas: vi.fn(async () => 226104n),
    };
    const result = await simulate(plan, mock as unknown as PublicClient);
    expect(result.gas_limit_override).toBe('389156');
    expect(mock.estimateGas).toHaveBeenCalledWith({
      account: ENTRYPOINT,
      to: plan.account,
      data: batchCalldata(plan),
      blockNumber: 123456n,
    });
    mock.getCode = async () => '0x';
    await expect(simulate(plan, mock as unknown as PublicClient)).rejects.toThrow(/deployed/);
    mock.getCode = async () => '0x1234';
    mock.estimateGas.mockRejectedValueOnce(new Error('secret RPC provider details'));
    await expect(simulate(plan, mock as unknown as PublicClient)).rejects.toThrow(
      'Batch simulation failed. Nothing was signed or submitted.',
    );
  });
});
