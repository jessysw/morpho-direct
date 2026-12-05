import { describe, it, expect, vi } from 'vitest';
import {
  encodeFunctionData,
  keccak256,
  toBytes,
  encodeAbiParameters,
  type PublicClient,
  type Hex,
} from 'viem';
import { config, snapshot, service, HASH, ACCOUNT, RECEIVER } from './fixtures.js';
import { buildPlan } from '../src/plan.js';
import { exportArtifact } from '../src/export.js';
import { simulate } from '../src/simulate.js';
import { confirm } from '../src/confirm.js';
import { safeAbi } from '../src/confirm-external.js';

const hashes = ['a1', 'a2', 'a3', 'a4'].map((s) => `0x${s.repeat(32)}` as Hex);
async function setup(type: 'eoa' | 'safe' = 'eoa') {
  const c = config();
  c.signer.account_type = type;
  const s = service(snapshot(), c);
  const op = await s.plan({ action: 'add-collateral', market: 'cbbtc-usdc', amount: '0.000001' });
  const result = await s.export(op.plan.plan_id, type === 'safe' ? 'safe' : 'generic');
  const transactions = op.plan.calls.map((call, i) => ({
    hash: hashes[i],
    from: ACCOUNT,
    to: call.to,
    value: BigInt(call.value),
    input: call.data,
    nonce: i,
  }));
  const receipts = op.plan.calls.map((_, i) => ({
    transactionHash: hashes[i],
    blockNumber: 123460n + BigInt(i),
    blockHash: HASH,
    transactionIndex: 0,
    status: 'success',
    gasUsed: 100n,
    logs: [] as unknown[],
  }));
  const rpc = {
    getChainId: async () => 8453,
    getBlockNumber: async () => 123480n,
    getBlock: async () => ({ hash: HASH }),
    getCode: async () => (type === 'eoa' ? '0x' : '0x1234'),
    getTransaction: async ({ hash }: { hash: string }) =>
      transactions[hashes.indexOf(hash as Hex)]!,
    getTransactionReceipt: async ({ hash }: { hash: string }) =>
      receipts[hashes.indexOf(hash as Hex)]!,
  };
  return { s, op, result, transactions, receipts, rpc, id: op.plan.plan_id };
}
describe('unsigned exports and stateful simulation', () => {
  it('hashes the account type and exports ordered raw calls without converting amounts to numbers', () => {
    const c = config();
    c.signer.account_type = 'eoa';
    const p = buildPlan(c, snapshot(), {
      action: 'add-collateral',
      market: 'cbbtc-usdc',
      amount: '0.000001',
    });
    const x = exportArtifact(p, 'generic');
    expect(x.artifact).toMatchObject({
      chain_id: 8453,
      account_type: 'eoa',
      atomic: false,
      calls: p.calls.map(({ to, value, data }) => ({ to, value, data })),
    });
    c.signer.account_type = 'safe';
    expect(buildPlan(c, snapshot(), p.intent).plan_id).not.toBe(p.plan_id);
    expect(() => exportArtifact(p, 'safe')).toThrow(/account_type/);
    expect(() => exportArtifact(p, 'coinbase')).toThrow(/Coinbase/);
  });
  it('writes Safe BatchFile shape in raw-calldata mode, with no envelope or invented checksum', async () => {
    const { s, op, result } = await setup('safe');
    try {
      expect(result.artifact).toEqual({
        version: '1.0',
        chainId: '8453',
        createdAt: Date.parse(op.plan.created_at),
        meta: {
          name: `morpho-direct ${op.plan.plan_id}`,
          description: result.warning,
          createdFromSafeAddress: ACCOUNT,
        },
        transactions: op.plan.calls.map(({ to, value, data }) => ({ to, value, data })),
      });
    } finally {
      s.store.close();
    }
  });
  it('simulates dependent calls in one eth_simulateV1 request and fails closed on missing support or failed calls', async () => {
    const { s, op } = await setup();
    const request = vi.fn(async () => [
      { calls: op.plan.calls.map(() => ({ status: '0x1', gasUsed: '0x64' })) },
    ]);
    const rpc = {
      getCode: async () => undefined,
      getBlockNumber: async () => 123460n,
      request,
    } as unknown as PublicClient;
    try {
      expect((await simulate(op.plan, rpc)).gas).toBe('200');
      expect(request.mock.calls[0]).toMatchObject([
        {
          method: 'eth_simulateV1',
          params: [
            {
              validation: false,
              blockStateCalls: [
                {
                  calls: op.plan.calls.map((call) => ({
                    from: ACCOUNT,
                    to: call.to,
                    value: '0x0',
                    input: call.data,
                  })),
                },
              ],
            },
            '0x1e244',
          ],
        },
      ]);
      request.mockResolvedValueOnce([{ calls: [{ status: '0x0', gasUsed: '0x1' }] }]);
      await expect(simulate(op.plan, rpc)).rejects.toThrow(/simulation failed/);
      request.mockRejectedValueOnce(new Error('method unavailable secret-provider-url'));
      await expect(simulate(op.plan, rpc)).rejects.toThrow(/eth_simulateV1/);
    } finally {
      s.store.close();
    }
  });
});
describe('multi-hash reconciliation', () => {
  it('persists a partial prefix across reconciliation, blocks re-signing, and completes on the full ordered list', async () => {
    const { s, id, rpc } = await setup();
    try {
      const first = await confirm(
        s.config,
        s.store,
        id,
        { tx: [hashes[0]!] },
        rpc as unknown as PublicClient,
      );
      expect(first.state).toBe('partial');
      expect(first.outcome).toMatchObject({
        successful_calls: 1,
        total_calls: 2,
        unresolved: false,
      });
      await expect(s.export(id, 'generic')).rejects.toThrow(/cannot be signed again/);
      const second = await confirm(
        s.config,
        s.store,
        id,
        { tx: hashes.slice(0, 2) },
        rpc as unknown as PublicClient,
      );
      expect(second.state).toBe('succeeded');
      expect(second.tx_hashes).toEqual(hashes.slice(0, 2));
    } finally {
      s.store.close();
    }
  });
  it.each([
    'sender',
    'target',
    'data',
    'value',
    'nonce',
    'order',
    'duplicate',
    'old',
    'wrong-chain',
  ] as const)('refuses %s mismatches without confirming the plan', async (kind) => {
    const { s, id, transactions, receipts, rpc } = await setup();
    const supplied = hashes.slice(0, 2);
    if (kind === 'sender') transactions[0]!.from = RECEIVER;
    if (kind === 'target') transactions[0]!.to = RECEIVER;
    if (kind === 'data') transactions[0]!.input = '0x';
    if (kind === 'value') transactions[0]!.value = 1n;
    if (kind === 'nonce') transactions[1]!.nonce = 0;
    if (kind === 'order') receipts[1]!.blockNumber = receipts[0]!.blockNumber - 1n;
    if (kind === 'duplicate') supplied[1] = supplied[0]!;
    if (kind === 'old') receipts[0]!.blockNumber = 1n;
    if (kind === 'wrong-chain') rpc.getChainId = async () => 1;
    try {
      await expect(
        confirm(s.config, s.store, id, { tx: supplied }, rpc as unknown as PublicClient),
      ).rejects.toThrow();
      expect(s.store.get(id).state).toBe('exported');
    } finally {
      s.store.close();
    }
  });
  it('keeps the operation locked when a later supplied transaction is still pending', async () => {
    const { s, id, rpc } = await setup();
    const get = rpc.getTransactionReceipt;
    rpc.getTransactionReceipt = async ({ hash }) => {
      if (hash === hashes[1]) throw new Error('pending');
      return get({ hash });
    };
    try {
      expect(
        (
          await confirm(
            s.config,
            s.store,
            id,
            { tx: hashes.slice(0, 2) },
            rpc as unknown as PublicClient,
          )
        ).outcome,
      ).toMatchObject({ unresolved: true });
      const next = await s.plan({ action: 'borrow', market: 'cbbtc-usdc', amount: '1' });
      await expect(s.export(next.plan.plan_id, 'generic')).rejects.toThrow(/previous active/);
      rpc.getTransactionReceipt = get;
      expect((await confirm(s.config, s.store, id, {}, rpc as unknown as PublicClient)).state).toBe(
        'succeeded',
      );
    } finally {
      s.store.close();
    }
  });
  it('reports partial when approval succeeds but the following supply reverts', async () => {
    const { s, id, receipts, rpc } = await setup();
    receipts[1]!.status = 'reverted';
    try {
      const result = await confirm(
        s.config,
        s.store,
        id,
        { tx: hashes.slice(0, 2) },
        rpc as unknown as PublicClient,
      );
      expect(result.state).toBe('partial');
      expect(result.outcome).toMatchObject({
        successful_calls: 1,
        failed_calls: 1,
        unresolved: false,
      });
    } finally {
      s.store.close();
    }
  });
  it.each(['pending', 'reorg'] as const)('does not certify %s receipts', async (kind) => {
    const { s, id, rpc } = await setup();
    if (kind === 'pending') rpc.getBlockNumber = async () => 123460n;
    else rpc.getBlock = async () => ({ hash: hashes[3]! });
    try {
      expect(
        (await confirm(s.config, s.store, id, { tx: [hashes[0]!] }, rpc as unknown as PublicClient))
          .state,
      ).toBe('unknown');
    } finally {
      s.store.close();
    }
  });
  it.each([
    true,
    false,
  ])('checks Safe ExecutionSuccess/Failure, including success=%s', async (success) => {
    const { s, id, op, transactions, receipts, rpc } = await setup('safe');
    for (let i = 0; i < op.plan.calls.length; i++) {
      const call = op.plan.calls[i]!;
      transactions[i]!.to = ACCOUNT;
      transactions[i]!.input = encodeFunctionData({
        abi: safeAbi,
        functionName: 'execTransaction',
        args: [
          call.to,
          BigInt(call.value),
          call.data,
          0,
          0n,
          0n,
          0n,
          '0x0000000000000000000000000000000000000000',
          '0x0000000000000000000000000000000000000000',
          '0x',
        ],
      });
      receipts[i]!.logs = [
        {
          address: ACCOUNT,
          // Official v1.4.1 ABI puts txHash in topics, payment in data.
          topics: [
            keccak256(
              toBytes(`${success ? 'ExecutionSuccess' : 'ExecutionFailure'}(bytes32,uint256)`),
            ),
            HASH,
          ],
          data: encodeAbiParameters([{ type: 'uint256' }], [0n]),
        },
      ];
    }
    try {
      expect(
        (
          await confirm(
            s.config,
            s.store,
            id,
            { tx: hashes.slice(0, 2) },
            rpc as unknown as PublicClient,
          )
        ).state,
      ).toBe(success ? 'succeeded' : 'reverted');
    } finally {
      s.store.close();
    }
  });
});
