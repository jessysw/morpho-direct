import { describe, it, expect } from 'vitest';
import {
  encodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  parseAbi,
  type PublicClient,
} from 'viem';
import { ENTRYPOINT, userOpAbi } from '../src/chain/registry.js';
import { confirm } from '../src/confirm.js';
import { batchCalldata } from '../src/simulate.js';
import { service, HASH, TX, ACCOUNT, RECEIVER } from './fixtures.js';
const abi = parseAbi([
  'struct UserOperation { address sender; uint256 nonce; bytes initCode; bytes callData; uint256 callGasLimit; uint256 verificationGasLimit; uint256 preVerificationGas; uint256 maxFeePerGas; uint256 maxPriorityFeePerGas; bytes paymasterAndData; bytes signature; }',
  'function handleOps(UserOperation[] ops,address beneficiary)',
]);
describe('confirmation evidence', () => {
  it('does not resolve an uncertain SDK submission with an unrelated direct-wallet execution', async () => {
    const s = service(),
      op = await s.plan({ action: 'borrow', market: 'cbbtc-usdc', amount: '1' });
    s.store.beginSubmission(op.plan.plan_id, '123456');
    s.store.transition(op.plan.plan_id, ['submitting'], 'unknown');
    const rpc = {
      getChainId: async () => 8453,
      getBlockNumber: async () => 123470n,
      getBlock: async () => ({ hash: HASH }),
      getTransaction: async () => ({ to: ACCOUNT, input: batchCalldata(op.plan) }),
      getTransactionReceipt: async () => ({
        blockNumber: 123460n,
        blockHash: HASH,
        status: 'success',
      }),
    } as unknown as PublicClient;
    try {
      await expect(confirm(s.config, s.store, op.plan.plan_id, { tx: TX }, rpc)).rejects.toThrow(
        /EntryPoint/,
      );
      expect(s.store.get(op.plan.plan_id).state).toBe('unknown');
    } finally {
      s.store.close();
    }
  });
  it.each([
    true,
    false,
  ])('uses UserOperationEvent.success=%s, not just successful receipt inclusion', async (success) => {
    const s = service(),
      op = await s.plan({ action: 'borrow', market: 'cbbtc-usdc', amount: '1' });
    s.store.beginSubmission(op.plan.plan_id, '123456');
    s.store.submitted(op.plan.plan_id, HASH);
    const calldata = encodeFunctionData({
      abi,
      functionName: 'handleOps',
      args: [
        [
          {
            sender: ACCOUNT,
            nonce: 7n,
            initCode: '0x',
            callData: batchCalldata(op.plan),
            callGasLimit: 300000n,
            verificationGasLimit: 100000n,
            preVerificationGas: 10000n,
            maxFeePerGas: 1n,
            maxPriorityFeePerGas: 1n,
            paymasterAndData: '0x',
            signature: '0x',
          },
        ],
        RECEIVER,
      ],
    });
    const rpc = {
      getChainId: async () => 8453,
      getBlockNumber: async () => 123470n,
      getTransaction: async () => ({ to: ENTRYPOINT, input: calldata }),
      getBlock: async () => ({ hash: HASH }),
      getTransactionReceipt: async () => ({
        blockNumber: 123460n,
        blockHash: HASH,
        status: 'success',
        gasUsed: 100n,
        effectiveGasPrice: 2n,
        logs: [
          {
            address: ENTRYPOINT,
            topics: encodeEventTopics({
              abi: userOpAbi,
              eventName: 'UserOperationEvent',
              args: { userOpHash: HASH, sender: ACCOUNT, paymaster: RECEIVER },
            }),
            data: encodeAbiParameters(
              [{ type: 'uint256' }, { type: 'bool' }, { type: 'uint256' }, { type: 'uint256' }],
              [7n, success, 200n, 100n],
            ),
          },
        ],
      }),
    } as unknown as PublicClient;
    try {
      const result = await confirm(s.config, s.store, op.plan.plan_id, { tx: TX }, rpc);
      expect(result.state).toBe(success ? 'succeeded' : 'reverted');
    } finally {
      s.store.close();
    }
  });
  it('rejects an unrelated transaction even if it succeeded', async () => {
    const s = service(),
      op = await s.plan({ action: 'borrow', market: 'cbbtc-usdc', amount: '1' });
    s.store.export(op.plan.plan_id);
    const rpc = {
      getChainId: async () => 8453,
      getBlockNumber: async () => 123470n,
      getBlock: async () => ({ hash: HASH }),
      getTransaction: async () => ({ to: RECEIVER, input: '0x' }),
      getTransactionReceipt: async () => ({
        blockNumber: 123460n,
        blockHash: HASH,
        status: 'success',
      }),
    } as unknown as PublicClient;
    try {
      await expect(confirm(s.config, s.store, op.plan.plan_id, { tx: TX }, rpc)).rejects.toThrow(
        /exported batch/,
      );
    } finally {
      s.store.close();
    }
  });
  it('retains uncertainty when the callback hash was lost', async () => {
    const s = service(),
      op = await s.plan({ action: 'borrow', market: 'cbbtc-usdc', amount: '1' });
    s.store.beginSubmission(op.plan.plan_id, '123456');
    const rpc = {
      getChainId: async () => 8453,
      getBlockNumber: async () => 123470n,
    } as unknown as PublicClient;
    try {
      expect((await confirm(s.config, s.store, op.plan.plan_id, {}, rpc)).state).toBe('unknown');
      expect(() => s.store.beginSubmission(op.plan.plan_id, '123460')).toThrow();
    } finally {
      s.store.close();
    }
  });
});
