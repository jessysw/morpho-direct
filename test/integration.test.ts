import { createRequire } from 'node:module';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, it, expect } from 'vitest';
import { createMcpServer } from '../src/mcp.js';
import { service } from './fixtures.js';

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
