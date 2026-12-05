import { readFileSync, mkdirSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parse } from '@iarna/toml';
import { getAddress, isAddress, zeroAddress, type Address } from 'viem';
import { z } from 'zod';
import { ToolError } from './errors.js';
import { WAD, units } from './morpho/math.js';
import type { Asset, MarketKey } from './chain/registry.js';

const amount = z
  .string()
  .regex(/^\d+(\.\d+)?$/)
  .max(100);
const address = z
  .string()
  .refine((v) => isAddress(v, { strict: true }) && v.toLowerCase() !== zeroAddress)
  .transform((v) => getAddress(v));
const envName = z.string().regex(/^[A-Z][A-Z0-9_]*$/);
const limitsSchema = z
  .object({
    max_ltv: amount.default('0.75'),
    notice_ltv: amount.default('0.70'),
    max_borrow_per_action: amount.default('25000'),
    gas_reserve_eth: amount.default('0.0005'),
    plan_ttl_seconds: z.number().int().min(30).max(600).default(600),
    max_collateral_withdraw_per_action: z
      .object({ cbBTC: amount.default('0.5'), WETH: amount.default('10') })
      .strict()
      .prefault({}),
  })
  .strict();
const marketOptions = z
  .object({ enabled: z.boolean().default(true), max_ltv: amount.optional() })
  .strict();
export const configSchema = z
  .object({
    schema: z.literal(1),
    chain: z
      .object({
        chain_id: z.literal(8453),
        rpc_url_env: envName.default('MORPHO_DIRECT_RPC_URL'),
        logs_rpc_url_env: envName.optional(),
      })
      .strict(),
    signer: z
      .object({
        kind: z.enum(['cdp-embedded', 'unsigned-export']),
        account: address,
        account_type: z
          .enum(['coinbase-smart-wallet', 'eoa', 'safe'])
          .default('coinbase-smart-wallet'),
        cdp_project_id: z.string().uuid().optional(),
        use_paymaster: z.boolean().default(false),
        approval_port: z.number().int().min(1024).max(65535).default(8787),
      })
      .strict(),
    limits: limitsSchema.prefault({}),
    receivers: z
      .record(
        z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
        z
          .object({
            address,
            assets: z.array(z.enum(['USDC', 'cbBTC', 'WETH', 'ETH'])).nonempty(),
          })
          .strict(),
      )
      .prefault({}),
    defaults: z
      .object({
        borrow_to: z.string().optional(),
        withdraw_to: z
          .object({ cbBTC: z.string().optional(), WETH: z.string().optional() })
          .strict()
          .prefault({}),
      })
      .strict()
      .prefault({}),
    markets: z
      .object({ 'cbbtc-usdc': marketOptions.prefault({}), 'weth-usdc': marketOptions.prefault({}) })
      .strict()
      .prefault({}),
  })
  .strict();
export type Config = z.infer<typeof configSchema>;
export function validateConfig(input: unknown): Config {
  const result = configSchema.safeParse(input);
  if (!result.success)
    throw new ToolError(
      'CONFIG',
      `Invalid configuration at ${result.error.issues.map((i) => i.path.join('.')).join(', ')}.`,
    );
  const c = result.data;
  const max = units(c.limits.max_ltv, 18),
    notice = units(c.limits.notice_ltv, 18);
  if (max <= 0n || max >= WAD || notice < 0n || notice > max)
    throw new ToolError('CONFIG', 'Require 0 <= notice_ltv <= max_ltv < 1.');
  for (const m of Object.values(c.markets))
    if (m.max_ltv && (units(m.max_ltv, 18) <= 0n || units(m.max_ltv, 18) >= WAD))
      throw new ToolError('CONFIG', 'Market max_ltv must be between zero and one.');
  for (const r of Object.values(c.receivers))
    if (r.address.toLowerCase() === c.signer.account.toLowerCase())
      throw new ToolError('CONFIG', 'Use the built-in self receiver for the configured account.');
  if ('self' in c.receivers) throw new ToolError('CONFIG', 'self is a reserved receiver name.');
  if (c.signer.kind === 'cdp-embedded' && !c.signer.cdp_project_id)
    throw new ToolError('CONFIG', 'cdp-embedded requires your own cdp_project_id.');
  if (c.signer.kind === 'cdp-embedded' && c.signer.account_type !== 'coinbase-smart-wallet')
    throw new ToolError('CONFIG', 'CDP approval requires account_type = "coinbase-smart-wallet".');
  return c;
}
export function configPath(path?: string): string {
  return resolve(
    path ??
      process.env.MORPHO_DIRECT_CONFIG ??
      join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'morpho-direct/config.toml'),
  );
}
export function loadConfig(path?: string): Config {
  try {
    return validateConfig(parse(readFileSync(configPath(path), 'utf8')));
  } catch (e) {
    if (e instanceof ToolError) throw e;
    throw new ToolError(
      'CONFIG',
      'Cannot read or parse config. Run init and edit the generated TOML.',
    );
  }
}
export function statePath(): string {
  return resolve(
    process.env.MORPHO_DIRECT_STATE_DIR ??
      join(process.env.XDG_STATE_HOME ?? join(homedir(), '.local/state'), 'morpho-direct'),
  );
}
export function rpcUrl(c: Config, logs = false): string {
  const name = logs && c.chain.logs_rpc_url_env ? c.chain.logs_rpc_url_env : c.chain.rpc_url_env;
  try {
    const url = new URL(process.env[name] ?? '');
    if (
      url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    )
      throw new Error();
    return url.href;
  } catch {
    throw new ToolError('CONFIG', `Set ${name} to an HTTPS RPC URL, or a loopback HTTP fork URL.`);
  }
}
export function receiver(c: Config, name: string | undefined, asset: Asset): Address {
  if (!name || name === 'self') return c.signer.account;
  const r = Object.hasOwn(c.receivers, name) ? c.receivers[name] : undefined;
  if (!r || !r.assets.includes(asset))
    throw new ToolError('REFUSED', 'Receiver must be an allowlist name permitting this asset.');
  return r.address;
}
export function maxLtv(c: Config, market: MarketKey): bigint {
  return units(c.markets[market].max_ltv ?? c.limits.max_ltv, 18);
}
export const CONFIG_TEMPLATE = `schema = 1

[chain]
chain_id = 8453
rpc_url_env = "MORPHO_DIRECT_RPC_URL"
# logs_rpc_url_env = "MORPHO_DIRECT_LOGS_RPC_URL"

[signer]
kind = "unsigned-export"
# account_type = "coinbase-smart-wallet" (default), "eoa", or "safe".
# Replace with YOUR account on Base.
account = "0xYOUR_ACCOUNT"
# For local browser signing: kind = "cdp-embedded", plus your CDP project UUID.
# cdp_project_id = "YOUR_PROJECT_UUID"
use_paymaster = false
approval_port = 8787

[limits]
max_ltv = "0.75"
notice_ltv = "0.70"
max_borrow_per_action = "25000"
gas_reserve_eth = "0.0005"
plan_ttl_seconds = 600

[limits.max_collateral_withdraw_per_action]
cbBTC = "0.5"
WETH = "10"

# Omitted receivers default to your own account. No author address exists.
# [receivers.my-usdc]
# address = "0xYOUR_BASE_USDC_DEPOSIT_ADDRESS"
# assets = ["USDC"]
`;
export function initConfig(path?: string): string {
  const dest = configPath(path);
  mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(dest, CONFIG_TEMPLATE, { flag: 'wx', mode: 0o600 });
  } catch {
    throw new ToolError(
      'CONFIG',
      'Config already exists or cannot be created; it was not overwritten.',
    );
  }
  return dest;
}
export function privateEnvFile(path: string, configFile?: string): void {
  try {
    if ((statSync(path).mode & 0o077) !== 0) throw new Error();
    if (
      existsSync(configPath(configFile)) &&
      dirname(resolve(path)) === dirname(configPath(configFile)) &&
      (statSync(configPath(configFile)).mode & 0o077) !== 0
    )
      throw new ToolError('CONFIG', 'Config beside an env file must be owner-only (chmod 600).');
    process.loadEnvFile(path);
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError(
      'CONFIG',
      'Explicit env file must exist and be readable only by its owner (chmod 600).',
    );
  }
}
