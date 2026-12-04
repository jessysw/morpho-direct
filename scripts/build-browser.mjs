import { build } from 'esbuild';
import { readFile, mkdir, copyFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { patchGasOverride, CDP_VERSION } from './cdp-patch.mjs';
const require = createRequire(import.meta.url);
const packagePath = require.resolve('@coinbase/cdp-core/package.json');
const pkg = JSON.parse(await readFile(packagePath, 'utf8'));
if (pkg.version !== CDP_VERSION)
  throw new Error('Review the gas override patch before upgrading CDP.');
let patched = 0;
await mkdir('dist/approval', { recursive: true });
const result = await build({
  entryPoints: ['src/approval/page.ts'],
  outfile: 'dist/approval/page.js',
  bundle: true,
  minify: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  metafile: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'linked',
  plugins: [
    {
      name: 'checked-cdp-gas-override',
      setup(b) {
        b.onLoad({ filter: /@coinbase\/cdp-core\/dist\/esm\/index\.web37\.js$/ }, async (args) => {
          const code = await readFile(args.path, 'utf8');
          patched++;
          return {
            contents: patchGasOverride(code, pkg.version),
            loader: 'js',
            resolveDir: dirname(args.path),
          };
        });
      },
    },
  ],
});
if (patched !== 1) throw new Error('CDP gas patch was not applied exactly once.');
for (const name of ['page.html', 'style.css'])
  await copyFile(join('src/approval', name), join('dist/approval', name));
await writeFile(
  'dist/approval/build-info.json',
  JSON.stringify(
    { cdp: pkg.version, patchApplied: true, inputs: Object.keys(result.metafile.inputs) },
    null,
    2,
  ),
);
