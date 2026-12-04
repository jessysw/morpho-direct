import { request } from 'node:http';
import { describe, it, expect } from 'vitest';
import { startApproval } from '../src/approval/server.js';
import { service, config, snapshot, HASH } from './fixtures.js';

function http(
  origin: string,
  path: string,
  token?: string,
  data?: unknown,
  overrides: Record<string, string> = {},
) {
  const u = new URL(origin);
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const req = request(
      {
        hostname: '127.0.0.1',
        port: u.port,
        path,
        method: data ? 'POST' : 'GET',
        headers: {
          Host: u.host,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(data ? { Origin: origin, 'Content-Type': 'application/json' } : {}),
          ...overrides,
        },
      },
      (res) => {
        let text = '';
        res.on('data', (c) => {
          text += c;
        });
        res.on('end', () => resolve({ status: res.statusCode!, text }));
      },
    );
    req.on('error', reject);
    if (data) req.write(JSON.stringify(data));
    req.end();
  });
}
describe('loopback approval boundary', () => {
  it('rejects missing token, foreign Origin/Host and duplicate begins; persists before SDK submission', async () => {
    const c = config();
    c.signer.kind = 'cdp-embedded';
    c.signer.cdp_project_id = '00000000-0000-4000-8000-000000000001';
    const s = service(snapshot(), c);
    const op = await s.plan({ action: 'borrow', market: 'cbbtc-usdc', amount: '1' });
    const approval = await startApproval(s, op.plan.plan_id, { port: 0, timeoutMs: 5000 });
    const token = new URL(approval.url).hash.slice(1),
      data = { plan_id: op.plan.plan_id };
    try {
      expect((await http(approval.origin, '/plan')).status).toBe(403);
      expect((await http(approval.origin, '/plan', 'wrong')).status).toBe(403);
      expect(
        (await http(approval.origin, '/plan', token, undefined, { Host: 'attacker.example' }))
          .status,
      ).toBe(403);
      expect(
        (await http(approval.origin, '/begin', token, data, { Origin: 'https://attacker.example' }))
          .status,
      ).toBe(403);
      const view = await http(approval.origin, '/plan', token);
      expect(view.status).toBe(200);
      expect(view.text).not.toContain(token);
      expect((await http(approval.origin, '/begin', token, { plan_id: 'wrong' })).status).toBe(400);
      const begin = await http(approval.origin, '/begin', token, data);
      expect(begin.status).toBe(200);
      expect(s.store.get(op.plan.plan_id).state).toBe('submitting');
      expect((await http(approval.origin, '/begin', token, data)).status).toBe(400);
      expect(
        (await http(approval.origin, '/submitted', token, { ...data, user_op_hash: HASH })).status,
      ).toBe(200);
      expect(s.store.get(op.plan.plan_id).state).toBe('submitted');
    } finally {
      approval.close();
      await approval.closed;
      s.store.close();
    }
  });
  it('shuts down on timeout without authorizing anything', async () => {
    const c = config();
    c.signer.kind = 'cdp-embedded';
    c.signer.cdp_project_id = '00000000-0000-4000-8000-000000000001';
    const s = service(snapshot(), c),
      op = await s.plan({ action: 'borrow', market: 'cbbtc-usdc', amount: '1' });
    const approval = await startApproval(s, op.plan.plan_id, { port: 0, timeoutMs: 30 });
    await approval.closed;
    expect(s.store.get(op.plan.plan_id).state).toBe('simulated');
    s.store.close();
  });
});
