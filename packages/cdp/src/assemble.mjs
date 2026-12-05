import { build, version as esbuildVersion } from 'esbuild';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFile, mkdir, mkdtemp, chmod, writeFile, copyFile, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const assets = dirname(fileURLToPath(import.meta.url));

export async function assembleApprovalPage(cacheDirectory) {
  const sdkPath = require.resolve('@coinbase/cdp-core/package.json');
  const sdk = JSON.parse(await readFile(sdkPath, 'utf8'));
  if (sdk.version !== '0.0.134')
    throw new Error('Unsupported CDP version; transport verification required.');
  const solana = createRequire(createRequire(sdkPath).resolve('@solana/web3.js'));
  const jayson = JSON.parse(await readFile(solana.resolve('jayson/package.json'), 'utf8'));
  if (jayson.version !== '5.1.0')
    throw new Error(
      "CDP adapter requires jayson 5.1.0. In your installation project run: npm pkg set 'overrides.@solana/web3.js.jayson=5.1.0' && npm install. npm ignores overrides in dependencies.",
    );
  const identity = sha256(
    JSON.stringify({
      sdkPath,
      sdk: sdk.version,
      esbuild: esbuildVersion,
      page: sha256(await readFile(join(assets, 'page.js'))),
      builder: sha256(await readFile(fileURLToPath(import.meta.url))),
      html: sha256(await readFile(join(assets, 'page.html'))),
      css: sha256(await readFile(join(assets, 'style.css'))),
    }),
  );
  const root = resolve(
    cacheDirectory ??
      process.env.MORPHO_DIRECT_CDP_CACHE_DIR ??
      join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'morpho-direct-cdp'),
  );
  await mkdir(root, { recursive: true, mode: 0o700 });
  await chmod(root, 0o700);
  const directory = join(root, identity);
  try {
    const info = JSON.parse(await readFile(join(directory, 'build-info.json'), 'utf8'));
    if (
      info.identity !== identity ||
      !info.inputs.length ||
      Object.keys(info.outputs).sort().join(',') !== 'page.html,page.js,style.css'
    )
      throw new Error();
    for (const input of info.inputs)
      if (sha256(await readFile(input.path)) !== input.sha256) throw new Error();
    for (const [file, digest] of Object.entries(info.outputs))
      if (sha256(await readFile(join(directory, file))) !== digest) throw new Error();
    return { directory, reused: true, cdp: sdk.version };
  } catch {
    /* Missing or changed inputs/output require a fresh local assembly. */
  }
  const temporary = await mkdtemp(join(root, '.building-'));
  try {
    const result = await build({
      absWorkingDir: assets,
      entryPoints: [join(assets, 'page.js')],
      outfile: join(temporary, 'page.js'),
      bundle: true,
      minify: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      metafile: true,
      define: { 'process.env.NODE_ENV': '"production"' },
      legalComments: 'inline',
    });
    for (const file of ['page.html', 'style.css'])
      await copyFile(join(assets, file), join(temporary, file));
    const inputs = [];
    for (const input of Object.keys(result.metafile.inputs)) {
      const path = resolve(assets, input);
      inputs.push({ path, sha256: sha256(await readFile(path)) });
    }
    const outputs = {};
    for (const file of ['page.js', 'page.html', 'style.css']) {
      outputs[file] = sha256(await readFile(join(temporary, file)));
      await chmod(join(temporary, file), 0o600);
    }
    await writeFile(
      join(temporary, 'build-info.json'),
      JSON.stringify(
        {
          identity,
          cdp: sdk.version,
          sdkModified: false,
          inputs,
          outputs,
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );
    await rm(directory, { recursive: true, force: true });
    await rename(temporary, directory);
    return { directory, reused: false, cdp: sdk.version };
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
