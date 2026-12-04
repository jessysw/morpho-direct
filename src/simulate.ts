import { encodeFunctionData, type PublicClient } from 'viem';
import { ENTRYPOINT, walletAbi } from './chain/registry.js';
import type { Plan, Simulation } from './plan.js';
import { ToolError } from './errors.js';
export function batchCalldata(plan: Plan) {
  return encodeFunctionData({
    abi: walletAbi,
    functionName: 'executeBatch',
    args: [plan.calls.map((c) => ({ target: c.to, value: BigInt(c.value), data: c.data }))],
  });
}
export async function simulate(plan: Plan, rpc: PublicClient): Promise<Simulation> {
  try {
    const block = await rpc.getBlockNumber();
    const code = await rpc.getCode({ address: plan.account, blockNumber: block });
    if (!code || code === '0x')
      throw new ToolError(
        'SIMULATION_FAILED',
        'A deployed smart account is required. EOA and undeployed-wallet execution are not supported.',
      );
    const gas = await rpc.estimateGas({
      account: ENTRYPOINT,
      to: plan.account,
      data: batchCalldata(plan),
      blockNumber: block,
    });
    return {
      ok: true,
      block: block.toString(),
      gas: gas.toString(),
      gas_limit_override: ((gas * 3n) / 2n + 50000n).toString(),
      checked_at: new Date().toISOString(),
    };
  } catch (e) {
    if (e instanceof ToolError) throw e;
    throw new ToolError(
      'SIMULATION_FAILED',
      'Batch simulation failed. Nothing was signed or submitted.',
    );
  }
}
