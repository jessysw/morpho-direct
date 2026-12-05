import assert from 'node:assert/strict';
import {
  encodeFunctionData,
  encodePacked,
  concatHex,
  parseAbi,
  decodeEventLog,
  zeroAddress,
  keccak256,
} from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { validateConfig } from '../dist/config.js';
import { readSnapshot } from '../dist/chain/read.js';
import { TOKENS, MORPHO } from '../dist/chain/registry.js';
import { Service } from '../dist/service.js';
import { Store } from '../dist/store.js';
import { MULTISEND, multiSendAbi, safeAbi } from '../dist/confirm-external.js';

export async function verifyExports({ rpc, send, mine, owner, check, setStage }) {
  const tokenAbi = parseAbi(['function transfer(address,uint256) returns (bool)']);
  const safeFactory = '0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67';
  const singleton = '0x29fcB43b46531BcA003ddC8FCB67FFE91900C762';
  const factoryAbi = parseAbi([
    'function createProxyWithNonce(address singleton,bytes initializer,uint256 saltNonce) returns (address proxy)',
    'event ProxyCreation(address indexed proxy,address singleton)',
  ]);
  const accountAbi = parseAbi([
    'function setup(address[] owners,uint256 threshold,address to,bytes data,address fallbackHandler,address paymentToken,uint256 payment,address paymentReceiver)',
    'function nonce() view returns (uint256)',
    'function getTransactionHash(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce) view returns (bytes32)',
  ]);
  for (const [address, hash] of [
    [safeFactory, '0x50c3cdc4074750a7a974204a716c999edd37482f907608d960b2b025ee0b3317'],
    [singleton, '0xb1f926978a0f44a2c0ec8fe822418ae969bd8c3f18d61e5103100339894f81ff'],
  ])
    assert.equal(keccak256(await rpc.getCode({ address })), hash);
  const setup = encodeFunctionData({
    abi: accountAbi,
    functionName: 'setup',
    args: [[owner.address], 1n, zeroAddress, '0x', zeroAddress, zeroAddress, 0n, zeroAddress],
  });
  const deployment = await send(
    owner.address,
    safeFactory,
    encodeFunctionData({
      abi: factoryAbi,
      functionName: 'createProxyWithNonce',
      args: [singleton, setup, 887766n],
    }),
  );
  const safe = deployment.logs.flatMap((log) => {
    try {
      return [decodeEventLog({ abi: factoryAbi, topics: log.topics, data: log.data }).args.proxy];
    } catch {
      return [];
    }
  })[0];
  assert.ok(safe);
  const eoa = privateKeyToAccount(generatePrivateKey()).address;
  for (const account of [eoa, safe]) {
    await rpc.request({ method: 'anvil_setBalance', params: [account, '0xde0b6b3a7640000'] });
    await rpc.request({ method: 'anvil_impersonateAccount', params: [MORPHO] });
    await send(
      MORPHO,
      TOKENS.cbBTC.address,
      encodeFunctionData({ abi: tokenAbi, functionName: 'transfer', args: [account, 10000n] }),
    );
    await rpc.request({ method: 'anvil_stopImpersonatingAccount', params: [MORPHO] });
  }
  await rpc.request({ method: 'anvil_impersonateAccount', params: [eoa] });
  await rpc.request({
    method: 'evm_setNextBlockTimestamp',
    params: [Math.floor(Date.now() / 1000)],
  });
  await mine();
  for (const [type, account] of [
    ['eoa', eoa],
    ['safe', safe],
  ]) {
    const config = validateConfig({
      schema: 1,
      chain: { chain_id: 8453 },
      signer: { kind: 'unsigned-export', account, account_type: type },
    });
    const read = async (market) => readSnapshot(config, market, rpc, () => Date.now());
    // Advance timestamp without changing the historic fork pin; reads retain their normal age check.
    const store = new Store(':memory:');
    const service = new Service(config, store, read, rpc);
    try {
      setStage(`${type}: stateful planning`);
      const op = await service.plan({
        action: 'add-collateral',
        market: 'cbbtc-usdc',
        amount: '0.000001',
      });
      setStage(`${type}: exporting`);
      const exported = await service.export(op.plan.plan_id, type === 'safe' ? 'safe' : 'generic');
      assert.equal(exported.artifact[type === 'safe' ? 'transactions' : 'calls'].length, 2);
      if (type === 'eoa') {
        const hashes = [];
        for (const call of op.plan.calls) {
          hashes.push(
            (await send(account, call.to, call.data, BigInt(call.value))).transactionHash,
          );
          const result = await service.confirm(op.plan.plan_id, hashes);
          assert.equal(
            result.state,
            hashes.length === op.plan.calls.length ? 'succeeded' : 'partial',
          );
        }
        check(
          'generic EOA stateful simulation, ordered export, partial then full multi-hash confirmation',
        );
      } else {
        setStage('Safe: packing calls');
        const inner = concatHex(
          op.plan.calls.map((call) =>
            encodePacked(
              ['uint8', 'address', 'uint256', 'uint256', 'bytes'],
              [0, call.to, BigInt(call.value), BigInt((call.data.length - 2) / 2), call.data],
            ),
          ),
        );
        const data = encodeFunctionData({
          abi: multiSendAbi,
          functionName: 'multiSend',
          args: [inner],
        });
        const nonce = await rpc.readContract({
          address: safe,
          abi: accountAbi,
          functionName: 'nonce',
        });
        const args = [MULTISEND, 0n, data, 1, 0n, 0n, 0n, zeroAddress, zeroAddress];
        setStage('Safe: transaction hash');
        const txHash = await rpc.readContract({
          address: safe,
          abi: accountAbi,
          functionName: 'getTransactionHash',
          args: [...args, nonce],
        });
        setStage('Safe: signing local fork transaction');
        const signed = await owner.sign({ hash: txHash });
        setStage('Safe: executing signed transaction');
        const receipt = await send(
          owner.address,
          safe,
          encodeFunctionData({
            abi: safeAbi,
            functionName: 'execTransaction',
            args: [...args, signed],
          }),
        );
        setStage('Safe: reconciling receipt');
        assert.equal(
          (await service.confirm(op.plan.plan_id, [receipt.transactionHash])).state,
          'succeeded',
        );
        check('Safe v1.4.1 signed MultiSendCallOnly execution and exact-call/event confirmation');
      }
      assert.equal((await read('cbbtc-usdc')).collateral, 100n);
    } finally {
      store.close();
    }
  }
}
