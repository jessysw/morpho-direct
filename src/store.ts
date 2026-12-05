import type { ExportFormat } from './export.js';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ToolError } from './errors.js';
import { verifyPlan, type Plan, type Simulation } from './plan.js';
export type State =
  | 'planned'
  | 'simulated'
  | 'refused'
  | 'expired'
  | 'cancelled'
  | 'submitting'
  | 'submitted'
  | 'unknown'
  | 'succeeded'
  | 'reverted'
  | 'exported'
  | 'partial';
export type Operation = {
  plan: Plan;
  state: State;
  simulation: Simulation | null;
  user_op_hash: string | null;
  tx_hash: string | null;
  tx_hashes: string[];
  export_format: ExportFormat | null;
  start_block: string | null;
  attempt_key: string | null;
  outcome: Record<string, unknown> | null;
};
type Row = {
  plan: string;
  state: State;
  simulation: string | null;
  user_op_hash: string | null;
  tx_hash: string | null;
  tx_hashes: string | null;
  export_format: ExportFormat | null;
  start_block: string | null;
  attempt_key: string | null;
  outcome: string | null;
};
export class Store {
  readonly db: DatabaseSync;
  constructor(directory: string) {
    if (directory !== ':memory:') {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      chmodSync(directory, 0o700);
    }
    this.db = new DatabaseSync(
      directory === ':memory:' ? ':memory:' : join(directory, 'ops.sqlite'),
      { timeout: 5000 },
    );
    if (directory !== ':memory:') chmodSync(join(directory, 'ops.sqlite'), 0o600);
    this.db.exec(`PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS plans (id TEXT PRIMARY KEY, plan TEXT NOT NULL, state TEXT NOT NULL, simulation TEXT, user_op_hash TEXT UNIQUE, tx_hash TEXT, start_block TEXT, attempt_key TEXT, outcome TEXT);
      CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, plan_id TEXT, kind TEXT NOT NULL, at TEXT NOT NULL, detail TEXT NOT NULL);`);
    const columns = this.db.prepare('PRAGMA table_info(plans)').all() as { name: string }[];
    for (const column of ['tx_hashes', 'export_format'])
      if (!columns.some((c) => c.name === column))
        this.db.exec(`ALTER TABLE plans ADD COLUMN ${column} TEXT`);
  }
  event(id: string | null, kind: string, detail: Record<string, unknown> = {}) {
    this.db
      .prepare('INSERT INTO events(plan_id,kind,at,detail) VALUES(?,?,?,?)')
      .run(id, kind, new Date().toISOString(), JSON.stringify(detail));
  }
  add(plan: Plan) {
    verifyPlan(plan);
    this.db
      .prepare('INSERT INTO plans(id,plan,state) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING')
      .run(plan.plan_id, JSON.stringify(plan), 'planned');
    this.event(plan.plan_id, 'planned', { source: plan.source });
  }
  get(id: string): Operation {
    const r = this.db.prepare('SELECT * FROM plans WHERE id=?').get(id) as Row | undefined;
    if (!r) throw new ToolError('STATE', 'Unknown local plan ID.');
    const plan = JSON.parse(r.plan) as Plan;
    verifyPlan(plan);
    return {
      plan,
      state: r.state,
      simulation: r.simulation ? JSON.parse(r.simulation) : null,
      user_op_hash: r.user_op_hash,
      tx_hash: r.tx_hash,
      tx_hashes: r.tx_hashes ? JSON.parse(r.tx_hashes) : [],
      export_format: r.export_format,
      start_block: r.start_block,
      attempt_key: r.attempt_key,
      outcome: r.outcome ? JSON.parse(r.outcome) : null,
    };
  }
  list(limit = 20): Operation[] {
    return (
      this.db
        .prepare('SELECT id FROM plans ORDER BY rowid DESC LIMIT ?')
        .all(Math.min(100, Math.max(1, limit))) as { id: string }[]
    ).map((r) => this.get(r.id));
  }
  simulated(id: string, simulation: Simulation) {
    const r = this.db
      .prepare(
        "UPDATE plans SET state='simulated', simulation=? WHERE id=? AND state IN ('planned','simulated')",
      )
      .run(JSON.stringify(simulation), id);
    if (r.changes !== 1) throw new ToolError('STATE', 'Plan is not available for simulation.');
    this.event(id, 'simulated', simulation);
  }
  transition(id: string, from: State[], to: State) {
    const result = this.db
      .prepare(
        `UPDATE plans SET state=? WHERE id=? AND state IN (${from.map(() => '?').join(',')})`,
      )
      .run(to, id, ...from);
    if (result.changes !== 1)
      throw new ToolError('STATE', 'Operation state changed; refusing a duplicate action.');
    this.event(id, to);
  }
  beginSubmission(id: string, startBlock: string) {
    // Persist uncertainty BEFORE allowing browser-to-provider submission. Never unlock on timeout.
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const active = this.db
        .prepare(
          "SELECT id FROM plans WHERE (state IN ('submitting','submitted','unknown','exported') OR (state='partial' AND json_extract(outcome,'$.unresolved')=1)) AND id != ?",
        )
        .get(id);
      if (active)
        throw new ToolError(
          'STATE',
          'Resolve the previous submitted/unknown/exported operation before another submission.',
        );
      this.transition(id, ['simulated'], 'submitting');
      this.db
        .prepare('UPDATE plans SET start_block=?,attempt_key=? WHERE id=?')
        .run(startBlock, randomUUID(), id);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  submitted(id: string, hash: string) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(hash))
      throw new ToolError('STATE', 'Invalid user operation hash.');
    const op = this.get(id);
    if (op.user_op_hash === hash.toLowerCase()) return;
    if (!['submitting', 'unknown'].includes(op.state) || op.user_op_hash)
      throw new ToolError('STATE', 'Submission is not awaiting a hash.');
    const changed = this.db
      .prepare(
        "UPDATE plans SET state='submitted', user_op_hash=? WHERE id=? AND state IN ('submitting','unknown') AND user_op_hash IS NULL",
      )
      .run(hash.toLowerCase(), id);
    if (changed.changes !== 1) {
      if (this.get(id).user_op_hash === hash.toLowerCase()) return;
      throw new ToolError('STATE', 'Operation changed while recording submission.');
    }
    this.event(id, 'submitted', { user_op_hash: hash.toLowerCase() });
  }
  finish(
    id: string,
    state: 'succeeded' | 'reverted' | 'partial',
    tx: string,
    outcome: Record<string, unknown>,
  ) {
    const r = this.db
      .prepare(
        "UPDATE plans SET state=?,tx_hash=?,outcome=? WHERE id=? AND state IN ('submitting','submitted','unknown','exported','partial')",
      )
      .run(state, tx, JSON.stringify(outcome), id);
    if (r.changes !== 1) throw new ToolError('STATE', 'Cannot confirm this operation state.');
    this.event(id, state, { transaction: tx });
  }
  attachPosition(id: string, observation: Record<string, unknown>) {
    const result = this.db
      .prepare(
        "UPDATE plans SET outcome=json_set(outcome,'$.position_read',json(?)) WHERE id=? AND state IN ('succeeded','reverted','partial')",
      )
      .run(JSON.stringify(observation), id);
    if (result.changes !== 1)
      throw new ToolError('STATE', 'Only confirmed operations can receive a position observation.');
    this.event(id, 'position_read', observation);
  }
  export(id: string, format: ExportFormat = 'coinbase') {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (
        this.db
          .prepare(
            "SELECT id FROM plans WHERE (state IN ('submitting','submitted','unknown','exported') OR (state='partial' AND json_extract(outcome,'$.unresolved')=1)) AND id != ?",
          )
          .get(id)
      )
        throw new ToolError(
          'STATE',
          'Resolve the previous active operation before exporting another.',
        );
      this.transition(id, ['simulated'], 'exported');
      this.db
        .prepare('UPDATE plans SET start_block=?,export_format=? WHERE id=?')
        .run((BigInt(this.get(id).simulation!.block) + 1n).toString(), format, id);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  recordExternal(
    id: string,
    hashes: string[],
    state: 'succeeded' | 'reverted' | 'partial' | 'unknown',
    outcome: Record<string, unknown> | null,
  ) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.recordHashes(id, hashes);
      if (state === 'unknown') this.transition(id, [this.get(id).state], 'unknown');
      else this.finish(id, state, hashes[Number(outcome!.verified_transactions) - 1]!, outcome!);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  private recordHashes(id: string, hashes: string[]) {
    this.db.prepare('UPDATE plans SET tx_hashes=? WHERE id=?').run(JSON.stringify(hashes), id);
  }
  close() {
    this.db.close();
  }
}
