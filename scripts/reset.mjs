// Deletes development data, so the next start begins with the sample project again. Never touches any other folder.
import { existsSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';

const root = path.resolve(import.meta.dirname, '..');
// What may be deleted, and the ports of the services that use it.
const api = Number(process.env.BILLBOARD_API_PORT || 3002);
const TARGETS = {
  dev: { folders: ['data/dev'], ports: [api] },
  'dev-kiosk': { folders: ['data/dev-kiosk'], ports: [api] },
  sync: { folders: ['data/sync-central', 'data/sync-kiosk'], ports: [3200, 3300] },
};

const fail = (message) => {
  console.error(message);
  process.exit(1);
};
const inUse = (port) => new Promise((resolve) => {
  const socket = connect({ port, host: '127.0.0.1' });
  socket.once('connect', () => {
    socket.destroy();
    resolve(true);
  });
  socket.once('error', () => resolve(false));
});

const args = process.argv.slice(2);
const yes = args.includes('--yes');
const names = args.filter((arg) => arg !== '--yes');
const name = names[0] ?? 'dev';
if (names.length > 1 || !Object.hasOwn(TARGETS, name)) fail(`Usage: npm run reset -- [${Object.keys(TARGETS).join(' | ')}] [--yes]`);

const { folders, ports } = TARGETS[name];
const own = process.env.BILLBOARD_DATA_DIR && path.resolve(root, process.env.BILLBOARD_DATA_DIR);
if (own) {
  const inside = folders.some((folder) => !path.relative(path.join(root, folder), own).startsWith('..'));
  if (inside) fail(`BILLBOARD_DATA_DIR is set to ${own}, so it is left alone. Unset it to reset that folder.`);
  console.log('BILLBOARD_DATA_DIR is set. That folder is left alone; only the default development folders can be reset.');
}
const found = folders.filter((folder) => existsSync(path.join(root, folder)));
if (!found.length) {
  console.log(`Nothing to reset: ${folders.join(' and ')} not found.`);
  process.exit();
}
for (const port of ports) if (await inUse(port)) fail(`Something is running on port ${port}. Stop it first, then reset.`);

if (!yes) {
  if (!process.stdin.isTTY) fail(`This would delete ${found.join(' and ')}. Add --yes to confirm.`);
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(`Permanently delete ${found.join(' and ')}, with all slides, images and published versions in there? [y/N] `);
  prompt.close();
  if (!/^y(es)?$/i.test(answer.trim())) fail('Nothing was deleted.');
}
for (const folder of found) rmSync(path.join(root, folder), { recursive: true });
console.log(`Deleted ${found.join(' and ')}.`);
