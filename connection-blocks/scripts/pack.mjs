import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const artifacts = path.join(root, '.artifacts');
const entries = [
  ['@ezenki/deploy-commander-cloudflare-api-connection-core', 'packages/core'],
  ['@ezenki/deploy-commander-cloudflare-api-connection-react', 'packages/react'],
  ['@ezenki/deploy-commander-cloudflare-api-connection-vue', 'packages/vue'],
  ['@ezenki/deploy-commander-cloudflare-api-connection-svelte', 'packages/svelte'],
  ['@ezenki/deploy-commander-cloudflare-api-connection-angular', 'packages/angular/dist'],
];
await rm(artifacts, { recursive: true, force: true });
await mkdir(artifacts, { recursive: true });
const packages = {};
for (const [name, folder] of entries) {
  const packed = spawnSync('npm', ['pack', path.join(root, folder), '--pack-destination', artifacts, '--json'], { encoding: 'utf8', cwd: root });
  if (packed.status !== 0) throw new Error(`npm pack failed for ${name}:\n${packed.stderr || packed.stdout}`);
  const result = JSON.parse(packed.stdout)[0];
  packages[name] = { file: `.artifacts/${result.filename}`, files: result.files.map((file) => file.path) };
}
for (const [name, artifact] of Object.entries(packages)) {
  const expected = name.endsWith('-svelte') ? ['dist/CloudflareApiConnectionBlock.svelte', 'dist/index.d.ts'] :
    name.endsWith('-angular') ? ['fesm2022/ezenki-deploy-commander-cloudflare-api-connection-angular.mjs', 'types/ezenki-deploy-commander-cloudflare-api-connection-angular.d.ts'] :
    ['dist/index.js', 'dist/index.d.ts'];
  for (const item of expected) if (!artifact.files.includes(item)) throw new Error(`${name} tarball is missing ${item}`);
}
await writeFile(path.join(artifacts, 'package-map.json'), JSON.stringify({ packages }, null, 2) + '\n');
console.log(`Packed ${Object.keys(packages).length} local packages into ${artifacts}`);
