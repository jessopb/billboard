// Packs dist/, Node and the install scripts into one file for the store device, in release/.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** What the app consists of. Anything else in dist/ stays out, such as downloads for kiosks. */
const APP = ['server.js', 'central.js', 'package.json', 'shared', 'studio', 'player', 'fonts', 'font-licenses', 'sample', 'node_modules'];
/** What installs it, by name. Any other file in deploy/kiosk could be someone's own, with their passwords in it. */
export const INSTALLER = ['README.md', 'activate.sh', 'billboard-kiosk-watchdog.service', 'billboard-kiosk-watchdog.timer', 'billboard-kiosk.service', 'billboard.env', 'billboard.service', 'diagnose.sh', 'install-kiosk.sh', 'install.sh', 'kiosk.sh', 'uninstall.sh', 'update.sh', 'watchdog.sh', 'wifi.sh'];
/** Settings, keys and data. None of these belong anywhere in the app. */
const PRIVATE = /^\.|\.(?:env|pem|key|p12|pfx|der|db|sqlite)$|^passwords\.json/i;

/** Every file in a folder, in a fixed order. */
function filesIn(folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => ({ entry, name: path.relative(folder, path.join(entry.parentPath, entry.name)) }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** The commit this comes from. Empty where there is no Git, as in Docker. */
function commitOf(root) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    return `-${git('rev-parse', '--short', 'HEAD')}${git('status', '--porcelain') ? '-modified' : ''}`;
  } catch {
    return '';
  }
}

/** Packs what is in dist/ now, and returns the archive it made. */
export function pack({ root, out, node = process.execPath, now = new Date() }) {
  mkdirSync(out, { recursive: true });
  // A new folder each time, so nothing from an interrupted build can end up in this one.
  const work = mkdtempSync(path.join(out, '.packing-'));
  try {
    const stage = path.join(work, 'stage');
    const app = path.join(stage, 'app');
    mkdirSync(app, { recursive: true });
    for (const name of INSTALLER) {
      const file = path.join(root, 'deploy/kiosk', name);
      // A link could lead to anything on this computer.
      if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error(`deploy/kiosk/${name} is missing or not a regular file, so nothing was packed.`);
      cpSync(file, path.join(stage, name));
    }
    for (const name of APP) {
      if (!existsSync(path.join(root, 'dist', name))) throw new Error(`dist/${name} is missing. Build first.`);
      cpSync(path.join(root, 'dist', name), path.join(app, name), { recursive: true });
    }
    copyFileSync(node, path.join(stage, 'node'));
    chmodSync(path.join(stage, 'node'), 0o755);

    for (const { entry, name } of filesIn(app)) {
      if (!entry.isFile() || name.split(path.sep).some((part) => PRIVATE.test(part))) throw new Error(`dist/${name} doesn't belong in a release, so nothing was packed.`);
    }
    if (/^\s*[^#\s]/m.test(readFileSync(path.join(stage, 'billboard.env'), 'utf8'))) throw new Error('deploy/kiosk/billboard.env must only have settings that are commented out, as every kiosk gets it.');

    // Kiosks skip a version they already have, so different contents must never share one.
    const digest = createHash('sha256');
    for (const { name } of filesIn(stage)) {
      const file = path.join(stage, name);
      const contents = createHash('sha256').update(readFileSync(file)).digest('hex');
      digest.update(`${contents} ${statSync(file).mode & 0o111 ? 'x' : '-'} ${name}\0`);
    }
    const { version: number } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    const stamp = now.toISOString().replace(/[-:]/g, '').slice(0, 13);
    const version = `${number}-${stamp}${commitOf(root)}-${digest.digest('hex').slice(0, 12)}`;

    const name = `billboard-${version}`;
    writeFileSync(path.join(stage, 'VERSION'), `${version}\n`);
    renameSync(stage, path.join(work, name));
    execFileSync('tar', ['-czf', `${name}.tar.gz`, name], { cwd: work });
    const archive = path.join(out, `${name}.tar.gz`);
    renameSync(path.join(work, `${name}.tar.gz`), archive);
    return archive;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export function checkComputer() {
  if (process.platform !== 'linux' || process.arch !== 'x64') throw new Error('Package on 64-bit Linux: the release contains native files for this platform.');
  if (process.config.variables.node_shared) throw new Error('This Node depends on system libraries. Use the official build from nodejs.org or nvm.');
}

if (import.meta.main) {
  checkComputer();
  const root = path.resolve(import.meta.dirname, '..');
  execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs')], { stdio: 'inherit' });
  console.log(`Packed ${path.relative(root, pack({ root, out: path.join(root, 'release') }))}`);
}
