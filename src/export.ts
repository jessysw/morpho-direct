import { z } from 'zod';
import type { Plan } from './plan.js';
import { refuse } from './errors.js';
import { batchCalldata } from './simulate.js';
export const exportFormatSchema = z.enum(['coinbase', 'generic', 'safe']);
export type ExportFormat = z.infer<typeof exportFormatSchema>;
export function exportArtifact(plan: Plan, format: ExportFormat) {
  const type = plan.account_type ?? 'coinbase-smart-wallet';
  const common =
    'Unsigned export. Verify the entire plan in your wallet. Never sign twice; after partial execution create a new plan from current chain state.';
  if (format === 'coinbase') {
    refuse(
      type === 'coinbase-smart-wallet',
      'Coinbase executeBatch requires a Coinbase Smart Wallet account.',
    );
    return {
      format,
      warning: common,
      execute_batch: batchCalldata(plan),
      artifact: {
        chain_id: 8453,
        account: plan.account,
        to: plan.account,
        value: '0',
        data: batchCalldata(plan),
      },
    };
  }
  const calls = plan.calls.map(({ to, value, data }) => ({ to, value, data }));
  const warning = `${common} Ordered calls are not atomic unless your signer batches them. Call simulation does not verify wallet signatures, owners, modules or fees.`;
  if (format === 'safe') {
    refuse(
      type === 'safe',
      'Safe export requires account_type = "safe" and the Safe address as account.',
    );
    // Safe Transaction Builder BatchFile, raw calldata mode. No invented checksum
    // or txBuilderVersion: optional fields are omitted. --out writes this object.
    return {
      format,
      warning,
      artifact: {
        version: '1.0',
        chainId: '8453',
        createdAt: Date.parse(plan.created_at),
        meta: {
          name: `morpho-direct ${plan.plan_id}`,
          description: warning,
          createdFromSafeAddress: plan.account,
        },
        transactions: calls,
      },
    };
  }
  return {
    format,
    warning,
    artifact: {
      schema: 'morpho-direct/calls/v1',
      plan_id: plan.plan_id,
      chain_id: 8453,
      account: plan.account,
      account_type: type,
      expires_at: plan.expires_at,
      atomic: false,
      warning,
      calls,
    },
  };
}
