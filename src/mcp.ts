import { createRequire } from 'node:module';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { safeError, ToolError } from './errors.js';
import { intentSchema, type Intent } from './plan.js';
import type { Service } from './service.js';
import { response, type OutputKind } from './output.js';

const planId = z.string().regex(/^pln_[a-f0-9]{64}$/);
const market = z.enum(['cbbtc-usdc', 'weth-usdc']);
const schemas = {
  list_markets: z.object({}).strict(),
  get_account: z.object({}).strict(),
  get_position: z.object({ market }).strict(),
  plan_borrow: intentSchema.omit({ action: true }),
  plan_repay: intentSchema.omit({ action: true }),
  plan_add_collateral: intentSchema.omit({ action: true }),
  plan_withdraw_collateral: intentSchema.omit({ action: true }),
  plan_close: intentSchema.omit({ action: true }),
  get_plan: z.object({ plan_id: planId }).strict(),
  request_approval: z.object({ plan_id: planId }).strict(),
  list_operations: z.object({ limit: z.number().int().min(1).max(100).default(20) }).strict(),
  get_operation_status: z.object({ plan_id: planId }).strict(),
};
type ToolName = keyof typeof schemas;
const actions: Partial<Record<ToolName, Intent['action']>> = {
  plan_borrow: 'borrow',
  plan_repay: 'repay',
  plan_add_collateral: 'add-collateral',
  plan_withdraw_collateral: 'withdraw',
  plan_close: 'close',
};
const descriptions: Record<ToolName, string> = {
  list_markets:
    'Read supported Base markets, oracle prices, LLTV and instantaneous borrow APR (not APY).',
  get_account: 'Read configured account and onchain balances. Never returns credentials.',
  get_position: 'Read collateral, accrued debt, LTV and liquidation price at one block.',
  plan_borrow:
    'Plan and simulate a borrow. Does NOT sign or submit. Human approval required. Receivers are configured allowlist names.',
  plan_repay:
    'Plan and simulate partial/all repayment with optional withdrawal. Does NOT repay until a human signs.',
  plan_add_collateral: 'Plan and simulate additional collateral. Does NOT move funds.',
  plan_withdraw_collateral: 'Plan and simulate a withdrawal. Does NOT move funds.',
  plan_close:
    'Plan and simulate repayment of all debt and withdrawal of all collateral. Requires human signing.',
  get_plan:
    'Read a local plan and its lifecycle state. A simulated plan is not a completed transaction.',
  request_approval:
    'Return a command for the HUMAN to run in their terminal. Does not start a server, expose a token, approve or sign.',
  list_operations: 'Read local operation records.',
  get_operation_status: 'Reconcile a known submission from chain. Never resubmits or signs.',
};
export const MCP_TOOLS = Object.entries(schemas).map(([name, schema]) => ({
  name,
  description: descriptions[name as ToolName],
  inputSchema: z.toJSONSchema(schema) as { type: 'object'; properties: Record<string, unknown> },
  annotations: {
    readOnlyHint: !name.startsWith('plan_') && name !== 'get_operation_status',
    destructiveHint: false,
    openWorldHint: true,
  },
}));
export async function dispatchTool(service: Service, name: string, args: unknown) {
  service.store.event(null, 'mcp_call', {
    tool: Object.hasOwn(schemas, name) ? name : 'unknown',
    source: 'mcp',
  });
  if (!Object.hasOwn(schemas, name))
    throw new ToolError('REFUSED', 'Unknown tool. No signing, sending or execution tool exists.');
  const tool = name as ToolName;
  const parsed = schemas[tool].safeParse(args ?? {});
  if (!parsed.success)
    throw new ToolError('REFUSED', 'Invalid tool arguments. Use the advertised schema.');
  const data = parsed.data as { market?: Intent['market']; plan_id?: string; limit?: number };
  const action = actions[tool];
  if (action) return service.plan({ ...parsed.data, action } as Intent, 'mcp');
  switch (tool) {
    case 'list_markets':
      return service.status();
    case 'get_account':
      return {
        account: service.config.signer.account,
        gas_reserve_eth: service.config.limits.gas_reserve_eth,
        markets: await service.status(),
      };
    case 'get_position':
      return service.status(data.market!);
    case 'get_plan':
      return service.store.get(data.plan_id!);
    case 'request_approval': {
      const op = service.store.get(data.plan_id!);
      if (op.state !== 'simulated' || Date.now() >= Date.parse(op.plan.expires_at))
        throw new ToolError(
          'REFUSED',
          'Only an unexpired simulated plan can request human approval.',
        );
      return {
        plan_id: op.plan.plan_id,
        approve_command: `morpho-direct approve ${op.plan.plan_id}`,
        expires_at: op.plan.expires_at,
        instruction:
          'Ask the human to run this command with the same config and state directory. Do not run it on their behalf. Only the human reviews and signs in their browser.',
      };
    }
    case 'list_operations':
      return service.store.list(data.limit);
    case 'get_operation_status':
      return service.confirm(data.plan_id!);
  }
}
export function createMcpServer(service: Service) {
  const server = new Server(
    { name: 'morpho-direct', version: createRequire(import.meta.url)('../package.json').version },
    {
      capabilities: { tools: {} },
      instructions:
        'Local read/plan-only Morpho toolkit. Plans are NOT transactions. No signing or broadcasting through MCP. A human must run the approval command and inspect the exact plan. Never request secrets.',
    },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: MCP_TOOLS }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    try {
      const data = await dispatchTool(service, request.params.name, request.params.arguments);
      const result = response(request.params.name as OutputKind, data);
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    } catch (error) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: JSON.stringify({ schema: 'morpho-direct/v1', error: safeError(error) }),
          },
        ],
      };
    }
  });
  return server;
}
export async function startMcp(service: Service) {
  const server = createMcpServer(service);
  await server.connect(new StdioServerTransport());
  return server;
}
