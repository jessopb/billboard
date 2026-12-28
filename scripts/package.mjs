// Packs dist/, Node and the install scripts into one file for the store device.
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

if (process.platform !== 'linux' || process.arch !== 'x64') throw new Error('Package on 64-bit Linux: the release contains native files for this platform.');
if (process.config.variables.node_shared) throw new Error('This Node depends on system libraries. Use the official build from nodejs.org or nvm.');

const root = path.resolve(import.meta.dirname, '..');
execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs')], { stdio: 'inherit' });

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const { npm_package_version: number = '0.0.0' } = process.env;
// Each package gets its own version, so an update never overwrites the one in use.
const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 13);
const version = `${number}-${stamp}-${git('rev-parse', '--short', 'HEAD')}${git('status', '--porcelain') ? '-modified' : ''}`;

const name = `billboard-${version}`;
const release = path.join(root, 'release');
const folder = path.join(release, name);
mkdirSync(folder, { recursive: true });
// Hidden files are never part of a release, as they could be someone's local settings.
cpSync(path.join(root, 'deploy/kiosk'), folder, { recursive: true, filter: (file) => !path.basename(file).startsWith('.') });
cpSync(path.join(root, 'dist'), path.join(folder, 'app'), { recursive: true });
copyFileSync(process.execPath, path.join(folder, 'node'));
chmodSync(path.join(folder, 'node'), 0o755);
writeFileSync(path.join(folder, 'VERSION'), `${version}\n`);
execFileSync('tar', ['-czf', `${name}.tar.gz`, name], { cwd: release });
rmSync(folder, { recursive: true });
console.log(`Packed release/${name}.tar.gz`);
