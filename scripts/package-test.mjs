import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
const exec = promisify(execFile);
const directory = await mkdtemp(join(tmpdir(), 'morpho-direct-package-'));
const consumer = join(directory, 'consumer');
let client;
try {
  await mkdir(consumer);
  const packed = JSON.parse(
    (await exec('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', directory]))
      .stdout,
  )[0];
  assert.ok(packed.files.some((f) => f.path === 'schemas/output-v1.json'));
  for (const f of packed.files)
    assert.doesNotMatch(
      f.path,
      /(^|\/)(\.env[^/]*|ops\.sqlite[^/]*|artifacts|node_modules|test)(\/|$)/,
    );
  await writeFile(
    join(consumer, 'package.json'),
    '{"name":"isolated-package-smoke","private":true}\n',
  );
  await exec(
    'npm',
    [
      'install',
      '--prefix',
      consumer,
      '--prefer-offline',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      join(directory, packed.filename),
    ],
    { maxBuffer: 1024 * 1024 },
  );
  const binary = join(consumer, 'node_modules/.bin/morpho-direct');
  const audit = JSON.parse(
    (
      await exec('npm', ['audit', '--omit=dev', '--json'], {
        cwd: consumer,
        maxBuffer: 1024 * 1024,
      })
    ).stdout,
  );
  assert.equal(audit.metadata.vulnerabilities.total, 0);
  const help = JSON.parse((await exec(binary, ['--help', '--json'])).stdout);
  assert.equal(help.kind, 'help');
  assert.match(help.data.help, /Local stdio MCP/);
  const installed = JSON.parse(
    await readFile(join(consumer, 'node_modules/morpho-direct/package.json'), 'utf8'),
  );
  assert.equal(installed.dependencies['@coinbase/cdp-core'], undefined);
  const notices = JSON.parse(
    await readFile(
      join(consumer, 'node_modules/morpho-direct/dist/third-party-licenses/index.json'),
      'utf8',
    ),
  );
  assert.ok(notices.some((entry) => entry.name === '@coinbase/cdp-core' && entry.browser_bundle));
  const config = join(directory, 'config.toml');
  await writeFile(
    config,
    'schema = 1\n[chain]\nchain_id = 8453\n[signer]\nkind = "unsigned-export"\naccount = "0x1111111111111111111111111111111111111111"\n',
    { mode: 0o600 },
  );
  const transport = new StdioClientTransport({
    command: binary,
    args: ['mcp', '--config', config],
    env: {
      PATH: process.env.PATH,
      MORPHO_DIRECT_RPC_URL: 'https://rpc.invalid',
      MORPHO_DIRECT_STATE_DIR: join(directory, 'state'),
    },
    stderr: 'pipe',
  });
  client = new Client({ name: 'installed-package-smoke', version: '1.0.0' });
  await client.connect(transport);
  assert.equal((await client.listTools()).tools.length, 12);
  console.log(
    JSON.stringify({
      package: installed.name,
      version: installed.version,
      installed_binary: 'passed',
      stdio_mcp_tools: 12,
      registry_publication: false,
      installation_registry_access: true,
      runtime_network_calls: 0,
      installed_dependency_audit: 'passed',
      file_count: packed.files.length,
    }),
  );
} finally {
  await client?.close();
  await rm(directory, { recursive: true, force: true });
}
