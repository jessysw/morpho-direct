import { safeError, ToolError } from '../errors.js';
import type { Service } from '../service.js';

export type Approval = { url: string; origin: string; closed: Promise<void>; close(): void };
export async function loadApprovalAdapter() {
  const name = 'morpho-direct-cdp';
  try {
    const adapter = await import(name);
    if (adapter.adapterApiVersion !== 1 || typeof adapter.startApproval !== 'function')
      throw new Error('Unsupported adapter API.');
    return adapter;
  } catch {
    throw new ToolError(
      'CONFIG',
      'CDP adapter is missing or incompatible. Install morpho-direct-cdp beside morpho-direct (npm install morpho-direct morpho-direct-cdp react@19.3.1; use a local installation project to configure the adapter dependency override). No approval listener was started.',
    );
  }
}

export async function startApproval(
  service: Service,
  id: string,
  options: { port?: number; timeoutMs?: number; cacheDirectory?: string } = {},
): Promise<Approval> {
  if (service.config.signer.kind !== 'cdp-embedded')
    throw new ToolError('CONFIG', 'Use export for unsigned plans, or configure a signer adapter.');
  const adapter = await loadApprovalAdapter();
  return adapter.startApproval(
    {
      id,
      signer: service.config.signer,
      get: () => service.store.get(id),
      revalidate: () => service.revalidate(id),
      beginSubmission: (block: string) => service.store.beginSubmission(id, block),
      submitted: (hash: string) => service.store.submitted(id, hash),
      unknown: () => service.store.transition(id, ['submitting'], 'unknown'),
      cancel: () => service.store.transition(id, ['simulated'], 'cancelled'),
      error: (code: ConstructorParameters<typeof ToolError>[0], message: string) =>
        new ToolError(code, message),
      safeError,
    },
    options,
  );
}
