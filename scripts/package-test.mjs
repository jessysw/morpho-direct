import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { coinbaseCodeSignatures, verifyPackedOwnership } from './package-ownership.mjs';
import { runtimeFingerprint } from './runtime-fingerprint.mjs';
import { transform } from 'esbuild';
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
  const adapterPacked = JSON.parse(
    (
      await exec('npm', [
        'pack',
        '--workspace=morpho-direct-cdp',
        '--ignore-scripts',
        '--json',
        '--pack-destination',
        directory,
      ])
    ).stdout,
  )[0];
  const sdkRequire = createRequire(new URL('../packages/cdp/package.json', import.meta.url));
  const sdkDirectory = dirname(dirname(sdkRequire.resolve('@coinbase/cdp-core/package.json')));
  const signatures = await coinbaseCodeSignatures(sdkDirectory);
  assert.ok(signatures.length > 20);
  const coreExpected = join(directory, 'core-expected');
  await exec(process.execPath, ['node_modules/typescript/bin/tsc', '--outDir', coreExpected]);
  const adapterExpected = join(directory, 'adapter-expected');
  await mkdir(adapterExpected);
  for (const name of ['index', 'assemble'])
    await writeFile(
      join(adapterExpected, `${name}.js`),
      await readFile(`packages/cdp/src/${name}.mjs`),
    );
  const page = await transform(await readFile('packages/cdp/src/page.ts', 'utf8'), {
    loader: 'ts',
    format: 'esm',
    target: 'es2022',
    sourcemap: false,
  });
  await writeFile(join(adapterExpected, 'page.js'), page.code);
  for (const [pkg, expected, label] of [
    [packed, coreExpected, 'core'],
    [adapterPacked, adapterExpected, 'cdp'],
  ]) {
    const unpacked = join(directory, label);
    await mkdir(unpacked);
    await exec('tar', ['-xzf', join(directory, pkg.filename), '-C', unpacked]);
    await verifyPackedOwnership(unpacked, pkg, expected, signatures);
  }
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
      '--workspaces=false',
      '--prefer-offline',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      join(directory, packed.filename),
    ],
    { cwd: consumer, maxBuffer: 1024 * 1024 },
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
  await assert.rejects(
    exec(process.execPath, ['--input-type=module', '-e', "await import('@coinbase/cdp-core')"], {
      cwd: consumer,
    }),
  );
  const missing = await exec(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import {loadApprovalAdapter} from './node_modules/morpho-direct/dist/approval/server.js';try{await loadApprovalAdapter();process.exitCode=1;}catch(e){if(e.code!=='CONFIG'||!e.message.includes('npm install'))throw e;console.log('install hint verified');}",
    ],
    { cwd: consumer },
  );
  assert.match(missing.stdout, /install hint verified/);
  const notices = JSON.parse(
    await readFile(
      join(consumer, 'node_modules/morpho-direct/dist/third-party-licenses/index.json'),
      'utf8',
    ),
  );
  assert.ok(notices.every((entry) => !entry.name.startsWith('@coinbase/')));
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
  await exec(
    'npm',
    [
      'install',
      '--workspaces=false',
      '--ignore-scripts',
      '--no-fund',
      '--no-audit',
      join(directory, adapterPacked.filename),
    ],
    { cwd: consumer, maxBuffer: 1024 * 1024 },
  );
  // npm ignores a dependency's overrides. The adapter fails closed and documents
  // the consumer-root override; it never silently rewrites a consumer manifest.
  await assert.rejects(
    exec(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import {assembleApprovalPage} from 'morpho-direct-cdp/assemble';await assembleApprovalPage();",
      ],
      { cwd: consumer },
    ),
    /jayson 5.1.0/,
  );
  // Run the exact documented command: a dot in web3.js must remain in the key.
  await exec('npm', ['pkg', 'set', 'overrides[@solana/web3.js].jayson=5.1.0'], {
    cwd: consumer,
  });
  const consumerManifest = JSON.parse(await readFile(join(consumer, 'package.json'), 'utf8'));
  assert.deepEqual(consumerManifest.overrides, {
    '@solana/web3.js': { jayson: '5.1.0' },
  });
  await rm(join(consumer, 'node_modules'), { recursive: true, force: true });
  await rm(join(consumer, 'package-lock.json'), { force: true });
  await exec(
    'npm',
    ['install', '--workspaces=false', '--ignore-scripts', '--no-fund', '--no-audit'],
    { cwd: consumer },
  );
  const adapterAudit = JSON.parse(
    (
      await exec('npm', ['audit', '--omit=dev', '--json'], {
        cwd: consumer,
        maxBuffer: 1024 * 1024,
      })
    ).stdout,
  );
  assert.equal(adapterAudit.metadata.vulnerabilities.total, 0);
  const tree = JSON.parse(await readFile(join(consumer, 'package-lock.json'), 'utf8'));
  const jaysons = Object.entries(tree.packages).filter(([name]) =>
    name.endsWith('node_modules/jayson'),
  );
  assert.ok(
    jaysons.length > 0 && jaysons.every(([, item]) => item.version === '5.1.0'),
    'Consumer-root adapter override must resolve Jayson 5.1.0',
  );
  const assembly = await exec(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import {assembleApprovalPage} from 'morpho-direct-cdp/assemble';const result=await assembleApprovalPage(${JSON.stringify(join(directory, 'cache'))});console.log(JSON.stringify({cdp:result.cdp}));`,
    ],
    { cwd: consumer, maxBuffer: 1024 * 1024 },
  );
  assert.equal(JSON.parse(assembly.stdout).cdp, '0.0.134');
  await mkdir('artifacts', { recursive: true });
  await writeFile(
    'artifacts/package-results.json',
    JSON.stringify(
      {
        kind: 'package-ownership-verification',
        runtime_fingerprint: await runtimeFingerprint(),
        packages: [
          { name: packed.name, files: packed.files.length },
          { name: adapterPacked.name, files: adapterPacked.files.length },
        ],
        coinbase_code_in_tarballs: false,
        sdk_modified: false,
        core_without_adapter: 'passed',
        missing_adapter_hint: 'passed',
        local_adapter_assembly: 'passed',
        jayson_override_consumer: 'passed',
        installed_dependency_audit: 'passed',
      },
      null,
      2,
    ),
  );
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
      adapter_file_count: adapterPacked.files.length,
      coinbase_code_in_tarballs: false,
      adapter_install_and_assembly: 'passed',
    }),
  );
} finally {
  await client?.close();
  await rm(directory, { recursive: true, force: true });
}
