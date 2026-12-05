import { readFile } from 'node:fs/promises';
import { runtimeFingerprint } from './runtime-fingerprint.mjs';
import { validateLiveAttestation } from './live-attestation.mjs';

const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const gates = JSON.parse(await readFile('release-gates.json', 'utf8'));
const fingerprint = await runtimeFingerprint();
const blockers = [];
const checks = {};
if (pkg.private !== false)
  blockers.push('npm publication is disabled (package.private is not false).');
if (pkg.version !== gates.candidate || !/^\d+\.\d+\.\d+$/.test(pkg.version))
  blockers.push('Package version is not the reviewed stable candidate.');
for (const name of ['sdk_redistribution', 'real_wallet_verification', 'fork_verification']) {
  const gate = gates[name];
  const previousBlockers = blockers.length;
  if (gate.status !== 'passed' || !gate.evidence) {
    blockers.push(`${name} has not passed.`);
    checks[name] = 'pending';
    continue;
  }
  let evidence;
  try {
    evidence = await readFile(gate.evidence, 'utf8');
  } catch {
    blockers.push(`${name} evidence is missing.`);
    checks[name] = 'failed';
    continue;
  }
  if (name !== 'sdk_redistribution') {
    let report;
    try {
      report = JSON.parse(evidence);
    } catch {
      blockers.push(`${name} evidence is not valid JSON.`);
      checks[name] = 'failed';
      continue;
    }
    if (name === 'fork_verification' && report.runtime_fingerprint !== fingerprint)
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
      blockers.push(...validateLiveAttestation(report, fingerprint));
    }
  }
  checks[name] = blockers.length === previousBlockers ? 'passed' : 'failed';
}
console.log(
  JSON.stringify(
    {
      candidate: gates.candidate,
      runtime_fingerprint: fingerprint,
      ready: blockers.length === 0,
      checks,
      blockers,
    },
    null,
    2,
  ),
);
if (blockers.length) process.exitCode = 1;
