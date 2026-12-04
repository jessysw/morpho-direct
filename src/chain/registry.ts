import { getAddress, parseAbi, type Address, type Hex } from 'viem';

export const CHAIN_ID = 8453;
export const MORPHO = getAddress('0xbbbbbbbbbb9cc5e90e3b3af64bdaf62c37eeffcb');
export const ENTRYPOINT = getAddress('0x5ff137d4b0fdcd49dca30c7cf57e578a026d2789');
export const TOKENS = {
  USDC: { address: getAddress('0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'), decimals: 6 },
  cbBTC: { address: getAddress('0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf'), decimals: 8 },
  WETH: { address: getAddress('0x4200000000000000000000000000000000000006'), decimals: 18 },
} as const;
export type Asset = keyof typeof TOKENS | 'ETH';
export const MARKETS = {
  'cbbtc-usdc': {
    id: '0x9103c3b4e834476c9a62ea009ba2c884ee42e94e6e314a26f04d312434191836' as Hex,
    collateral: 'cbBTC',
  },
  'weth-usdc': {
    id: '0x8793cf302b8ffd655ab97bd1c695dbd967807e8367a65cb2f4edaf1380ba1bda' as Hex,
    collateral: 'WETH',
  },
} as const;
export type MarketKey = keyof typeof MARKETS;
export type MarketParams = {
  loanToken: Address;
  collateralToken: Address;
  oracle: Address;
  irm: Address;
  lltv: bigint;
};
export const morphoAbi = parseAbi([
  'struct MarketParams { address loanToken; address collateralToken; address oracle; address irm; uint256 lltv; }',
  'function idToMarketParams(bytes32) view returns (MarketParams)',
  'function market(bytes32) view returns (uint128 totalSupplyAssets, uint128 totalSupplyShares, uint128 totalBorrowAssets, uint128 totalBorrowShares, uint128 lastUpdate, uint128 fee)',
  'function position(bytes32,address) view returns (uint256 supplyShares, uint128 borrowShares, uint128 collateral)',
  'function supplyCollateral(MarketParams,uint256,address,bytes)',
  'function borrow(MarketParams,uint256,uint256,address,address) returns (uint256,uint256)',
  'function repay(MarketParams,uint256,uint256,address,bytes) returns (uint256,uint256)',
  'function withdrawCollateral(MarketParams,uint256,address,address)',
]);
export const erc20Abi = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
]);
export const wethAbi = parseAbi(['function deposit() payable', 'function withdraw(uint256)']);
export const oracleAbi = parseAbi(['function price() view returns (uint256)']);
export const irmAbi = parseAbi([
  'struct MarketParams { address loanToken; address collateralToken; address oracle; address irm; uint256 lltv; }',
  'struct Market { uint128 totalSupplyAssets; uint128 totalSupplyShares; uint128 totalBorrowAssets; uint128 totalBorrowShares; uint128 lastUpdate; uint128 fee; }',
  'function borrowRateView(MarketParams,Market) view returns (uint256)',
]);
export const walletAbi = parseAbi([
  'struct Call { address target; uint256 value; bytes data; }',
  'function executeBatch(Call[] calls) payable',
]);
export const userOpAbi = parseAbi([
  'event UserOperationEvent(bytes32 indexed userOpHash, address indexed sender, address indexed paymaster, uint256 nonce, bool success, uint256 actualGasCost, uint256 actualGasUsed)',
]);
