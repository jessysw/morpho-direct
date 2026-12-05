import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function runtimeFingerprint(root = '.') {
  const files = [];
  async function walk(directory) {
    for (const entry of await readdir(join(root, directory), { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await walk(path);
      else files.push(path);
    }
  }
  await walk('src');
  await walk('packages/cdp/src');
  files.push(
    'package-lock.json',
    'package.json',
    'packages/cdp/package.json',
    'packages/cdp/build.mjs',
    'scripts/clean-build.mjs',
    'scripts/build-schemas.mjs',
    'scripts/collect-licenses.mjs',
    'tsconfig.json',
  );
  const hash = createHash('sha256');
  for (const path of files.sort()) {
    let content = await readFile(join(root, path), 'utf8');
    if (path === 'package-lock.json') {
      const lock = JSON.parse(content);
      delete lock.version;
      delete lock.packages[''].version;
      if (lock.packages['packages/cdp']) delete lock.packages['packages/cdp'].version;
      content = JSON.stringify(lock);
    }
    if (path.endsWith('package.json')) {
      const pkg = JSON.parse(content);
      delete pkg.version;
      delete pkg.private;
      content = JSON.stringify(pkg);
    }
    hash.update(path);
    hash.update('\0');
    hash.update(content);
    hash.update('\0');
  }
  return hash.digest('hex');
}
