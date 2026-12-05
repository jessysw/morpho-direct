import {
  decodeFunctionData,
  decodeEventLog,
  parseAbi,
  keccak256,
  type Hex,
  type PublicClient,
} from 'viem';
import { ToolError, refuse } from './errors.js';
import type { Call } from './plan.js';
import type { Operation, Store } from './store.js';

// Official safe-deployments v1.4.1 MultiSendCallOnly canonical Base deployment.
export const MULTISEND = '0x9641d764fc13c8B624c04430C7356C1C7C8102e2';
const MULTISEND_CODE = '0xecd5bd14a08c5d2122379900b2f272bdf107a7e92423c10dd5fe3254386c9939';
export const safeAbi = parseAbi([
  'function execTransaction(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,bytes signatures) returns (bool success)',
  'event ExecutionSuccess(bytes32 indexed txHash,uint256 payment)',
  'event ExecutionFailure(bytes32 indexed txHash,uint256 payment)',
]);
export const multiSendAbi = parseAbi(['function multiSend(bytes transactions)']);
function unpack(data: Hex): Omit<Call, 'label'>[] {
  const bytes = data.slice(2),
    calls: Omit<Call, 'label'>[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    refuse(bytes.length - offset >= 170, 'Truncated Safe multiSend call.');
    refuse(bytes.slice(offset, offset + 2) === '00', 'Safe inner delegatecall is not supported.');
    const to = `0x${bytes.slice(offset + 2, offset + 42)}` as Hex;
    const value = BigInt(`0x${bytes.slice(offset + 42, offset + 106)}`).toString();
    const length = BigInt(`0x${bytes.slice(offset + 106, offset + 170)}`);
    refuse(length <= BigInt((bytes.length - offset - 170) / 2), 'Truncated Safe calldata.');
    const end = offset + 170 + Number(length) * 2;
    calls.push({ to, value, data: `0x${bytes.slice(offset + 170, end)}` });
    offset = end;
  }
  refuse(calls.length > 0, 'Empty Safe batch.');
  return calls;
}
const sameCall = (a: Omit<Call, 'label'>, b: Call) =>
  a.to.toLowerCase() === b.to.toLowerCase() &&
  a.data.toLowerCase() === b.data.toLowerCase() &&
  BigInt(a.value) === BigInt(b.value);

export async function confirmExternal(
  store: Store,
  op: Operation,
  input: string[] | undefined,
  rpc: PublicClient,
) {
  const id = op.plan.plan_id,
    hashes = (input ?? op.tx_hashes).map((h) => h.toLowerCase());
  refuse(new Set(hashes).size === hashes.length, 'Duplicate transaction hashes are not allowed.');
  refuse(hashes.length <= op.plan.calls.length, 'Too many transaction hashes for this plan.');
  const prior = Number(op.outcome?.verified_transactions ?? 0);
  refuse(
    op.tx_hashes.slice(0, prior).every((h, i) => h === hashes[i]),
    'Keep the previously verified transaction prefix in order.',
  );
  let verified = 0,
    attempted = 0,
    successful = 0,
    failed = 0;
  let lastBlock = 0n,
    lastIndex = -1,
    lastNonce = -1;
  let unresolved = false,
    note = '';
  const receipts: Record<string, unknown>[] = [];
  const type = op.plan.account_type ?? 'coinbase-smart-wallet';
  refuse(
    type === 'eoa' || type === 'safe',
    'Generic confirmation currently supports direct EOA calls or Safe execTransaction. Use coinbase export for Coinbase Smart Wallet batches.',
  );
  if ((await rpc.getChainId()) !== 8453)
    throw new ToolError('CHAIN', 'Confirmation RPC is not Base.');
  const head = await rpc.getBlockNumber();
  for (const hash of hashes) {
    try {
      const [tx, receipt] = await Promise.all([
        rpc.getTransaction({ hash: hash as Hex }),
        rpc.getTransactionReceipt({ hash: hash as Hex }),
      ]);
      refuse(
        receipt.blockNumber >= BigInt(op.start_block ?? op.plan.block),
        'Transaction predates this operation.',
      );
      refuse(
        receipt.transactionHash.toLowerCase() === hash && tx.hash.toLowerCase() === hash,
        'RPC transaction hash mismatch.',
      );
      if (
        head < receipt.blockNumber + 2n ||
        (await rpc.getBlock({ blockNumber: receipt.blockNumber })).hash !== receipt.blockHash
      ) {
        unresolved = true;
        note = 'Waiting for three canonical block inclusions.';
        break;
      }
      refuse(
        receipt.blockNumber > lastBlock ||
          (receipt.blockNumber === lastBlock && receipt.transactionIndex > lastIndex),
        'Transactions are not in execution order.',
      );
      let calls: Omit<Call, 'label'>[],
        success = receipt.status === 'success';
      if (type === 'eoa') {
        refuse(
          tx.from.toLowerCase() === op.plan.account.toLowerCase(),
          'Transaction sender is not the configured account.',
        );
        refuse(tx.nonce > lastNonce, 'EOA nonces are not increasing.');
        const code = await rpc.getCode({
          address: op.plan.account,
          blockNumber: receipt.blockNumber,
        });
        refuse(
          !code || code === '0x',
          'Delegated or contract accounts are not supported as direct EOAs.',
        );
        calls = [{ to: tx.to!, value: tx.value.toString(), data: tx.input }];
        lastNonce = tx.nonce;
      } else {
        refuse(
          tx.to?.toLowerCase() === op.plan.account.toLowerCase() && tx.value === 0n,
          'Transaction is not a zero-value Safe execution on this account.',
        );
        const decoded = decodeFunctionData({ abi: safeAbi, data: tx.input });
        const [to, value, data, operation, , , gasPrice] = decoded.args;
        // No gas-token transfers/refunds were part of the reviewed plan.
        refuse(gasPrice === 0n, 'Safe gas refunds are outside this export.');
        if (operation === 0) calls = [{ to, value: value.toString(), data }];
        else {
          refuse(
            operation === 1 && value === 0n && to.toLowerCase() === MULTISEND.toLowerCase(),
            'Only the verified Safe MultiSendCallOnly deployment is supported.',
          );
          const code = await rpc.getCode({ address: to, blockNumber: receipt.blockNumber });
          refuse(
            Boolean(code) && keccak256(code!) === MULTISEND_CODE,
            'Safe MultiSendCallOnly code hash mismatch.',
          );
          calls = unpack(decodeFunctionData({ abi: multiSendAbi, data }).args[0]);
        }
        if (success) {
          const events = receipt.logs.flatMap((log) => {
            if (log.address.toLowerCase() !== op.plan.account.toLowerCase()) return [];
            try {
              return [decodeEventLog({ abi: safeAbi, topics: log.topics, data: log.data })];
            } catch {
              return [];
            }
          });
          refuse(events.length === 1, 'Expected exactly one Safe execution outcome event.');
          success = events[0]!.eventName === 'ExecutionSuccess';
        }
      }
      refuse(
        attempted + calls.length <= op.plan.calls.length &&
          calls.every((c, i) => sameCall(c, op.plan.calls[attempted + i]!)),
        'Transaction target, value or calldata does not match the next planned calls.',
      );
      attempted += calls.length;
      if (success) successful += calls.length;
      else failed += calls.length;
      verified++;
      lastBlock = receipt.blockNumber;
      lastIndex = receipt.transactionIndex;
      receipts.push({
        transaction: hash,
        block: receipt.blockNumber.toString(),
        block_hash: receipt.blockHash,
        call_count: calls.length,
        success,
        confirmations: (head - receipt.blockNumber + 1n).toString(),
        transaction_gas_used: receipt.gasUsed.toString(),
      });
    } catch (error) {
      if (error instanceof ToolError) throw error;
      unresolved = true;
      note =
        'A receipt or supported transaction encoding is unavailable. No resubmission was attempted.';
      break;
    }
  }
  if (!verified) {
    store.recordExternal(id, hashes, 'unknown', null);
    return {
      ...store.get(id),
      note: note || 'Supply transaction hashes in execution order. No resubmission was attempted.',
    };
  }
  const state = unresolved
    ? 'partial'
    : successful === op.plan.calls.length
      ? 'succeeded'
      : successful > 0
        ? 'partial'
        : 'reverted';
  store.recordExternal(id, hashes, state, {
    block: lastBlock.toString(),
    transactions: receipts,
    verified_transactions: verified,
    attempted_calls: attempted,
    successful_calls: successful,
    failed_calls: failed,
    total_calls: op.plan.calls.length,
    unresolved,
    note:
      note ||
      (state === 'partial'
        ? 'Do not resume this plan. Create a new plan from current chain state after reconciling all submitted hashes.'
        : 'All supplied transactions reconciled.'),
  });
  return store.get(id);
}
