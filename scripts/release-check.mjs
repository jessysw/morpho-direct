import { readFile } from 'node:fs/promises';
import { runtimeFingerprint } from './runtime-fingerprint.mjs';

const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const gates = JSON.parse(await readFile('release-gates.json', 'utf8'));
const fingerprint = await runtimeFingerprint();
const blockers = [];
if (pkg.private !== false)
  blockers.push('npm publication is disabled (package.private is not false).');
if (pkg.version !== gates.candidate || !/^\d+\.\d+\.\d+$/.test(pkg.version))
  blockers.push('Package version is not the reviewed stable candidate.');
for (const name of ['sdk_redistribution', 'real_wallet_verification', 'fork_verification']) {
  const gate = gates[name];
  if (gate.status !== 'passed' || !gate.evidence) {
    blockers.push(`${name} has not passed.`);
    continue;
  }
  let evidence;
  try {
    evidence = await readFile(gate.evidence, 'utf8');
  } catch {
    blockers.push(`${name} evidence is missing.`);
    continue;
  }
  if (name !== 'sdk_redistribution') {
    const report = JSON.parse(evidence);
    if (report.runtime_fingerprint !== fingerprint)
      blockers.push(`${name} evidence does not match the current runtime.`);
    if (
      name === 'fork_verification' &&
      (report.kind !== 'local-fork-only' ||
        !Array.isArray(report.checks) ||
        report.checks.length < 12 ||
        report.upstream_transactions !== 0)
    )
      blockers.push('Incomplete fork evidence.');
    if (name === 'real_wallet_verification') {
      if (
        report.kind !== 'real-wallet-verification' ||
        report.cdp_authentication !== 'passed' ||
        report.gas_override !== 'passed'
      )
        blockers.push('Incomplete CDP wallet evidence.');
      for (const market of ['cbbtc-usdc', 'weth-usdc']) {
        const row = report.markets?.find((item) => item.market === market);
        if (
          !row ||
          row.final_borrow_shares !== '0' ||
          row.final_collateral !== '0' ||
          !Array.isArray(row.transactions) ||
          row.transactions.length < 3 ||
          !row.transactions.every((tx) => /^0x[0-9a-fA-F]{64}$/.test(tx))
        )
          blockers.push(`Missing real round-trip evidence for ${market}.`);
      }
    }
  }
}
console.log(
  JSON.stringify(
    {
      candidate: gates.candidate,
      runtime_fingerprint: fingerprint,
      ready: blockers.length === 0,
      blockers,
    },
    null,
    2,
  ),
);
if (blockers.length) process.exitCode = 1;
