import { createServer, type IncomingMessage } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { safeError, ToolError } from '../errors.js';
import type { Service } from '../service.js';

export async function startApproval(
  service: Service,
  id: string,
  options: { port?: number; timeoutMs?: number } = {},
) {
  if (service.config.signer.kind !== 'cdp-embedded')
    throw new ToolError(
      'CONFIG',
      'Browser signing requires your own cdp-embedded configuration. Use export for unsigned plans.',
    );
  await service.revalidate(id);
  const token = randomBytes(32).toString('hex');
  let origin = '',
    busy = false;
  let closeResolve: () => void;
  const closed = new Promise<void>((resolve) => {
    closeResolve = resolve;
  });
  const authorize = (req: IncomingMessage) => {
    const given = req.headers.authorization ?? '';
    const expected = `Bearer ${token}`;
    return (
      given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected))
    );
  };
  const body = async (req: IncomingMessage) => {
    let text = '';
    for await (const chunk of req) {
      text += String(chunk);
      if (text.length > 2048) throw new ToolError('REFUSED', 'Request body too large.');
    }
    try {
      return JSON.parse(text || '{}') as Record<string, unknown>;
    } catch {
      throw new ToolError('REFUSED', 'Expected JSON.');
    }
  };
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' https://api.cdp.coinbase.com https://secure-wallet.cdp.coinbase.com; frame-src https://secure-wallet.cdp.coinbase.com; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    const respond = (status: number, value: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    if (
      req.headers.host !== new URL(origin).host ||
      (req.headers.origin && req.headers.origin !== origin) ||
      req.headers['sec-fetch-site'] === 'cross-site'
    ) {
      respond(403, { error: 'Foreign Host or Origin refused.' });
      return;
    }
    try {
      const pathname = new URL(req.url ?? '/', origin).pathname;
      if (req.method === 'GET' && ['/', '/page.js', '/style.css'].includes(pathname)) {
        const file = pathname === '/' ? 'page.html' : pathname.slice(1);
        res.setHeader(
          'Content-Type',
          file.endsWith('.js')
            ? 'text/javascript'
            : file.endsWith('.css')
              ? 'text/css'
              : 'text/html',
        );
        res.end(await readFile(new URL(`./${file}`, import.meta.url)));
        return;
      }
      if (!authorize(req)) {
        respond(403, { error: 'Missing or invalid approval token.' });
        return;
      }
      if (req.method === 'GET' && pathname === '/plan') {
        respond(200, {
          ...service.store.get(id),
          project_id: service.config.signer.cdp_project_id,
          use_paymaster: service.config.signer.use_paymaster,
        });
        return;
      }
      if (
        req.method !== 'POST' ||
        req.headers.origin !== origin ||
        req.headers['content-type'] !== 'application/json'
      ) {
        respond(403, { error: 'Same-origin JSON POST required.' });
        return;
      }
      if (busy) {
        respond(409, { error: 'Approval request already in progress.' });
        return;
      }
      busy = true;
      try {
        const data = await body(req);
        if (data.plan_id !== id) throw new ToolError('REFUSED', 'Plan ID mismatch.');
        if (pathname === '/begin') {
          const fresh = await service.revalidate(id);
          service.store.beginSubmission(id, fresh.simulation!.block);
          respond(200, { ...fresh, attempt_key: service.store.get(id).attempt_key });
        } else if (pathname === '/submitted') {
          service.store.submitted(id, String(data.user_op_hash ?? ''));
          respond(200, { state: 'submitted', confirm_command: `morpho-direct confirm ${id}` });
          setTimeout(stop, 200);
        } else if (pathname === '/unknown') {
          service.store.transition(id, ['submitting'], 'unknown');
          respond(200, { state: 'unknown' });
          setTimeout(stop, 200);
        } else if (pathname === '/cancel') {
          service.store.transition(id, ['simulated'], 'cancelled');
          respond(200, { state: 'cancelled' });
          setTimeout(stop, 200);
        } else respond(404, { error: 'Unknown endpoint.' });
      } finally {
        busy = false;
      }
    } catch (e) {
      respond(400, { error: safeError(e) });
    }
  });
  const stop = () => {
    clearTimeout(timer);
    server.close(() => closeResolve());
    server.closeIdleConnections();
  };
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? service.config.signer.approval_port, '127.0.0.1', resolve);
  });
  origin = `http://localhost:${(server.address() as AddressInfo).port}`;
  const timer = setTimeout(stop, options.timeoutMs ?? 15 * 60 * 1000);
  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  return { url: `${origin}/#${token}`, origin, closed, close: stop };
}
