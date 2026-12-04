import { build } from 'esbuild';
import { readFile, mkdir, copyFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
const require = createRequire(import.meta.url);
const packagePath = require.resolve('@coinbase/cdp-core/package.json');
const pkg = JSON.parse(await readFile(packagePath, 'utf8'));
if (pkg.version !== '0.0.133')
  throw new Error('Review the gas override patch before upgrading CDP.');
let patched = 0;
const needle = 'value: String(e.value ?? 0n),\n          data: e.data ?? "0x"';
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
          if (!code.includes(needle))
            throw new Error('CDP call mapping changed: manually review gas override forwarding.');
          patched++;
          return {
            contents: code.replace(
              needle,
              `${needle},\n          ...(e.overrideGasLimit ? { overrideGasLimit: String(e.overrideGasLimit) } : {})`,
            ),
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
