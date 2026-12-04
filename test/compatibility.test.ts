import { chmodSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { encodeFunctionData, type Address } from 'viem';
import { it, expect } from 'vitest';
import { privateEnvFile } from '../src/config.js';
import { morphoAbi } from '../src/chain/registry.js';

it('matches a fixed legacy supplyCollateral ABI vector with an anonymized beneficiary', () => {
  const f = JSON.parse(readFileSync('test/fixtures/supply-collateral.json', 'utf8'));
  const params = { ...f.params, lltv: BigInt(f.params.lltv) };
  expect(
    encodeFunctionData({
      abi: morphoAbi,
      functionName: 'supplyCollateral',
      args: [params, BigInt(f.assets), f.onBehalf as Address, '0x'],
    }),
  ).toBe(f.data);
});

it('refuses public config beside an explicit env file and never loads it on refusal', () => {
  const dir = mkdtempSync(join(tmpdir(), 'morpho-config-mode-'));
  const cfg = join(dir, 'config.toml'),
    env = join(dir, 'rpc.env');
  try {
    writeFileSync(cfg, '', { mode: 0o600 });
    writeFileSync(env, 'MORPHO_TEST_ENV_SENTINEL=private-test-value\n', { mode: 0o600 });
    chmodSync(cfg, 0o644);
    expect(() => privateEnvFile(env, cfg)).toThrow(/Config beside/);
    expect(process.env.MORPHO_TEST_ENV_SENTINEL).toBeUndefined();
    chmodSync(cfg, 0o600);
    privateEnvFile(env, cfg);
    expect(process.env.MORPHO_TEST_ENV_SENTINEL).toBe('private-test-value');
  } finally {
    delete process.env.MORPHO_TEST_ENV_SENTINEL;
    rmSync(dir, { recursive: true, force: true });
  }
});
