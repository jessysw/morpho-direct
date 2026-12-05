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
    if (plan.account_type && plan.account_type !== 'coinbase-smart-wallet') {
      const deployed = Boolean(code && code !== '0x');
      if (deployed !== (plan.account_type === 'safe'))
        throw new ToolError(
          'SIMULATION_FAILED',
          'Account code does not match the configured EOA/Safe type. Delegated EOAs are not supported.',
        );
      // One stateful simulation: approvals/wrapping must feed subsequent calls.
      // Never fall back to independent eth_calls or inject funded balances.
      const request = rpc.request as unknown as (args: {
        method: string;
        params: unknown[];
      }) => Promise<{ calls: { status: string; gasUsed: string }[] }[]>;
      const blocks = await request({
        method: 'eth_simulateV1',
        params: [
          {
            blockStateCalls: [
              {
                calls: plan.calls.map((call) => ({
                  from: plan.account,
                  to: call.to,
                  value: `0x${BigInt(call.value).toString(16)}`,
                  input: call.data,
                })),
              },
            ],
            validation: false,
            traceTransfers: false,
          },
          `0x${block.toString(16)}`,
        ],
      });
      const calls = blocks[0]?.calls;
      if (
        blocks.length !== 1 ||
        calls?.length !== plan.calls.length ||
        calls.some((call) => call.status !== '0x1')
      )
        throw new ToolError(
          'SIMULATION_FAILED',
          'Stateful call simulation failed. Nothing was signed or submitted.',
        );
      const gas = calls.reduce((sum, call) => sum + BigInt(call.gasUsed), 0n);
      return {
        ok: true,
        block: block.toString(),
        gas: gas.toString(),
        gas_limit_override: ((gas * 3n) / 2n + 50000n).toString(),
        checked_at: new Date().toISOString(),
      };
    }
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
      plan.account_type && plan.account_type !== 'coinbase-smart-wallet'
        ? 'Simulation failed. EOA/Safe exports require an RPC supporting eth_simulateV1. Nothing was signed or submitted.'
        : 'Batch simulation failed. Nothing was signed or submitted.',
    );
  }
}
