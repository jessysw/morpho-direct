import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';

export async function coinbaseCodeSignatures(directory) {
  const signatures = new Set();
  async function walk(path) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const name = join(path, entry.name);
      if (entry.isDirectory()) await walk(name);
      else if (/\.(?:[cm]?js|ts)$/.test(name)) {
        const source = await readFile(name, 'utf8');
        // Catch copied SDK code even in non-JS files. Byte-for-byte ownership
        // checks below additionally reject renamed/minified bundled JS.
        for (const line of source.split('\n')) {
          const code = line.replace(/\s/g, '');
          if (code.length >= 180) {
            signatures.add(code.slice(0, 180));
            signatures.add(code.slice(-180));
          }
        }
      }
    }
  }
  await walk(directory);
  return [...signatures];
}

export function assertNoCoinbaseCode(name, content, signatures) {
  assert.doesNotMatch(name, /(^|\/)(node_modules|\.cache)(\/|$)|@coinbase|\.(map|wasm|node)$/);
  const normalized = content.toString('utf8').replace(/\s/g, '');
  assert.ok(
    !signatures.some((signature) => normalized.includes(signature)),
    `Coinbase SDK code found in packed file ${name}`,
  );
}

export async function verifyPackedOwnership(directory, packed, ownOutput, signatures) {
  for (const file of packed.files) {
    const contents = await readFile(join(directory, 'package', file.path));
    assertNoCoinbaseCode(file.path, contents, signatures);
    if (/\.[cm]?js$/.test(file.path)) {
      assert.ok(file.path.startsWith('dist/'), `Unexpected executable file: ${file.path}`);
      const own = await readFile(join(ownOutput, file.path.slice('dist/'.length)));
      assert.ok(
        contents.equals(own),
        `Packed executable differs from unbundled own source: ${file.path}`,
      );
    }
  }
}
