// All writes are to a child Anvil process on 127.0.0.1. The upstream is read-only.
import assert from 'node:assert/strict';
import { ToolError } from '../dist/errors.js';
import { verifyExports } from './fork-exports.mjs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createPublicClient,
  http,
  parseAbi,
  encodeAbiParameters,
  encodeFunctionData,
  toHex,
  decodeEventLog,
  decodeFunctionResult,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { base } from 'viem/chains';
import { MarketUtils } from '@morpho-org/blue-sdk';
import { validateConfig } from '../dist/config.js';
import { readSnapshot } from '../dist/chain/read.js';
import {
  MORPHO,
  MARKETS,
  TOKENS,
  ENTRYPOINT,
  userOpAbi,
  morphoAbi,
} from '../dist/chain/registry.js';
import { Service } from '../dist/service.js';
import { Store } from '../dist/store.js';
import { batchCalldata, simulate } from '../dist/simulate.js';
import { runtimeFingerprint } from './runtime-fingerprint.mjs';

const PIN = {
  number: 66063198,
  hash: '0xc3d3e4437311eac084231d95feb6e464d101093cf5686eb8ba71e1e9a39b96e1',
};
const FACTORY = '0x0BA5ED0c6AA8c49038F819E587E2633c4A9F428a';
const factoryAbi = parseAbi([
  'function getAddress(bytes[] owners,uint256 nonce) view returns (address)',
  'function createAccount(bytes[] owners,uint256 nonce) payable returns (address)',
]);
const transferAbi = parseAbi([
  'function transfer(address,uint256) returns (bool)',
  'function allowance(address,address) view returns (uint256)',
]);
const entryAbi = parseAbi([
  'struct UserOperation { address sender; uint256 nonce; bytes initCode; bytes callData; uint256 callGasLimit; uint256 verificationGasLimit; uint256 preVerificationGas; uint256 maxFeePerGas; uint256 maxPriorityFeePerGas; bytes paymasterAndData; bytes signature; }',
  'function handleOps(UserOperation[] ops,address beneficiary)',
  'function getUserOpHash(UserOperation userOp) view returns (bytes32)',
  'function getNonce(address sender,uint192 key) view returns (uint256)',
]);
const directory = await mkdtemp(join(tmpdir(), 'morpho-direct-fork-'));
const portProbe = createServer();
await new Promise((resolve) => portProbe.listen(0, '127.0.0.1', resolve));
const port = portProbe.address().port;
await new Promise((resolve) => portProbe.close(resolve));
const upstream = process.env.MORPHO_DIRECT_FORK_URL || 'https://mainnet.base.org';
assert.equal(
  new URL(upstream).protocol,
  'https:',
  'Fork upstream must be HTTPS and is used only for reads.',
);
const child = spawn(
  process.env.ANVIL_BIN ?? 'anvil',
  [
    '--fork-url',
    upstream,
    '--fork-block-number',
    String(PIN.number),
    '--chain-id',
    '8453',
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--silent',
  ],
  { stdio: ['ignore', 'ignore', 'pipe'] },
);
let spawnError;
child.on('error', (error) => {
  spawnError = error;
});
// Anvil may include the credential-bearing upstream URL in diagnostics. Never print it.
child.stderr.resume();
const rpc = createPublicClient({
  cacheTime: 0,
  transport: http(`http://127.0.0.1:${port}`, { retryCount: 0, timeout: 30000 }),
});
let store;
const passed = [];
const check = (label) => {
  passed.push(label);
  console.log(`PASS ${label}`);
};
let stage = 'starting Anvil';
try {
  for (let attempt = 0; ; attempt++) {
    if (spawnError)
      throw new Error('Anvil could not start. Set ANVIL_BIN to a verified Anvil executable.');
    try {
      assert.match(await rpc.request({ method: 'web3_clientVersion' }), /^anvil\//);
      break;
    } catch {
      if (attempt >= 100 || child.exitCode !== null)
        throw new Error('Local Anvil did not start; check the fork RPC and pinned block.');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  assert.equal(await rpc.getChainId(), 8453);
  assert.equal((await rpc.getBlock({ blockNumber: BigInt(PIN.number) })).hash, PIN.hash);
  // Ephemeral key exists only in this test process; no key or wallet session is saved.
  const owner = privateKeyToAccount(generatePrivateKey());
  const funder = owner.address;
  const receiver = privateKeyToAccount(generatePrivateKey()).address;
  assert.ok(!(await rpc.getCode({ address: receiver })));
  await rpc.request({ method: 'anvil_setBalance', params: [funder, toHex(10n ** 20n)] });
  await rpc.request({ method: 'anvil_impersonateAccount', params: [funder] });
  const owners = [encodeAbiParameters([{ type: 'address' }], [owner.address])];
  const account = await rpc.readContract({
    address: FACTORY,
    abi: factoryAbi,
    functionName: 'getAddress',
    args: [owners, 37337n],
  });
  const mine = () => rpc.request({ method: 'anvil_mine', params: ['0x3', '0x1'] });
  async function send(from, to, data, value = 0n, expected = 'success') {
    const hash = await rpc.request({
      method: 'eth_sendTransaction',
      params: [{ from, to, data, value: toHex(value), gas: '0x4c4b40' }],
    });
    const receipt = await rpc.waitForTransactionReceipt({ hash });
    assert.equal(receipt.status, expected, `Unexpected transaction status at ${stage}`);
    await mine();
    return receipt;
  }
  stage = 'deploying an isolated smart wallet';
  await send(
    funder,
    FACTORY,
    encodeFunctionData({ abi: factoryAbi, functionName: 'createAccount', args: [owners, 37337n] }),
  );
  await rpc.request({ method: 'anvil_setBalance', params: [account, toHex(10n ** 18n)] });
  await rpc.request({ method: 'anvil_setBalance', params: [owner.address, toHex(10n ** 18n)] });
  await rpc.request({ method: 'anvil_impersonateAccount', params: [owner.address] });
  await rpc.request({ method: 'anvil_setBalance', params: [MORPHO, toHex(10n ** 18n)] });
  await rpc.request({ method: 'anvil_impersonateAccount', params: [MORPHO] });
  // Seed tokens only inside the fork. No upstream RPC ever receives a send method.
  await send(
    MORPHO,
    TOKENS.cbBTC.address,
    encodeFunctionData({ abi: transferAbi, functionName: 'transfer', args: [account, 1_000_000n] }),
  );
  await send(
    MORPHO,
    TOKENS.USDC.address,
    encodeFunctionData({
      abi: transferAbi,
      functionName: 'transfer',
      args: [account, 100_000_000n],
    }),
  );
  await rpc.request({ method: 'anvil_stopImpersonatingAccount', params: [MORPHO] });
  const config = validateConfig({
    schema: 1,
    chain: { chain_id: 8453 },
    signer: { kind: 'unsigned-export', account },
    receivers: { 'test-eth': { address: receiver, assets: ['ETH'] } },
  });
  const reader = async (market) => {
    const block = await rpc.getBlock();
    return readSnapshot(config, market, rpc, () => Number(block.timestamp) * 1000);
  };
  store = new Store(directory);
  let service = new Service(config, store, reader, rpc);
  check('pinned Base block, official wallet factory, fresh locally owned wallet');
  async function execute(intent, options = {}) {
    stage = `${intent.market} ${intent.action}`;
    const op = await service.plan(intent);
    if (options.userOperation) {
      store.beginSubmission(op.plan.plan_id, op.simulation.block);
      const userOp = {
        sender: account,
        nonce: await rpc.readContract({
          address: ENTRYPOINT,
          abi: entryAbi,
          functionName: 'getNonce',
          args: [account, 0n],
        }),
        initCode: '0x',
        callData: batchCalldata(op.plan),
        callGasLimit: options.fail ? 10000n : BigInt(op.simulation.gas_limit_override),
        verificationGasLimit: 500000n,
        preVerificationGas: 50000n,
        maxFeePerGas: 1000000000n,
        maxPriorityFeePerGas: 1000000n,
        paymasterAndData: '0x',
        signature: '0x',
      };
      const userOpHash = await rpc.readContract({
        address: ENTRYPOINT,
        abi: entryAbi,
        functionName: 'getUserOpHash',
        args: [userOp],
      });
      userOp.signature = encodeAbiParameters(
        [
          {
            type: 'tuple',
            components: [
              { name: 'ownerIndex', type: 'uint256' },
              { name: 'signatureData', type: 'bytes' },
            ],
          },
        ],
        [{ ownerIndex: 0n, signatureData: await owner.sign({ hash: userOpHash }) }],
      );
      const receipt = await send(
        funder,
        ENTRYPOINT,
        encodeFunctionData({ abi: entryAbi, functionName: 'handleOps', args: [[userOp], funder] }),
      );
      if (options.loseCallback) {
        store.close();
        store = new Store(directory);
        service = new Service(config, store, reader, rpc);
        assert.equal((await service.confirm(op.plan.plan_id)).state, 'unknown');
      } else store.submitted(op.plan.plan_id, userOpHash);
      const result = await service.confirm(
        op.plan.plan_id,
        options.loseCallback ? receipt.transactionHash : undefined,
      );
      assert.equal(result.state, options.fail ? 'reverted' : 'succeeded');
      assert.equal(result.outcome.position_read.status, 'read');
      assert.equal((await service.reconcileApproval(op.plan.plan_id)).state, result.state);
      const event = receipt.logs.flatMap((log) => {
        try {
          return [decodeEventLog({ abi: userOpAbi, topics: log.topics, data: log.data })];
        } catch {
          return [];
        }
      });
      assert.equal(event.length, 1);
      assert.equal(event[0].args.success, !options.fail);
      return { result, receipt };
    }
    await service.export(op.plan.plan_id);
    const receipt = await send(owner.address, account, batchCalldata(op.plan));
    const result = await service.confirm(op.plan.plan_id, receipt.transactionHash);
    assert.equal(result.state, 'succeeded');
    assert.equal(result.outcome.position_read.status, 'read');
    return { result, receipt };
  }
  for (const market of ['cbbtc-usdc', 'weth-usdc']) {
    const btc = market === 'cbbtc-usdc';
    await execute(
      {
        action: 'borrow',
        market,
        add_collateral: btc ? '0.0003' : '0.0045',
        amount: btc ? '6' : '3',
      },
      { userOperation: true, loseCallback: true },
    );
    check(
      `${market}: signed EntryPoint UserOperation, crash/lost-callback recovery, repeat approval reconciliation`,
    );
    const borrowed = await reader(market);
    assert.ok(borrowed.borrowShares > 0n);
    await rpc.request({ method: 'evm_increaseTime', params: [3600] });
    await mine();
    const accrued = await reader(market);
    assert.ok(accrued.debt > borrowed.debt);
    // Run real accrueInterest + market in one eth_call at the snapshot block.
    // The state changes are discarded; the returned totals independently validate
    // our interest projection against the actual deployed Morpho bytecode.
    const accrueAbi = parseAbi([
      'function accrueInterest((address loanToken,address collateralToken,address oracle,address irm,uint256 lltv) marketParams)',
    ]);
    const multiAbi = parseAbi([
      'function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[] returnData)',
    ]);
    const onchain = await rpc.call({
      to: base.contracts.multicall3.address,
      blockNumber: accrued.block,
      data: encodeFunctionData({
        abi: multiAbi,
        functionName: 'aggregate3',
        args: [
          [
            {
              target: MORPHO,
              allowFailure: false,
              callData: encodeFunctionData({
                abi: accrueAbi,
                functionName: 'accrueInterest',
                args: [accrued.params],
              }),
            },
            {
              target: MORPHO,
              allowFailure: false,
              callData: encodeFunctionData({
                abi: morphoAbi,
                functionName: 'market',
                args: [MARKETS[market].id],
              }),
            },
          ],
        ],
      }),
    });
    const results = decodeFunctionResult({
      abi: multiAbi,
      functionName: 'aggregate3',
      data: onchain.data,
    });
    const marketAfterAccrual = decodeFunctionResult({
      abi: morphoAbi,
      functionName: 'market',
      data: results[1].returnData,
    });
    assert.equal(
      accrued.debt,
      MarketUtils.toBorrowAssets(accrued.borrowShares, {
        totalBorrowAssets: marketAfterAccrual[2],
        totalBorrowShares: marketAfterAccrual[3],
      }),
    );
    check(`${market}: accrued debt exactly matches real Morpho accrueInterest at the same block`);
    await execute({ action: 'repay', market, amount: '1' });
    await execute({ action: 'add-collateral', market, amount: btc ? '0.0001' : '0.001' });
    await execute({ action: 'withdraw', market, amount: btc ? '0.00005' : '0.0005' });
    check(`${market}: accrued debt, partial repayment, collateral addition and withdrawal`);
    const sharesBeforeFailure = (await reader(market)).borrowShares;
    await execute({ action: 'borrow', market, amount: '0.1' }, { userOperation: true, fail: true });
    assert.equal((await reader(market)).borrowShares, sharesBeforeFailure);
    check(`${market}: successful receipt with failed UserOperation is recorded reverted`);
    const receiverBefore = await rpc.getBalance({ address: receiver });
    const collateralBeforeClose = (await reader(market)).collateral;
    await execute({ action: 'close', market, ...(btc ? {} : { to: 'test-eth' }) });
    const closed = await reader(market);
    assert.equal(closed.borrowShares, 0n);
    assert.equal(closed.debt, 0n);
    assert.equal(closed.collateral, 0n);
    assert.equal(
      await rpc.readContract({
        address: TOKENS.USDC.address,
        abi: transferAbi,
        functionName: 'allowance',
        args: [account, MORPHO],
      }),
      0n,
    );
    if (!btc)
      assert.equal(
        (await rpc.getBalance({ address: receiver })) - receiverBefore,
        collateralBeforeClose,
      );
    assert.ok(closed.balances.ETH >= 500000000000000n);
    check(
      `${market}: close leaves zero debt/shares/collateral and no residual USDC allowance${btc ? '' : '; unwrap sends exact native ETH'}`,
    );
  }
  stage = 'atomic rollback';
  const op = await service.plan({
    action: 'borrow',
    market: 'cbbtc-usdc',
    add_collateral: '0.0003',
    amount: '1',
  });
  const before = await reader('cbbtc-usdc');
  const invalid = {
    ...op.plan,
    calls: [
      ...op.plan.calls,
      {
        to: TOKENS.USDC.address,
        value: '0',
        label: 'Deliberately impossible local test transfer',
        data: encodeFunctionData({
          abi: transferAbi,
          functionName: 'transfer',
          args: [receiver, 2n ** 255n],
        }),
      },
    ],
  };
  await assert.rejects(simulate(invalid, rpc), /simulation failed/);
  await send(owner.address, account, batchCalldata(invalid), 0n, 'reverted');
  const after = await reader('cbbtc-usdc');
  assert.equal(after.collateral, before.collateral);
  assert.equal(after.borrowShares, before.borrowShares);
  assert.equal(after.balances.cbBTC, before.balances.cbBTC);
  assert.equal(after.balances.USDC, before.balances.USDC);
  check('failed batch refuses simulation and atomically rolls back all earlier calls');
  stage = 'generic EOA and Safe export verification';
  await verifyExports({
    rpc,
    send,
    mine,
    owner,
    check,
    setStage: (value) => {
      stage = value;
    },
  });
  await mkdir('artifacts', { recursive: true });
  await writeFile(
    'artifacts/fork-results.json',
    JSON.stringify(
      {
        kind: 'local-fork-only',
        runtime_fingerprint: await runtimeFingerprint(),
        tested_at: new Date().toISOString(),
        anvil: await rpc.request({ method: 'web3_clientVersion' }),
        fork: PIN,
        upstream_transactions: 0,
        checks: passed,
      },
      null,
      2,
    ),
  );
  console.log(
    `${passed.length} fork scenarios passed. No mainnet transactions or user wallets were used.`,
  );
} catch (error) {
  // Avoid echoing provider errors, URLs, ephemeral signing material or wallet history.
  console.error(
    `Fork verification failed at: ${stage}. ${error instanceof assert.AssertionError || error instanceof ToolError ? error.message : 'Check the pinned block, RPC availability and test assumptions.'}`,
  );
  process.exitCode = 1;
} finally {
  store?.close();
  child.kill('SIGTERM');
  await Promise.race([
    new Promise((resolve) => child.once('exit', resolve)),
    new Promise((resolve) => setTimeout(resolve, 2000)),
  ]);
  if (child.exitCode === null) child.kill('SIGKILL');
  await rm(directory, { recursive: true, force: true });
}
