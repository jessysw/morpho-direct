import { transform } from 'esbuild';
import { readFile, mkdir, writeFile, copyFile, rm } from 'node:fs/promises';
const root = new URL('./', import.meta.url);
const output = new URL('dist/', root);
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
// Transpile only our page; SDK imports remain imports.
const page = await transform(await readFile(new URL('src/page.ts', root), 'utf8'), {
  loader: 'ts',
  format: 'esm',
  target: 'es2022',
  sourcemap: false,
});
await writeFile(new URL('page.js', output), page.code);
for (const [from, to] of [
  ['index.mjs', 'index.js'],
  ['assemble.mjs', 'assemble.js'],
  ['page.html', 'page.html'],
  ['style.css', 'style.css'],
])
  await copyFile(new URL(`src/${from}`, root), new URL(to, output));
