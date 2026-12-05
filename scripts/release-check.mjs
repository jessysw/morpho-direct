import { readFile } from 'node:fs/promises';
import { runtimeFingerprint } from './runtime-fingerprint.mjs';
import { validateLiveAttestation, validateUpgradeAttestation } from './live-attestation.mjs';

const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const adapter = JSON.parse(await readFile('packages/cdp/package.json', 'utf8'));
const gates = JSON.parse(await readFile('release-gates.json', 'utf8'));
const fingerprint = await runtimeFingerprint();
const blockers = [];
const checks = {};
if (pkg.private !== false)
  blockers.push('npm publication is disabled (package.private is not false).');
if (pkg.version !== gates.candidate || !/^\d+\.\d+\.\d+$/.test(pkg.version))
  blockers.push('Package version is not the reviewed stable candidate.');
if (adapter.private !== false || adapter.version !== gates.candidate)
  blockers.push('Adapter publication/version is not ready.');
for (const name of ['sdk_distribution', 'real_wallet_verification', 'fork_verification']) {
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
  {
    let report;
    try {
      report = JSON.parse(evidence);
    } catch {
      blockers.push(`${name} evidence is not valid JSON.`);
      checks[name] = 'failed';
      continue;
    }
    if (
      ['fork_verification', 'sdk_distribution'].includes(name) &&
      report.runtime_fingerprint !== fingerprint
    )
      blockers.push(`${name} evidence does not match the current runtime.`);
    if (
      name === 'fork_verification' &&
      (report.kind !== 'local-fork-only' ||
        !Array.isArray(report.checks) ||
        report.checks.length < 12 ||
        report.upstream_transactions !== 0)
    )
      blockers.push('Incomplete fork evidence.');
    if (
      name === 'sdk_distribution' &&
      (report.kind !== 'package-ownership-verification' ||
        report.coinbase_code_in_tarballs !== false ||
        report.sdk_modified !== false ||
        report.packages?.length !== 2 ||
        !['morpho-direct', 'morpho-direct-cdp'].every((n) =>
          report.packages.some((p) => p.name === n),
        ) ||
        report.local_adapter_assembly !== 'passed' ||
        report.missing_adapter_hint !== 'passed' ||
        report.jayson_override_consumer !== 'passed' ||
        report.installed_dependency_audit !== 'passed')
    )
      blockers.push('Incomplete no-redistribution/no-modification package evidence.');
    if (name === 'real_wallet_verification') {
      try {
        const baseline = JSON.parse(await readFile(gate.baseline_evidence, 'utf8'));
        blockers.push(...validateLiveAttestation(baseline, baseline.runtime_fingerprint));
        blockers.push(
          ...validateUpgradeAttestation(report, fingerprint, baseline.runtime_fingerprint),
        );
      } catch {
        blockers.push('Historical round-trip evidence is missing or invalid.');
      }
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
