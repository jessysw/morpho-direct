import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { validateConfig } from '../dist/config.js';
import { Store } from '../dist/store.js';
import { Service } from '../dist/service.js';
import { startApproval } from '../dist/approval/server.js';
import { TOKENS } from '../dist/chain/registry.js';

const directory = await mkdtemp(join(tmpdir(), 'morpho-direct-browser-'));
const account = '0x1111111111111111111111111111111111111111';
const hash = `0x${'ab'.repeat(32)}`;
const config = validateConfig({
  schema: 1,
  chain: { chain_id: 8453 },
  signer: { kind: 'cdp-embedded', account, cdp_project_id: '00000000-0000-4000-8000-000000000001' },
});
const snapshot = {
  block: 123456n,
  blockHash: hash,
  timestamp: BigInt(Math.floor(Date.now() / 1000)),
  account,
  market: 'cbbtc-usdc',
  params: {
    loanToken: TOKENS.USDC.address,
    collateralToken: TOKENS.cbBTC.address,
    oracle: account,
    irm: account,
    lltv: 860000000000000000n,
  },
  collateral: 100000000n,
  borrowShares: 40000000000000000n,
  debt: 40000000000n,
  price: 100000n * 10n ** 34n,
  rate: 1585489599n,
  liquidity: 1000000000000n,
  balances: { cbBTC: 100000000n, WETH: 0n, ETH: 10n ** 18n, USDC: 100000000000n },
};
const store = new Store(':memory:');
const service = new Service(
  config,
  store,
  async () => snapshot,
  {},
  async () => ({
    ok: true,
    block: '123456',
    gas: '226104',
    gas_limit_override: '389156',
    checked_at: new Date().toISOString(),
  }),
);
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch({
  headless: true,
  ...(existsSync(chrome) ? { executablePath: chrome } : {}),
});
await mkdir('artifacts', { recursive: true });
let approval;
try {
  // Render the actual production bundle with all external requests blocked.
  const first = await service.plan({
    action: 'borrow',
    market: 'cbbtc-usdc',
    amount: '1500',
    add_collateral: '0.03',
  });
  approval = await startApproval(service, first.plan.plan_id, { port: 0 });
  const context = await browser.newContext({ viewport: { width: 1100, height: 1000 } });
  await context.route('https://**', (route) => route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(approval.url);
  await page.getByText('borrow · cbbtc-usdc · Base', { exact: true }).waitFor();
  assert.equal(await page.locator('#plan-id').textContent(), first.plan.plan_id);
  assert.equal(await page.locator('#approve').isEnabled(), false);
  await page.screenshot({ path: 'artifacts/approval-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'artifacts/approval-mobile.png', fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
  await context.close();
  approval.close();
  await approval.closed;

  // Exercise human controls and callback handling with an explicitly synthetic SDK.
  // This does not claim a live CDP wallet verification.
  const mock = join(directory, 'mock-sdk.mjs');
  await writeFile(
    mock,
    `export const initialize=async()=>{}; export const getCurrentUser=async()=>({evmSmartAccounts:['${account}']}); export const signInWithEmail=async()=>({flowId:'synthetic'}); export const verifyEmailOTP=async()=>({}); export const signOut=async()=>{}; export const sendUserOperation=async(options)=>{ window.__submitted=options; return {userOperationHash:'${hash}'}; };`,
  );
  const bundle = await build({
    entryPoints: ['packages/cdp/src/page.ts'],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    write: false,
    alias: { '@coinbase/cdp-core': mock },
  });
  const second = await service.plan({ action: 'borrow', market: 'cbbtc-usdc', amount: '2' });
  approval = await startApproval(service, second.plan.plan_id, { port: 0 });
  const ctx = await browser.newContext();
  await ctx.route('**/page.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0].text }),
  );
  const p = await ctx.newPage();
  await p.goto(approval.url);
  await p.getByText('Signed in with the configured smart account.', { exact: true }).waitFor();
  await p.locator('#approve').click();
  assert.equal(store.get(second.plan.plan_id).state, 'simulated');
  await p.locator('#check').fill(second.plan.plan_id.slice(-8));
  await p.locator('#approve').click();
  await p.getByText(/Submission is not confirmation/).waitFor();
  assert.equal(store.get(second.plan.plan_id).state, 'submitted');
  assert.equal(
    await p.evaluate(() => window.__submitted.idempotencyKey),
    store.get(second.plan.plan_id).attempt_key,
  );
  assert.equal(await p.evaluate(() => window.__submitted.calls[0].overrideGasLimit), '389156');
  await ctx.close();
  console.log(
    'Browser checks passed: production bundle renders, no horizontal overflow, local approval flow and stable submission key; no real wallet or funds used.',
  );
} finally {
  approval?.close();
  await browser.close();
  store.close();
  await rm(directory, { recursive: true, force: true });
}
