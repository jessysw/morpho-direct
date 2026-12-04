import {
  createPublicClient,
  http,
  encodeAbiParameters,
  keccak256,
  zeroAddress,
  type PublicClient,
  type Hex,
} from 'viem';
import { rpcUrl, type Config } from '../config.js';
import { ToolError, refuse } from '../errors.js';
import {
  ORACLE_SCALE,
  WAD,
  debtAssets,
  decimal,
  ltv,
  liquidationPrice,
  taylorCompounded,
} from '../morpho/math.js';
import {
  CHAIN_ID,
  MARKETS,
  MORPHO,
  TOKENS,
  erc20Abi,
  irmAbi,
  morphoAbi,
  oracleAbi,
  type MarketKey,
  type MarketParams,
  type Asset,
} from './registry.js';

export type Snapshot = {
  block: bigint;
  blockHash: Hex;
  timestamp: bigint;
  account: `0x${string}`;
  market: MarketKey;
  params: MarketParams;
  collateral: bigint;
  borrowShares: bigint;
  debt: bigint;
  price: bigint;
  rate: bigint;
  liquidity: bigint;
  balances: Record<Asset, bigint>;
};
export function client(c: Config, logs = false): PublicClient {
  return createPublicClient({
    cacheTime: 0,
    transport: http(rpcUrl(c, logs), { retryCount: 0, timeout: 15000 }),
  });
}
export async function readSnapshot(
  c: Config,
  market: MarketKey,
  rpc: PublicClient = client(c),
  clock: () => number = Date.now,
): Promise<Snapshot> {
  try {
    refuse(c.markets[market].enabled, 'Market is disabled.');
    if ((await rpc.getChainId()) !== CHAIN_ID)
      throw new ToolError('CHAIN', 'RPC chain ID is not Base (8453).');
    // A load-balanced public RPC can advertise a head before every backend can
    // serve its state. Pin reads two blocks behind that head, still freshness-checked.
    const head = await rpc.getBlock();
    const block = await rpc.getBlock({
      blockNumber: head.number > 2n ? head.number - 2n : head.number,
    });
    if (
      BigInt(Math.floor(clock() / 1000)) - block.timestamp > 120n ||
      block.timestamp > BigInt(Math.floor(clock() / 1000)) + 30n
    )
      throw new ToolError('CHAIN', 'RPC head is stale or has an invalid timestamp.');
    const blockNumber = block.number;
    const registry = MARKETS[market];
    const [params, state, position, priceBalances, eth] = await Promise.all([
      rpc.readContract({
        address: MORPHO,
        abi: morphoAbi,
        functionName: 'idToMarketParams',
        args: [registry.id],
        blockNumber,
      }),
      rpc.readContract({
        address: MORPHO,
        abi: morphoAbi,
        functionName: 'market',
        args: [registry.id],
        blockNumber,
      }),
      rpc.readContract({
        address: MORPHO,
        abi: morphoAbi,
        functionName: 'position',
        args: [registry.id, c.signer.account],
        blockNumber,
      }),
      Promise.all(
        Object.values(TOKENS).map((t) =>
          rpc.readContract({
            address: t.address,
            abi: erc20Abi,
            functionName: 'balanceOf',
            args: [c.signer.account],
            blockNumber,
          }),
        ),
      ),
      rpc.getBalance({ address: c.signer.account, blockNumber }),
    ]);
    const encoded = encodeAbiParameters(
      [
        { type: 'address' },
        { type: 'address' },
        { type: 'address' },
        { type: 'address' },
        { type: 'uint256' },
      ],
      [params.loanToken, params.collateralToken, params.oracle, params.irm, params.lltv],
    );
    refuse(
      keccak256(encoded) === registry.id,
      'Market parameters do not hash to the allowlisted market ID.',
    );
    refuse(
      params.loanToken.toLowerCase() === TOKENS.USDC.address.toLowerCase() &&
        params.collateralToken.toLowerCase() === TOKENS[registry.collateral].address.toLowerCase(),
      'Unexpected market assets.',
    );
    refuse(
      params.oracle !== zeroAddress && params.lltv > 0n && params.lltv < WAD,
      'Invalid market oracle or liquidation threshold.',
    );
    const [price, rate] = await Promise.all([
      rpc.readContract({
        address: params.oracle,
        abi: oracleAbi,
        functionName: 'price',
        blockNumber,
      }),
      params.irm === zeroAddress
        ? Promise.resolve(0n)
        : rpc.readContract({
            address: params.irm,
            abi: irmAbi,
            functionName: 'borrowRateView',
            args: [
              params,
              {
                totalSupplyAssets: state[0],
                totalSupplyShares: state[1],
                totalBorrowAssets: state[2],
                totalBorrowShares: state[3],
                lastUpdate: state[4],
                fee: state[5],
              },
            ],
            blockNumber,
          }),
    ]);
    refuse(price > 0n, 'Oracle price is unavailable or zero.');
    refuse(block.timestamp >= state[4], 'Market update is in the future.');
    const totalBorrowAssets =
      state[2] + (state[2] * taylorCompounded(rate, block.timestamp - state[4])) / WAD;
    refuse(
      (await rpc.getBlock({ blockNumber })).hash === block.hash,
      'Snapshot block changed during reads. Try again.',
    );
    // Interest increases supply and borrow assets equally; cash liquidity is unchanged.
    return {
      block: blockNumber,
      blockHash: block.hash,
      timestamp: block.timestamp,
      account: c.signer.account,
      market,
      params,
      collateral: position[2],
      borrowShares: position[1],
      debt: debtAssets(position[1], totalBorrowAssets, state[3]),
      price,
      rate,
      liquidity: state[0] > state[2] ? state[0] - state[2] : 0n,
      balances: {
        USDC: priceBalances[0]!,
        cbBTC: priceBalances[1]!,
        WETH: priceBalances[2]!,
        ETH: eth,
      },
    };
  } catch (e) {
    if (e instanceof ToolError) throw e;
    throw new ToolError(
      'CHAIN',
      'Cannot read a consistent Base market snapshot. Check your RPC connection.',
    );
  }
}
export function describeSnapshot(s: Snapshot) {
  const symbol = MARKETS[s.market].collateral,
    decimals = TOKENS[symbol].decimals;
  const ratio = ltv(s.debt, s.collateral, s.price);
  return {
    market: s.market,
    account: s.account,
    block: s.block.toString(),
    block_hash: s.blockHash,
    collateral_asset: symbol,
    collateral: decimal(s.collateral, decimals),
    debt_usdc: decimal(s.debt, 6),
    ltv: ratio === null ? null : decimal(ratio),
    lltv: decimal(s.params.lltv),
    oracle_price_usdc: decimal((s.price * 10n ** BigInt(decimals)) / ORACLE_SCALE, 6),
    liquidation_price_usdc: liquidationPrice(s.debt, s.collateral, s.params.lltv, decimals),
    borrow_apr: decimal(s.rate * 31536000n),
    rate_convention: 'instantaneous per-second rate × 365 days; APR, not APY',
    balances: Object.fromEntries(
      Object.entries(s.balances).map(([a, v]) => [
        a,
        decimal(v, a === 'ETH' ? 18 : TOKENS[a as keyof typeof TOKENS].decimals),
      ]),
    ),
    liquidity_usdc: decimal(s.liquidity, 6),
    health:
      s.debt === 0n
        ? 'no-debt'
        : ratio === null
          ? 'unavailable'
          : ratio >= s.params.lltv
            ? 'liquidatable'
            : 'healthy',
  };
}
