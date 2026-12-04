import { afterAll, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { encodeFunctionResult } from 'viem';
import { morphoAbi, oracleAbi, irmAbi, erc20Abi, TOKENS } from '../src/chain/registry.js';
import { ACCOUNT, HASH, TX, config, snapshot, SIMULATION } from './fixtures.js';
import { buildPlan } from '../src/plan.js';
import { Store } from '../src/store.js';

const dir = mkdtempSync(join(tmpdir(), 'morpho-direct-cli-tests-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const cfg = join(dir, 'config.toml');
writeFileSync(
  cfg,
  `schema = 1\n[chain]\nchain_id = 8453\n[signer]\nkind = "unsigned-export"\naccount = "${ACCOUNT}"\n`,
  { mode: 0o600 },
);
const ajv = new Ajv2020({ strict: false, validateFormats: false });
const valid = ajv.compile(JSON.parse(readFileSync('schemas/output-v1.json', 'utf8')));
async function run(args: string[], rpc = 'https://rpc.invalid') {
  let code = 0,
    stdout = '',
    stderr = '';
  try {
    ({ stdout, stderr } = await promisify(execFile)(
      process.execPath,
      [resolve('dist/cli.js'), ...args, '--config', cfg],
      {
        env: {
          PATH: process.env.PATH,
          MORPHO_DIRECT_RPC_URL: rpc,
          MORPHO_DIRECT_STATE_DIR: join(dir, 'state'),
        },
        timeout: 10000,
      },
    ));
  } catch (error) {
    const e = error as { code: number; stdout: string; stderr: string };
    code = e.code;
    stdout = e.stdout;
    stderr = e.stderr;
  }
  return { code, stdout, stderr };
}
async function withRpc(
  chain: number,
  callback: (url: string) => Promise<void>,
  estimateFails = true,
) {
  const params = {
    loanToken: TOKENS.USDC.address,
    collateralToken: TOKENS.WETH.address,
    oracle: '0xFEa2D58cEfCb9fcb597723c6bAE66fFE4193aFE4',
    irm: '0x46415998764C29aB2a25CbeA6254146D50D22687',
    lltv: 860000000000000000n,
  } as const;
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += String(chunk);
    const call = JSON.parse(body);
    let result: unknown = '0x0';
    if (call.method === 'eth_chainId') result = `0x${chain.toString(16)}`;
    if (call.method === 'eth_blockNumber') result = '0x1e240';
    if (call.method === 'eth_getBlockByNumber')
      result = {
        number: call.params[0] === 'latest' ? '0x1e240' : call.params[0],
        hash: HASH,
        parentHash: HASH,
        timestamp: `0x${Math.floor(Date.now() / 1000).toString(16)}`,
        transactions: [],
        gasLimit: '0x1c9c380',
        gasUsed: '0x0',
        baseFeePerGas: '0x1',
      };
    if (call.method === 'eth_estimateGas') result = '0x40000';
    if (call.method === 'eth_getCode') result = '0x6000';
    if (call.method === 'eth_getBalance') result = '0xde0b6b3a7640000';
    if (call.method === 'eth_call') {
      const selector = call.params[0].data.slice(0, 10);
      if (selector === '0x2c3c9157')
        result = encodeFunctionResult({
          abi: morphoAbi,
          functionName: 'idToMarketParams',
          result: params,
        });
      else if (selector === '0x5c60e39a')
        result = encodeFunctionResult({
          abi: morphoAbi,
          functionName: 'market',
          result: [
            1000000000000n,
            1000000000000000000n,
            0n,
            0n,
            BigInt(Math.floor(Date.now() / 1000) - 5),
            0n,
          ],
        });
      else if (selector === '0x93c52062')
        result = encodeFunctionResult({
          abi: morphoAbi,
          functionName: 'position',
          result: [0n, 0n, 10n ** 18n],
        });
      else if (selector === '0x70a08231')
        result = encodeFunctionResult({
          abi: erc20Abi,
          functionName: 'balanceOf',
          result: 10n ** 18n,
        });
      else if (selector === '0xa035b1fe')
        result = encodeFunctionResult({
          abi: oracleAbi,
          functionName: 'price',
          result: 1500n * 10n ** 24n,
        });
      else
        result = encodeFunctionResult({ abi: irmAbi, functionName: 'borrowRateView', result: 1n });
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify(
        call.method === 'eth_estimateGas' && estimateFails
          ? {
              jsonrpc: '2.0',
              id: call.id,
              error: { code: -32000, message: 'reverted https://provider.example/SECRET' },
            }
          : { jsonrpc: '2.0', id: call.id, result },
      ),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await callback(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
describe('CLI executable contract', () => {
  it('returns valid JSON on success and documented argument/config failures', async () => {
    for (const [args, code] of [
      [['--help', '--json'], 0],
      [['nonsense', '--json'], 4],
      [['status', '--wat', '--json'], 4],
      [['plan', 'borrow', '--market', 'weth-usdc', '--amount', 'NaN', '--json'], 4],
    ] as const) {
      const result = await run([...args]);
      expect(result.code, result.stderr).toBe(code);
      expect(valid(JSON.parse(result.stdout)), JSON.stringify(valid.errors)).toBe(true);
    }
  });
  it('uses code 5 for the wrong chain and code 3 for a reverting simulation without leaking RPC diagnostics', async () => {
    await withRpc(1, async (url) => {
      const r = await run(['status', '--json'], url);
      expect(r.code).toBe(5);
      expect(valid(JSON.parse(r.stdout))).toBe(true);
    });
    await withRpc(8453, async (url) => {
      const r = await run(
        ['plan', 'borrow', '--market', 'weth-usdc', '--amount', '1', '--json'],
        url,
      );
      expect(r.code, r.stdout).toBe(3);
      expect(r.stdout).not.toContain('SECRET');
      expect(valid(JSON.parse(r.stdout))).toBe(true);
      const refused = await run(
        ['plan', 'borrow', '--market', 'weth-usdc', '--amount', '999999', '--json'],
        url,
      );
      expect(refused.code, refused.stdout).toBe(2);
    });
  });
  it('reads journal plans offline and distinguishes human output from JSON', async () => {
    const store = new Store(join(dir, 'state'));
    const plan = buildPlan(config(), snapshot(), {
      action: 'borrow',
      market: 'cbbtc-usdc',
      amount: '1',
    });
    store.add(plan);
    store.simulated(plan.plan_id, SIMULATION);
    store.close();
    const machine = await run(['show', plan.plan_id, '--json']);
    expect(machine.code).toBe(0);
    expect(valid(JSON.parse(machine.stdout))).toBe(true);
    const human = await run(['show', plan.plan_id]);
    expect(human.stdout).toContain('Exact calls:');
    expect(human.stdout).toContain('LTV ≈');
    const missing = await run(['show', `pln_${'ef'.repeat(32)}`, '--json']);
    expect(missing.code).toBe(2);
    const s = new Store(join(dir, 'state'));
    s.beginSubmission(plan.plan_id, '123456');
    s.finish(plan.plan_id, 'succeeded', TX, { block: '123456' });
    s.close();
    await withRpc(1, async (url) => {
      const result = await run(['approve', plan.plan_id, '--json'], url);
      expect(result.code).toBe(0);
      expect(JSON.parse(result.stdout).data.state).toBe('succeeded');
    });
  });
});

it('reports unexpected export I/O failure as code 1 without losing the export lock', async () => {
  await withRpc(
    8453,
    async (url) => {
      const planned = await run(
        ['plan', 'borrow', '--market', 'weth-usdc', '--amount', '2', '--json'],
        url,
      );
      expect(planned.code, planned.stdout).toBe(0);
      const id = JSON.parse(planned.stdout).data.plan.plan_id;
      const exported = await run(
        ['export', id, '--out', join(dir, 'missing-parent', 'export.json'), '--json'],
        url,
      );
      expect(exported.code, exported.stdout).toBe(1);
      expect(valid(JSON.parse(exported.stdout))).toBe(true);
      expect(JSON.parse((await run(['show', id, '--json'])).stdout).data.state).toBe('exported');
    },
    false,
  );
});
