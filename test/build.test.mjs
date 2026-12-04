import { readFile } from 'node:fs/promises';
import { describe, it, expect } from 'vitest';
import { patchGasOverride, CDP_VERSION } from '../scripts/cdp-patch.mjs';
describe('signer dependency build boundary', () => {
  it('refuses unsupported SDK versions and absent or ambiguous call mappings', async () => {
    const source = await readFile(
      'node_modules/@coinbase/cdp-core/dist/esm/index.web37.js',
      'utf8',
    );
    expect(patchGasOverride(source, CDP_VERSION)).toContain(
      'overrideGasLimit: String(e.overrideGasLimit)',
    );
    expect(() => patchGasOverride(source, '0.0.0')).toThrow(/upgrading/);
    expect(() => patchGasOverride('', CDP_VERSION)).toThrow(/refusing/);
    expect(() => patchGasOverride(source + source, CDP_VERSION)).toThrow(/ambiguous/);
  });
});
