// Read-only. Does not open a signer, authenticate a CDP session or submit anything.
import { parseArgs } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadConfig, privateEnvFile } from '../dist/config.js';
import { client, readSnapshot, describeSnapshot } from '../dist/chain/read.js';
import { units, decimal } from '../dist/morpho/math.js';
import { safeError } from '../dist/errors.js';
import { runtimeFingerprint } from './runtime-fingerprint.mjs';

try {
  const { values } = parseArgs({
    options: {
      config: { type: 'string' },
      'env-file': { type: 'string' },
      out: { type: 'string' },
    },
    strict: true,
  });
  if (values['env-file']) privateEnvFile(values['env-file'], values.config);
  const config = loadConfig(values.config),
    rpc = client(config);
  const snapshots = [];
  for (const market of ['cbbtc-usdc', 'weth-usdc'])
    snapshots.push(await readSnapshot(config, market, rpc));
  const issues = [];
  if (config.signer.kind !== 'cdp-embedded')
    issues.push('Configure cdp-embedded with your own project for the CDP verification.');
  const code = await rpc.getCode({ address: config.signer.account });
  if (!code || code === '0x') issues.push('The configured smart wallet is not deployed.');
  for (const s of snapshots)
    if (s.collateral !== 0n || s.borrowShares !== 0n || s.debt !== 0n)
      issues.push(
        `${s.market} already has a position. Do not run the close round trip on this account. Use an empty account/market; this preflight never closes existing positions.`,
      );
  const balances = snapshots[0].balances;
  const required = {
    cbBTC: units('0.0003', 8),
    ETH:
      (balances.WETH >= units('0.0045', 18) ? 0n : units('0.0045', 18) - balances.WETH) +
      units(config.limits.gas_reserve_eth, 18),
    USDC: units('1', 6),
  };
  const funding = Object.entries(required).flatMap(([asset, amount]) =>
    balances[asset] >= amount
      ? []
      : [
          {
            asset,
            missing: decimal(
              amount - balances[asset],
              asset === 'cbBTC' ? 8 : asset === 'USDC' ? 6 : 18,
            ),
          },
        ],
  );
  if (funding.length)
    issues.push(
      'Manual funding is needed before the proposed round trips. The USDC buffer covers test interest; the ETH reserve is not a guaranteed gas budget.',
    );
  const report = {
    kind: 'read-only-live-preflight',
    checked_at: new Date().toISOString(),
    runtime_fingerprint: await runtimeFingerprint(),
    account: config.signer.account,
    chain_id: 8453,
    cdp_project_id: config.signer.cdp_project_id ?? null,
    approval_origin: `http://localhost:${config.signer.approval_port}`,
    positions: snapshots.map(describeSnapshot),
    funding,
    issues,
    ready_for_review: issues.length === 0,
    authorized_to_sign: false,
    proposed_round_trips: [
      {
        market: 'cbbtc-usdc',
        collateral: '0.0003 cbBTC',
        borrow: '6 USDC',
        partial_repay: '2 USDC',
        finish: 'repay remaining debt and withdraw only this test position',
      },
      {
        market: 'weth-usdc',
        collateral: '0.0045 ETH',
        borrow: '3 USDC',
        partial_repay: '1 USDC',
        finish: 'repay remaining debt and withdraw only this test position',
      },
    ],
    next: 'Review exact account, current prices, projected LTV, receiver and fee estimates before authorizing any transaction. Successful preflight is not permission to sign.',
  };
  const out = resolve(values.out ?? 'artifacts/live-preflight.json');
  await mkdir(dirname(out), { recursive: true, mode: 0o700 });
  await writeFile(out, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  console.log(
    JSON.stringify({ file: out, ready_for_review: report.ready_for_review, issues, funding }),
  );
} catch (error) {
  console.error(JSON.stringify(safeError(error)));
  process.exitCode = 1;
}
