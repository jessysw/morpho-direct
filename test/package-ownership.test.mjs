import { describe, it, expect } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertNoCoinbaseCode, verifyPackedOwnership } from '../scripts/package-ownership.mjs';
describe('tarball ownership gate', () => {
  it('rejects copied SDK code even in a renamed text file, but permits dependency declarations', () => {
    const signature = 'synthetic-sdk-code-'.repeat(12);
    expect(() => assertNoCoinbaseCode('notes.txt', Buffer.from(signature), [signature])).toThrow(
      /SDK code/,
    );
    expect(() =>
      assertNoCoinbaseCode(
        'package.json',
        Buffer.from('{"dependencies":{"@coinbase/cdp-core":"0.0.134"}}'),
        [signature],
      ),
    ).not.toThrow();
    expect(() => assertNoCoinbaseCode('dist/page.js.map', Buffer.from('{}'), [])).toThrow();
  });
  it('rejects a minified bundle that differs from unbundled own-source compilation', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ownership-'));
    try {
      await mkdir(join(dir, 'package/dist'), { recursive: true });
      await mkdir(join(dir, 'expected'));
      await writeFile(join(dir, 'package/dist/page.js'), 'const injected=1;');
      await writeFile(join(dir, 'expected/page.js'), 'import sdk from "@coinbase/cdp-core";');
      await expect(
        verifyPackedOwnership(
          dir,
          { files: [{ path: 'dist/page.js' }] },
          join(dir, 'expected'),
          [],
        ),
      ).rejects.toThrow(/unbundled own source/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
