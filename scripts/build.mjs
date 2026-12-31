// Builds everything the store device needs into dist/.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const vite = path.join(root, 'node_modules/vite/bin/vite.js');

rmSync(dist, { recursive: true, force: true });
for (const [app, out] of [['studio', 'studio'], ['player', 'player'], ['api', '.']]) {
  execFileSync(process.execPath, [vite, 'build', '--logLevel', 'warn', '--outDir', path.join(dist, out)], { cwd: path.join(root, 'apps', app), stdio: 'inherit' });
}
// The central server's public front page. Kiosks don't get it.
cpSync(path.join(root, 'site'), path.join(dist, 'site'), { recursive: true });
cpSync(path.join(root, 'packages/fonts/files'), path.join(dist, 'fonts'), { recursive: true });
cpSync(path.join(root, 'packages/fonts/licenses'), path.join(dist, 'font-licenses'), { recursive: true });
cpSync(path.join(root, 'fixtures/sample'), path.join(dist, 'sample'), { recursive: true });

// Copy sharp and what it depends on, including the native files for this platform.
const copied = new Set();
function copyPackage(name) {
  const from = path.join(root, 'node_modules', name);
  if (copied.has(name) || !existsSync(from)) return;
  copied.add(name);
  cpSync(from, path.join(dist, 'node_modules', name), { recursive: true, dereference: true });
  const { dependencies, optionalDependencies } = JSON.parse(readFileSync(path.join(from, 'package.json'), 'utf8'));
  Object.keys({ ...dependencies, ...optionalDependencies }).forEach(copyPackage);
}
copyPackage('sharp');

const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
writeFileSync(path.join(dist, 'package.json'), `${JSON.stringify({ name: 'billboard', version, private: true, type: 'module' }, null, 2)}\n`);
console.log(`Built dist/ (${[...copied].length} native packages: ${[...copied].join(', ')})`);
