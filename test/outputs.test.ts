import { describe, expect, it } from 'vitest';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { readFileSync } from 'node:fs';
import { response, humanOutput } from '../src/output.js';
import { safeError } from '../src/errors.js';
import { describeSnapshot } from '../src/chain/read.js';
import { buildPlan } from '../src/plan.js';
import { service, config, snapshot, SIMULATION, TX, HASH } from './fixtures.js';

const validator = new Ajv2020({ strict: false, validateFormats: false });
const validate = validator.compile(JSON.parse(readFileSync('schemas/output-v1.json', 'utf8')));
describe('public output contract and recovery', () => {
  it('validates financial output and rejects corrupted numeric fields', async () => {
    const s = service();
    try {
      const op = await s.plan({ action: 'borrow', market: 'cbbtc-usdc', amount: '1' });
      expect(validate(response('plan', op)), JSON.stringify(validate.errors)).toBe(true);
      expect(validate(response('status', [describeSnapshot(snapshot())]))).toBe(true);
      const corrupted = structuredClone(response('plan', op)) as {
        data: { plan: { projection: { ltv_after: unknown } } };
      };
      corrupted.data.plan.projection.ltv_after = 0.42;
      expect(validate(corrupted)).toBe(false);
      expect(humanOutput('plan', op)).toContain('No transaction has been signed');
      expect(humanOutput('status', [describeSnapshot(snapshot())])).toContain('40.00%');
    } finally {
      s.store.close();
    }
  });
  it('returns exact funding shortfalls without credentials or provider diagnostics', () => {
    const state = snapshot();
    state.balances.USDC = 0n;
    try {
      buildPlan(config(), state, { action: 'repay', market: 'cbbtc-usdc', amount: '1.000001' });
      throw new Error('expected refusal');
    } catch (error) {
      const safe = safeError(error);
      expect(safe.details).toEqual({
        funding: [{ asset: 'USDC', required: '1.000001', available: '0', missing: '1.000001' }],
      });
      expect(validate({ schema: 'morpho-direct/v1', error: safe })).toBe(true);
    }
    expect(safeError(new Error('https://rpc.example/SECRET'))).not.toHaveProperty('details');
    expect(JSON.stringify(safeError(new Error('SECRET')))).not.toContain('SECRET');
  });
  it('repeated approve refreshes a confirmed outcome instead of signing again', async () => {
    const state = snapshot();
    const s = service(state);
    try {
      const op = await s.plan({ action: 'borrow', market: 'cbbtc-usdc', amount: '1' });
      s.store.beginSubmission(op.plan.plan_id, '123456');
      s.store.finish(op.plan.plan_id, 'succeeded', TX, { block: '123456', block_hash: HASH });
      state.debt = 40_001_000_000n;
      const result = await s.reconcileApproval(op.plan.plan_id);
      expect(result?.state).toBe('succeeded');
      expect(result?.outcome?.position_read).toMatchObject({
        status: 'read',
        position: { debt_usdc: '40001' },
      });
      state.block = 123455n;
      const lagging = await s.confirm(op.plan.plan_id);
      expect(lagging.state).toBe('succeeded');
      expect(lagging.outcome?.position_read).toMatchObject({ status: 'unavailable' });
      expect(() => s.store.beginSubmission(op.plan.plan_id, '123456')).toThrow();
    } finally {
      s.store.close();
    }
  });
  it('does not reconcile a fresh simulated plan into a transaction', async () => {
    const s = service();
    try {
      const p = buildPlan(config(), snapshot(), {
        action: 'borrow',
        market: 'cbbtc-usdc',
        amount: '1',
      });
      s.store.add(p);
      s.store.simulated(p.plan_id, SIMULATION);
      expect(await s.reconcileApproval(p.plan_id)).toBeNull();
      expect(s.store.get(p.plan_id).state).toBe('simulated');
    } finally {
      s.store.close();
    }
  });
});
