import { readdir, readFile, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
// Follow only the core package's installed runtime dependency closure.
// Workspace adapter dependencies are deliberately outside this distribution.
const rootPackage = JSON.parse(await readFile('package.json', 'utf8'));
const included = new Set();
function resolveDependency(name, parent = '') {
  let base = parent;
  for (;;) {
    const path = `${base ? `${base}/` : ''}node_modules/${name}`;
    if (lock.packages[path]) return path;
    const at = base.lastIndexOf('/node_modules/');
    if (at < 0) {
      if (!base) return null;
      base = '';
    } else base = base.slice(0, at);
  }
}
function include(name, parent) {
  const path = resolveDependency(name, parent);
  if (!path || included.has(path)) return;
  included.add(path);
  const pkg = lock.packages[path];
  for (const dependency of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies }))
    include(dependency, path);
}
for (const name of Object.keys(rootPackage.dependencies)) include(name, '');
await rm('dist/third-party-licenses', { recursive: true, force: true });
await mkdir('dist/third-party-licenses', { recursive: true });
const index = [];
for (const path of Object.keys(lock.packages)) {
  if (!included.has(path)) continue;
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
    browser_bundle: false,
    node_runtime: true,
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
