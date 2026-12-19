import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mapFile = path.join(root, '.artifacts/package-map.json');
let map;
try { map = JSON.parse(await readFile(mapFile, 'utf8')); }
catch { throw new Error('Packed artifacts are missing. Run `npm run pack` before `npm run smoke`.'); }
const core = path.resolve(root, map.packages['@ezenki/deploy-commander-cloudflare-api-connection-core']?.file ?? '');
if (!map.packages['@ezenki/deploy-commander-cloudflare-api-connection-core']) throw new Error('Core package is missing from .artifacts/package-map.json');
const frameworks = [
  { name: 'react', package: '@ezenki/deploy-commander-cloudflare-api-connection-react', peers: ['react@19.2.0', 'react-dom@19.2.0', '@types/react@^19', '@types/react-dom@^19', 'vite@^6.4.0', 'typescript@^5.9.3'] },
  { name: 'vue', package: '@ezenki/deploy-commander-cloudflare-api-connection-vue', peers: ['vue@^3.5.0', 'vite@^6.4.0', '@vitejs/plugin-vue@^5.2.0', 'vue-tsc@^3.3.0', 'typescript@^5.9.3'] },
  { name: 'svelte', package: '@ezenki/deploy-commander-cloudflare-api-connection-svelte', peers: ['svelte@^5.20.0', 'vite@^6.4.0', '@sveltejs/vite-plugin-svelte@^5.0.0', 'svelte-check@^4.0.0', 'typescript@^5.9.3'] },
  { name: 'angular', package: '@ezenki/deploy-commander-cloudflare-api-connection-angular', peers: ['@angular/core@^21.0.0', '@angular/common@^21.0.0', '@angular/compiler@^21.0.0', '@angular/compiler-cli@^21.0.0', '@angular/platform-browser@^21.0.0', 'typescript@~5.9.3', 'tslib@^2.8.0'] },
];
const temp = await mkdtemp(path.join(os.tmpdir(), 'dc-cloudflare-connection-smoke-'));
let failed = false;
try {
  for (const framework of frameworks) {
    const consumer = path.join(temp, framework.name);
    await cp(path.join(root, 'examples', framework.name), consumer, { recursive: true });
    const adapter = map.packages[framework.package];
    if (!adapter) throw new Error(`Missing packed adapter ${framework.package}`);
    const install = spawnSync('npm', ['install', '--no-audit', '--no-fund', core, path.resolve(root, adapter.file), ...framework.peers], { cwd: consumer, encoding: 'utf8' });
    if (install.status !== 0) throw new Error(`${framework.name} isolated install failed:\n${install.stdout}\n${install.stderr}`);
    const build = spawnSync('npm', ['run', 'build'], { cwd: consumer, encoding: 'utf8' });
    if (build.status !== 0) throw new Error(`${framework.name} packed consumer build failed:\n${build.stdout}\n${build.stderr}`);
    console.log(`${framework.name}: isolated install and consumer build passed`);
  }
} catch (error) {
  failed = true;
  console.error(`Smoke consumers retained at ${temp}`);
  throw error;
} finally {
  if (!failed) await rm(temp, { recursive: true, force: true });
}
