import { decodeEventLog, decodeFunctionData, parseAbi, type Hex, type PublicClient } from 'viem';
import { client } from './chain/read.js';
import { ENTRYPOINT, userOpAbi } from './chain/registry.js';
import type { Config } from './config.js';
import { ToolError, refuse } from './errors.js';
import { confirmExternal } from './confirm-external.js';
import { batchCalldata } from './simulate.js';
import type { Store } from './store.js';
const entryAbi = parseAbi([
  'struct UserOperation { address sender; uint256 nonce; bytes initCode; bytes callData; uint256 callGasLimit; uint256 verificationGasLimit; uint256 preVerificationGas; uint256 maxFeePerGas; uint256 maxPriorityFeePerGas; bytes paymasterAndData; bytes signature; }',
  'function handleOps(UserOperation[] ops,address beneficiary)',
]);
const HASH = /^0x[0-9a-fA-F]{64}$/;
export async function confirm(
  c: Config,
  store: Store,
  id: string,
  input: { tx?: string | string[]; userOp?: string } = {},
  rpc: PublicClient = client(c, true),
) {
  const op = store.get(id);
  if (['succeeded', 'reverted'].includes(op.state)) return op;
  refuse(
    ['submitting', 'submitted', 'unknown', 'exported', 'partial'].includes(op.state),
    'Plan has not been submitted or exported.',
  );
  const txs = typeof input.tx === 'string' ? [input.tx] : input.tx;
  for (const h of [...(txs ?? []), input.userOp])
    if (h && !HASH.test(h))
      throw new ToolError('REFUSED', 'Expected a 32-byte transaction or user operation hash.');
  if (
    op.export_format &&
    op.export_format !== 'coinbase' &&
    (op.plan.account_type ?? 'coinbase-smart-wallet') !== 'coinbase-smart-wallet'
  ) {
    refuse(!input.userOp && !op.attempt_key, 'External exports require transaction hashes.');
    return confirmExternal(store, op, txs, rpc);
  }
  refuse(!txs || txs.length <= 1, 'Coinbase batch confirmation takes one transaction hash.');
  const hash = input.userOp ?? op.user_op_hash;
  if (op.user_op_hash && input.userOp)
    refuse(
      op.user_op_hash.toLowerCase() === input.userOp.toLowerCase(),
      'User operation hash differs from the recorded submission.',
    );
  const unknown = (note: string) => {
    if (op.state !== 'unknown') store.transition(id, [op.state], 'unknown');
    return { ...store.get(id), note };
  };
  try {
    if ((await rpc.getChainId()) !== 8453)
      throw new ToolError('CHAIN', 'Confirmation RPC is not Base.');
    let txHash = (txs?.[0] ?? op.tx_hash) as Hex | undefined;
    const head = await rpc.getBlockNumber();
    if (!txHash && hash) {
      // Scan from the persisted attempt block, in bounded chunks. Never forget a
      // submission just because it is older than a fixed lookback window.
      const start = BigInt(op.start_block ?? op.plan.block);
      let found = false;
      for (let from = start; from <= head; from += 2000n) {
        const to = from + 1999n < head ? from + 1999n : head;
        const events = await rpc.getLogs({
          address: ENTRYPOINT,
          event: userOpAbi[0],
          args: { userOpHash: hash as Hex, sender: op.plan.account },
          fromBlock: from,
          toBlock: to,
          strict: true,
        });
        if (events[0]) {
          txHash = events[0].transactionHash;
          found = true;
          break;
        }
      }
      if (!found) return unknown('Outcome not found. No resubmission was attempted.');
    }
    if (!txHash)
      return unknown(
        'Submission may have reached the provider. Supply --tx or --user-op from your wallet history; never retry signing.',
      );
    const [receipt, transaction] = await Promise.all([
      rpc.getTransactionReceipt({ hash: txHash }),
      rpc.getTransaction({ hash: txHash }),
    ]);
    refuse(
      receipt.blockNumber >= BigInt(op.start_block ?? op.plan.block),
      'Transaction predates this operation.',
    );
    if (head < receipt.blockNumber + 2n)
      return unknown('Waiting for three block inclusions before recording the outcome.');
    const block = await rpc.getBlock({ blockNumber: receipt.blockNumber });
    if (block.hash !== receipt.blockHash)
      return unknown('Receipt block is no longer canonical; waiting for reconciliation.');
    const batch = batchCalldata(op.plan);
    let success = receipt.status === 'success';
    let matchedHash: Hex | undefined;
    if (transaction.to?.toLowerCase() === ENTRYPOINT.toLowerCase()) {
      const decoded = decodeFunctionData({ abi: entryAbi, data: transaction.input });
      const matching = decoded.args[0].filter(
        (u) =>
          u.sender.toLowerCase() === op.plan.account.toLowerCase() &&
          u.callData.toLowerCase() === batch.toLowerCase(),
      );
      refuse(
        matching.length === 1,
        'Transaction does not contain exactly the planned account calls.',
      );
      const userOp = matching[0]!;
      const events = receipt.logs
        .flatMap((log) => {
          if (log.address.toLowerCase() !== ENTRYPOINT.toLowerCase()) return [];
          try {
            return [decodeEventLog({ abi: userOpAbi, data: log.data, topics: log.topics })];
          } catch {
            return [];
          }
        })
        .filter(
          (e) =>
            e.args.sender.toLowerCase() === op.plan.account.toLowerCase() &&
            e.args.nonce === userOp.nonce &&
            (!hash || e.args.userOpHash.toLowerCase() === hash.toLowerCase()),
        );
      refuse(events.length === 1, 'Matching UserOperationEvent is missing.');
      success = success && events[0]!.args.success;
      matchedHash = events[0]!.args.userOpHash;
    } else {
      refuse(
        !hash && !op.attempt_key && ['exported', 'unknown'].includes(op.state),
        'A submitted user operation must resolve through EntryPoint.',
      );
      refuse(
        transaction.to?.toLowerCase() === op.plan.account.toLowerCase() &&
          transaction.input.toLowerCase() === batch.toLowerCase(),
        'Transaction does not execute the exported batch on the configured account.',
      );
    }
    const outcome = {
      block: receipt.blockNumber.toString(),
      block_hash: receipt.blockHash,
      transaction: txHash,
      user_op_hash: matchedHash ?? null,
      transaction_gas_used: receipt.gasUsed.toString(),
      transaction_execution_gas_cost_wei: (receipt.gasUsed * receipt.effectiveGasPrice).toString(),
      gas_note:
        'Entire transaction execution gas, not per-user-operation cost; excludes any separate L1 data fee.',
      confirmations: (head - receipt.blockNumber + 1n).toString(),
    };
    store.finish(id, success ? 'succeeded' : 'reverted', txHash, outcome);
    return store.get(id);
  } catch (e) {
    if (e instanceof ToolError) throw e;
    return unknown(
      'Receipt unavailable or unsupported transaction encoding. No resubmission was attempted.',
    );
  }
}
