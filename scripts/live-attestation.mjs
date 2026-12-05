import { z } from 'zod';
import { CDP_VERSION } from './cdp-patch.mjs';

const confirmed = (action) =>
  z.strictObject({ action: z.literal(action), status: z.literal('confirmed') });

// Public release evidence deliberately has no address, amount, credential or
// transaction identifier fields. It records a maintainer's reviewed statement,
// not an independently reproducible proof of the private receipts.
export const liveAttestationSchema = z.strictObject({
  schema: z.literal(1),
  kind: z.literal('real-wallet-attestation'),
  attested_by: z.literal('jessysw'),
  verified_on: z.iso.date(),
  runtime_fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  source_commit: z.string().regex(/^[a-f0-9]{40}$/),
  chain_id: z.literal(8453),
  cdp_version: z.literal(CDP_VERSION),
  cdp_authentication: z.literal('passed'),
  gas_override: z.literal('passed'),
  private_evidence_retained: z.literal(true),
  public_transaction_identifiers: z.literal(false),
  independently_reproducible: z.literal(false),
  initial_collateral_supply: z.literal('outside-live-test; fork-covered'),
  initial_eth_wrap: z.literal('outside-live-test; fork-covered'),
  native_eth_return_verified: z.literal(true),
  unknown_recovery_verified: z.literal(true),
  markets: z
    .array(
      z.strictObject({
        market: z.enum(['cbbtc-usdc', 'weth-usdc']),
        operations: z.tuple([confirmed('borrow'), confirmed('partial-repay'), confirmed('close')]),
        exact_calls_verified: z.literal(true),
        successful_entrypoint_events_verified: z.literal(true),
        canonical_receipts_verified: z.literal(true),
        final_borrow_shares: z.literal('0'),
        final_collateral: z.literal('0'),
        final_usdc_allowance: z.literal('0'),
        collateral_return_verified: z.literal(true),
      }),
    )
    .length(2)
    .refine((rows) => new Set(rows.map((row) => row.market)).size === 2, {
      message: 'Both distinct supported markets are required.',
    }),
});

export function validateLiveAttestation(report, fingerprint) {
  const result = liveAttestationSchema.safeParse(report);
  if (!result.success)
    return ['Incomplete or non-redacted live attestation; review its required fields.'];
  if (result.data.runtime_fingerprint !== fingerprint)
    return ['real_wallet_verification evidence does not match the current runtime.'];
  return [];
}
