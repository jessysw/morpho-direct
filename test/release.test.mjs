import { readFile } from 'node:fs/promises';
import { describe, it, expect } from 'vitest';
import { validateLiveAttestation } from '../scripts/live-attestation.mjs';

const evidence = JSON.parse(
  await readFile(new URL('../docs/verification/live-2026-12-04.json', import.meta.url), 'utf8'),
);
const fingerprint = evidence.runtime_fingerprint;

describe('redacted live release evidence', () => {
  it('accepts the complete maintainer statement without public transaction identifiers', () => {
    expect(validateLiveAttestation(evidence, fingerprint)).toEqual([]);
    expect(JSON.stringify(evidence)).not.toMatch(/0x[a-fA-F0-9]{40,64}/);
  });

  it('rejects evidence for a different runtime', () => {
    expect(validateLiveAttestation(evidence, '0'.repeat(64))).not.toEqual([]);
  });

  it('rejects absent, duplicate or incomplete market round trips and uncleared positions', () => {
    const mutations = [
      (r) => r.markets.pop(),
      (r) => {
        r.markets[1].market = r.markets[0].market;
      },
      (r) => r.markets[0].operations.pop(),
      (r) => {
        r.markets[0].operations[2].status = 'submitted';
      },
      (r) => {
        r.markets[0].final_borrow_shares = '1';
      },
      (r) => {
        r.markets[0].final_collateral = '1';
      },
      (r) => {
        r.markets[0].final_usdc_allowance = '1';
      },
      (r) => {
        r.markets[1].canonical_receipts_verified = false;
      },
      (r) => {
        r.cdp_authentication = 'pending';
      },
      (r) => {
        r.gas_override = 'pending';
      },
      (r) => {
        r.cdp_version = '0.0.0';
      },
      (r) => {
        r.private_evidence_retained = false;
      },
      (r) => {
        r.independently_reproducible = true;
      },
      (r) => {
        r.initial_eth_wrap = 'live-verified';
      },
    ];
    for (const mutate of mutations) {
      const report = structuredClone(evidence);
      mutate(report);
      expect(validateLiveAttestation(report, fingerprint)).not.toEqual([]);
    }
  });

  it('rejects unexpected fields that could disclose private records', () => {
    const withAccount = { ...evidence, account: `0x${'1'.repeat(40)}` };
    expect(validateLiveAttestation(withAccount, fingerprint)).not.toEqual([]);
    const withTransactions = structuredClone(evidence);
    withTransactions.markets[0].transactions = [`0x${'1'.repeat(64)}`];
    expect(validateLiveAttestation(withTransactions, fingerprint)).not.toEqual([]);
    for (const report of [null, {}, { kind: 'local-fork-only' }])
      expect(validateLiveAttestation(report, fingerprint)).not.toEqual([]);
  });
});

it('requires a new runtime-bound user-signed upgrade statement, not the old live result', async () => {
  const { validateUpgradeAttestation } = await import('../scripts/live-attestation.mjs');
  expect(validateUpgradeAttestation(evidence, fingerprint, fingerprint)).not.toEqual([]);
  const upgrade = {
    schema: 1,
    kind: 'cdp-adapter-upgrade-attestation',
    attested_by: 'jessysw',
    verified_on: '2026-12-05',
    runtime_fingerprint: '1'.repeat(64),
    baseline_runtime_fingerprint: fingerprint,
    cdp_version: '0.0.134',
    chain_id: 8453,
    operation: 'user-signed-and-confirmed',
    exact_calls_verified: true,
    successful_entrypoint_event_verified: true,
    canonical_receipt_verified: true,
    gas_override: 'passed',
    local_adapter_assembly: 'passed',
    private_evidence_retained: true,
    public_transaction_identifiers: false,
    independently_reproducible: false,
  };
  expect(validateUpgradeAttestation(upgrade, '1'.repeat(64), fingerprint)).toEqual([]);
  expect(validateUpgradeAttestation(upgrade, '2'.repeat(64), fingerprint)).not.toEqual([]);
  expect(
    validateUpgradeAttestation({ ...upgrade, operation: 'submitted' }, '1'.repeat(64), fingerprint),
  ).not.toEqual([]);
});
