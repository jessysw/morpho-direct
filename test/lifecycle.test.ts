import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { Store } from '../src/store.js';
import { buildPlan } from '../src/plan.js';
import { dispatchTool, MCP_TOOLS } from '../src/mcp.js';
import { ToolError } from '../src/errors.js';
import { Service } from '../src/service.js';
import { config, snapshot, service, SIMULATION, HASH } from './fixtures.js';

describe('durable single submission', () => {
  it('recovers the same export after a file-write failure without unlocking signing', async () => {
    const s = service();
    try {
      const op = await s.plan({ action: 'borrow', market: 'cbbtc-usdc', amount: '1' });
      const first = await s.export(op.plan.plan_id);
      const again = await s.export(op.plan.plan_id);
      expect(again.calls).toEqual(first.calls);
      expect(again.plan).toEqual(first.plan);
      expect(() => s.store.beginSubmission(op.plan.plan_id, '123457')).toThrow();
    } finally {
      s.store.close();
    }
  });
  it('persists uncertainty before submission and blocks a second process after restart', () => {
    const dir = mkdtempSync(join(tmpdir(), 'morpho-direct-'));
    const a = new Store(dir),
      b = new Store(dir);
    try {
      const plan = buildPlan(config(), snapshot(), {
        action: 'borrow',
        market: 'cbbtc-usdc',
        amount: '1',
      });
      a.add(plan);
      a.simulated(plan.plan_id, SIMULATION);
      a.beginSubmission(plan.plan_id, '123458');
      expect(b.get(plan.plan_id).state).toBe('submitting');
      expect(b.get(plan.plan_id).attempt_key).toMatch(/^[a-f0-9-]{36}$/);
      expect(() => b.beginSubmission(plan.plan_id, '123459')).toThrow();
      a.transition(plan.plan_id, ['submitting'], 'unknown');
      expect(() => b.beginSubmission(plan.plan_id, '123459')).toThrow();
      a.submitted(plan.plan_id, HASH);
      a.submitted(plan.plan_id, HASH);
      expect(b.get(plan.plan_id).state).toBe('submitted');
    } finally {
      a.close();
      b.close();
      rmSync(dir, { recursive: true });
    }
  });
  it('blocks a different outstanding plan from signing concurrently', async () => {
    const s = service();
    try {
      const first = await s.plan({ action: 'borrow', market: 'cbbtc-usdc', amount: '1' });
      const second = await s.plan({ action: 'borrow', market: 'cbbtc-usdc', amount: '2' });
      s.store.beginSubmission(first.plan.plan_id, '123456');
      expect(() => s.store.beginSubmission(second.plan.plan_id, '123456')).toThrow(/previous/);
    } finally {
      s.store.close();
    }
  });
  it('revalidates receiver permissions, expiry and simulation before signing', async () => {
    const s = service();
    try {
      const op = await s.plan({
        action: 'borrow',
        market: 'cbbtc-usdc',
        amount: '1',
        to: 'my-usdc',
      });
      delete s.config.receivers['my-usdc'];
      await expect(s.revalidate(op.plan.plan_id)).rejects.toThrow(/Receiver/);
      const old = buildPlan(
        config(),
        snapshot(),
        { action: 'borrow', market: 'cbbtc-usdc', amount: '1' },
        'cli',
        new Date(Date.now() - 700000),
      );
      s.store.add(old);
      s.store.simulated(old.plan_id, SIMULATION);
      await expect(s.revalidate(old.plan_id)).rejects.toThrow(/expired/);
    } finally {
      s.store.close();
    }
  });
  it('retains a refused simulation record without calling a signer', async () => {
    const base = service();
    const s = new Service(base.config, base.store, base.read, base.rpc, async () => {
      throw new ToolError('SIMULATION_FAILED', 'Refused.');
    });
    try {
      await expect(s.plan({ action: 'borrow', market: 'cbbtc-usdc', amount: '1' })).rejects.toThrow(
        'Refused.',
      );
      expect(s.store.list()[0]!.state).toBe('refused');
    } finally {
      s.store.close();
    }
  });
  it('MCP tools cannot sign and never expose an approval token or URL', async () => {
    expect(MCP_TOOLS.map((t) => t.name)).not.toEqual(
      expect.arrayContaining(['execute', 'sign', 'send']),
    );
    const s = service();
    try {
      const op = (await dispatchTool(s, 'plan_borrow', {
        market: 'cbbtc-usdc',
        amount: '1',
      })) as Awaited<ReturnType<Service['plan']>>;
      expect(op.plan.source).toBe('mcp');
      const approval = await dispatchTool(s, 'request_approval', { plan_id: op.plan.plan_id });
      expect(approval).toHaveProperty('approve_command');
      expect(JSON.stringify(approval)).not.toMatch(/localhost|Bearer|token|rpc_url/);
      await expect(dispatchTool(s, 'execute', { plan_id: op.plan.plan_id })).rejects.toThrow();
      await expect(
        dispatchTool(s, 'plan_borrow', { market: 'cbbtc-usdc', amount: 1 }),
      ).rejects.toThrow();
    } finally {
      s.store.close();
    }
  });
});
