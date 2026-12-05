import { decodeFunctionData, type PublicClient } from 'viem';
import { client, readSnapshot, describeSnapshot, type Snapshot } from './chain/read.js';
import { MARKETS, TOKENS, erc20Abi, type MarketKey } from './chain/registry.js';
import type { Config } from './config.js';
import { ToolError, refuse, safeError } from './errors.js';
import { buildPlan, canonical, type Intent, type Plan, type Simulation } from './plan.js';
import { repayMinimum, units, WAD } from './morpho/math.js';
import { simulate } from './simulate.js';
import type { Store } from './store.js';
import { exportArtifact, type ExportFormat } from './export.js';
import { confirm } from './confirm.js';

export class Service {
  readonly rpc: PublicClient;
  private readonly confirmationRpc: PublicClient | undefined;
  constructor(
    readonly config: Config,
    readonly store: Store,
    readonly read: (market: MarketKey) => Promise<Snapshot> = (market) =>
      readSnapshot(config, market),
    rpc?: PublicClient,
    readonly simulatePlan: (plan: Plan, rpc: PublicClient) => Promise<Simulation> = simulate,
  ) {
    this.rpc = rpc ?? client(config);
    this.confirmationRpc = rpc;
  }
  async status(market?: MarketKey) {
    const keys = market
      ? [market]
      : (Object.keys(MARKETS) as MarketKey[]).filter((k) => this.config.markets[k].enabled);
    return Promise.all(keys.map(async (k) => describeSnapshot(await this.read(k))));
  }
  async plan(input: Intent, source: 'cli' | 'mcp' = 'cli') {
    const plan = buildPlan(this.config, await this.read(input.market), input, source);
    this.store.add(plan);
    try {
      this.store.simulated(plan.plan_id, await this.simulatePlan(plan, this.rpc));
    } catch (e) {
      this.store.transition(plan.plan_id, ['planned'], 'refused');
      throw e;
    }
    return this.store.get(plan.plan_id);
  }
  async revalidate(id: string) {
    const op = this.store.get(id),
      p = op.plan;
    if (!['simulated'].includes(op.state))
      throw new ToolError(
        'STATE',
        'This plan cannot be signed again. Use confirm for submitted, unknown or exported operations.',
      );
    if (Date.now() >= Date.parse(p.expires_at)) {
      this.store.transition(id, ['simulated'], 'expired');
      throw new ToolError('REFUSED', 'Plan expired. Create and review a new plan.');
    }
    const snapshot = await this.read(p.market);
    const fresh = buildPlan(this.config, snapshot, p.intent, p.source);
    refuse(
      p.account.toLowerCase() === fresh.account.toLowerCase() &&
        (p.account_type ?? 'coinbase-smart-wallet') === fresh.account_type,
      'Account or account type changed. Create a new plan.',
    );
    // Repay-all interest grows. Keep the exact originally approved allowance, only
    // while it still covers current debt plus the minimum inclusion cushion.
    const normalized = fresh.calls.map((call, index) => {
      const old = p.calls[index];
      if (
        (p.intent.action === 'close' ||
          (p.intent.amount === 'all' && p.intent.action === 'repay')) &&
        old &&
        call.to.toLowerCase() === TOKENS.USDC.address.toLowerCase()
      ) {
        const a = decodeFunctionData({ abi: erc20Abi, data: old.data });
        const b = decodeFunctionData({ abi: erc20Abi, data: call.data });
        if (
          a.functionName === 'approve' &&
          b.functionName === 'approve' &&
          a.args[1] > 0n &&
          b.args[1] > 0n
        ) {
          refuse(
            a.args[1] >= repayMinimum(snapshot.debt),
            'Repay-all allowance is stale; create a new plan.',
          );
          return { ...call, data: old.data };
        }
      }
      return call;
    });
    const comparable = (calls: Plan['calls']) =>
      calls.map(({ to, value, data }) => ({ to: to.toLowerCase(), value, data }));
    refuse(
      canonical(comparable(p.calls)) === canonical(comparable(normalized)),
      'Calls or receiver permissions changed. Create and review a new plan.',
    );
    const oldRatio = units(p.projection.ltv_after, 18),
      newRatio = units(fresh.projection.ltv_after, 18);
    const difference = oldRatio > newRatio ? oldRatio - newRatio : newRatio - oldRatio;
    const notice = units(this.config.limits.notice_ltv, 18);
    refuse(
      difference <= WAD / 1000n &&
        !(oldRatio < notice && newRatio >= notice) &&
        p.projection.risk === fresh.projection.risk,
      'Position projection changed materially. Create and review a new plan.',
    );
    const simulation = await this.simulatePlan(p, this.rpc);
    refuse(
      Date.now() < Date.parse(p.expires_at),
      'Plan expired during validation. Create and review a new plan.',
    );
    this.store.simulated(id, simulation);
    return { ...this.store.get(id), current_projection: fresh.projection };
  }
  async export(id: string, format: ExportFormat = 'coinbase') {
    const stored = this.store.get(id);
    const artifact = exportArtifact(stored.plan, format);
    if (stored.state === 'exported')
      refuse(
        (stored.export_format ?? 'coinbase') === format,
        'An exported plan cannot change format.',
      );
    const op = stored.state === 'exported' ? stored : await this.revalidate(id);
    if (stored.state !== 'exported') this.store.export(id, format);
    return {
      ...op,
      state: 'exported',
      ...artifact,
      chain_id: 8453,
      account: op.plan.account,
      calls: op.plan.calls,
    };
  }
  async confirm(id: string, tx?: string | string[], userOp?: string) {
    const result = await confirm(
      this.config,
      this.store,
      id,
      { tx, userOp },
      this.confirmationRpc ?? client(this.config, true),
    );
    if (!['succeeded', 'reverted', 'partial'].includes(result.state)) return result;
    // Refresh failure must not undo a proven outcome or permit a resend.
    try {
      const snapshot = await this.read(result.plan.market);
      refuse(
        snapshot.block >= BigInt(String(result.outcome!.block)),
        'Position RPC has not reached the confirmed transaction block.',
      );
      this.store.attachPosition(id, {
        status: 'read',
        observed_at: new Date().toISOString(),
        position: describeSnapshot(snapshot),
      });
    } catch (error) {
      this.store.attachPosition(id, {
        status: 'unavailable',
        observed_at: new Date().toISOString(),
        error: safeError(error),
      });
    }
    return this.store.get(id);
  }
  async reconcileApproval(id: string) {
    const op = this.store.get(id);
    return [
      'submitting',
      'submitted',
      'unknown',
      'exported',
      'succeeded',
      'reverted',
      'partial',
    ].includes(op.state)
      ? this.confirm(id)
      : null;
  }
}
