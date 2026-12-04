import { createRequire } from 'node:module';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, it, expect } from 'vitest';
import { createMcpServer } from '../src/mcp.js';
import { service, TX } from './fixtures.js';

describe('integration contracts', () => {
  it('negotiates MCP and plans through the protocol without a network listener', async () => {
    const s = service(),
      server = createMcpServer(s),
      client = new Client({ name: 'test-client', version: '1.0.0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(b);
      await client.connect(a);
      const list = await client.listTools();
      expect(list.tools).toHaveLength(12);
      const result = await client.callTool({
        name: 'plan_borrow',
        arguments: { market: 'cbbtc-usdc', amount: '1' },
      });
      expect(result.isError).not.toBe(true);
      expect(JSON.stringify(result)).toContain('simulated');
      expect(s.store.list()[0]!.plan.source).toBe('mcp');
      const planId = s.store.list()[0]!.plan.plan_id;
      const completed = await s.plan({ market: 'cbbtc-usdc', action: 'borrow', amount: '2' });
      s.store.beginSubmission(completed.plan.plan_id, '123456');
      s.store.finish(completed.plan.plan_id, 'succeeded', TX, { block: '123456' });
      const sentinel = 'MORPHO_SYNTHETIC_SECRET_7f5a';
      const args: Record<string, Record<string, unknown>> = {
        get_position: { market: 'cbbtc-usdc' },
        plan_borrow: { market: 'cbbtc-usdc', amount: '1' },
        plan_repay: { market: 'cbbtc-usdc', amount: '1' },
        plan_add_collateral: { market: 'cbbtc-usdc', amount: '0.0001' },
        plan_withdraw_collateral: { market: 'cbbtc-usdc', amount: '0.0001' },
        plan_close: { market: 'cbbtc-usdc' },
        get_plan: { plan_id: planId },
        request_approval: { plan_id: planId },
        get_operation_status: { plan_id: completed.plan.plan_id },
      };
      process.env.MORPHO_DIRECT_RPC_URL = `https://rpc.invalid/${sentinel}`;
      try {
        for (const tool of list.tools) {
          const response = await client.callTool({
            name: tool.name,
            arguments: args[tool.name] ?? {},
          });
          expect(response.isError, tool.name).not.toBe(true);
          expect(JSON.stringify(response)).not.toContain(sentinel);
          expect(JSON.stringify(response)).not.toContain('#token=');
          const rejected = await client.callTool({
            name: tool.name,
            arguments: { secret: sentinel },
          });
          expect(rejected.isError).toBe(true);
          expect(JSON.stringify(rejected)).not.toContain(sentinel);
        }
      } finally {
        delete process.env.MORPHO_DIRECT_RPC_URL;
      }
    } finally {
      await client.close();
      await server.close();
      s.store.close();
    }
  });
  it('keeps the Solana SDK browser JSON-RPC contract compatible after the security override', async () => {
    const BrowserClient = createRequire(import.meta.url)('jayson/lib/client/browser');
    const client = new BrowserClient(
      (message: string, callback: (error: null, response: string) => void) => {
        const req = JSON.parse(message) as { id: string; method: string; params: unknown[] };
        expect(req.id).toMatch(/^[a-f0-9-]{36}$/);
        expect(req.method).toBe('getVersion');
        callback(
          null,
          JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { version: 'synthetic' } }),
        );
      },
      { version: 2 },
    );
    const value = await new Promise((resolve, reject) =>
      client.request('getVersion', [], (err: Error | null, response: unknown) =>
        err ? reject(err) : resolve(response),
      ),
    );
    expect(value).toHaveProperty('result.version', 'synthetic');
  });
});
