import { it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.js';
import { buildPlan, planHash } from '../src/plan.js';
import { config, snapshot, SIMULATION, TX } from './fixtures.js';
it('migrates an old journal without changing its plan hash and retains unresolved partial locks after reopening', () => {
  const directory = mkdtempSync(join(tmpdir(), 'morpho-migration-'));
  let store: Store | undefined;
  try {
    const oldPlan = buildPlan(config(), snapshot(), {
      action: 'borrow',
      market: 'cbbtc-usdc',
      amount: '1',
    });
    delete oldPlan.account_type;
    const { plan_id: ignored, ...body } = oldPlan;
    void ignored;
    oldPlan.plan_id = planHash(body);
    const db = new DatabaseSync(join(directory, 'ops.sqlite'));
    db.exec(
      'CREATE TABLE plans (id TEXT PRIMARY KEY, plan TEXT NOT NULL, state TEXT NOT NULL, simulation TEXT, user_op_hash TEXT UNIQUE, tx_hash TEXT, start_block TEXT, attempt_key TEXT, outcome TEXT)',
    );
    db.prepare('INSERT INTO plans(id,plan,state,simulation,start_block) VALUES(?,?,?,?,?)').run(
      oldPlan.plan_id,
      JSON.stringify(oldPlan),
      'exported',
      JSON.stringify(SIMULATION),
      '123457',
    );
    db.close();
    store = new Store(directory);
    expect(store.get(oldPlan.plan_id)).toMatchObject({
      plan: oldPlan,
      state: 'exported',
      tx_hashes: [],
      export_format: null,
    });
    store.recordExternal(oldPlan.plan_id, [TX], 'partial', {
      verified_transactions: 1,
      unresolved: true,
    });
    store.close();
    store = new Store(directory);
    expect(store.get(oldPlan.plan_id)).toMatchObject({
      state: 'partial',
      tx_hashes: [TX],
      outcome: { unresolved: true },
    });
    const next = buildPlan(config(), snapshot(), {
      action: 'borrow',
      market: 'cbbtc-usdc',
      amount: '2',
    });
    store.add(next);
    store.simulated(next.plan_id, SIMULATION);
    expect(() => store!.export(next.plan_id)).toThrow(/previous active/);
  } finally {
    store?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
