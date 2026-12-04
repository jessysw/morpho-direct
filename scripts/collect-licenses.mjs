import { readdir, readFile, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
const browser = JSON.parse(await readFile('dist/approval/build-info.json', 'utf8'));
const bundled = new Set(
  Object.keys(lock.packages).filter(
    (path) => path && browser.inputs.some((input) => input.startsWith(`${path}/`)),
  ),
);
await rm('dist/third-party-licenses', { recursive: true, force: true });
await mkdir('dist/third-party-licenses', { recursive: true });
const index = [];
for (const [path, metadata] of Object.entries(lock.packages)) {
  if (!path || (metadata.dev && !bundled.has(path))) continue;
  let files;
  try {
    files = await readdir(path);
  } catch {
    continue;
  }
  const pkg = JSON.parse(await readFile(join(path, 'package.json'), 'utf8'));
  const entry = {
    name: pkg.name,
    version: pkg.version,
    license: pkg.license ?? 'See package',
    browser_bundle: bundled.has(path),
    node_runtime: !metadata.dev,
    texts: [],
  };
  for (const file of files.filter((f) => /^(licen[sc]e|copying|notice)(\.|$)/i.test(f))) {
    try {
      const text = await readFile(join(path, file), 'utf8');
      const target = `${pkg.name.replaceAll('/', '__')}@${pkg.version}-${file}.txt`;
      await writeFile(join('dist/third-party-licenses', target), text);
      entry.texts.push(target);
    } catch {
      /* Some packages store a directory rather than a license file. */
    }
  }
  index.push(entry);
}
await writeFile('dist/third-party-licenses/index.json', JSON.stringify(index, null, 2));
