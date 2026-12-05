import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

// Bootstrap a new npm package without putting a registry credential in CI.
// npm's own pinned generator creates the same bundle used by npm publish.
// The maintainer later publishes these exact bytes with --provenance-file.
assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Requires GitHub Actions OIDC');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.GITHUB_REPOSITORY, 'jessysw/morpho-direct');
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(execFileSync('npm', ['--version'], { encoding: 'utf8' }).trim(), '11.19.1');
assert.equal(execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim(), '');
assert.equal(
  execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  process.env.GITHUB_SHA,
);
const globalRoot = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
const npmRequire = createRequire(join(globalRoot, 'npm/package.json'));
const { generateProvenance, verifyProvenance } = npmRequire(
  './node_modules/libnpmpublish/lib/provenance.js',
);
const npa = npmRequire('./node_modules/npm-package-arg');
const directory = resolve('artifacts/release');
await mkdir(directory, { recursive: true });
const manifest = { commit: process.env.GITHUB_SHA, packages: [] };
for (const flags of [['--workspace=morpho-direct-cdp'], ['--workspaces=false']]) {
  const [packed] = JSON.parse(
    execFileSync(
      'npm',
      ['pack', ...flags, '--ignore-scripts', '--json', '--pack-destination', directory],
      { encoding: 'utf8' },
    ),
  );
  const sha512 = createHash('sha512')
    .update(await readFile(join(directory, packed.filename)))
    .digest('hex');
  const subject = {
    name: npa.toPurl(npa.resolve(packed.name, packed.version)),
    digest: { sha512 },
  };
  const provenance = `${packed.filename}.sigstore`;
  const bundle = await generateProvenance([subject], {});
  await writeFile(join(directory, provenance), `${JSON.stringify(bundle)}\n`);
  await verifyProvenance(subject, join(directory, provenance));
  manifest.packages.push({
    name: packed.name,
    version: packed.version,
    filename: packed.filename,
    provenance,
    sha512,
    integrity: packed.integrity,
  });
}
await writeFile(join(directory, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(JSON.stringify(manifest, null, 2));
