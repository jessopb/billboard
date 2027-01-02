import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';

// The script only knows the repository it is in, so a copy can't reach this computer's own data.
let root: string;
const FOLDERS = ['dev', 'dev-kiosk', 'local', 'kiosk-vm'];
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'billboard-'));
  mkdirSync(path.join(root, 'scripts'));
  cpSync('scripts/reset.mjs', path.join(root, 'scripts/reset.mjs'));
  for (const folder of FOLDERS) {
    mkdirSync(path.join(root, 'data', folder), { recursive: true });
    writeFileSync(path.join(root, 'data', folder, 'project.json'), '{}');
  }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const left = () => FOLDERS.filter((folder) => existsSync(path.join(root, 'data', folder, 'project.json')));
/** Port 1 stands for a development API that isn't running. */
function reset(args: string[], env: Record<string, string> = {}): Promise<{ status: number | null; output: string }> {
  const child = spawn(process.execPath, [path.join(root, 'scripts/reset.mjs'), ...args], {
    env: { PATH: process.env.PATH, BILLBOARD_API_PORT: '1', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (output += data));
  return new Promise((resolve) => child.once('close', (status) => resolve({ status, output })));
}

test('reset deletes only the development folder asked for', async () => {
  expect(await reset(['--yes'])).toMatchObject({ status: 0 });
  expect(left()).toEqual(['dev-kiosk', 'local', 'kiosk-vm']);
  expect((await reset(['--yes'])).output).toContain('Nothing to reset');
  expect(await reset(['dev-kiosk', '--yes'])).toMatchObject({ status: 0 });
  expect(left()).toEqual(['local', 'kiosk-vm']);
});

test('reset deletes nothing without a confirmation, for other folders, or while development runs', async () => {
  expect((await reset([])).output).toContain('Add --yes');
  for (const name of ['local', '../data/local', 'constructor']) expect(await reset([name, '--yes'])).toMatchObject({ status: 1 });

  const running = createServer();
  await new Promise<void>((resolve) => running.listen(0, '127.0.0.1', resolve));
  const { port } = running.address() as AddressInfo;
  const refused = await reset(['--yes'], { BILLBOARD_API_PORT: String(port) });
  await new Promise((resolve) => running.close(resolve));
  expect(refused).toMatchObject({ status: 1 });
  expect(refused.output).toContain(`port ${port}`);
  expect(left()).toEqual(FOLDERS);
});

test('reset leaves a data folder from the settings alone', async () => {
  for (const folder of ['data/dev', 'data/dev/shop']) expect(await reset(['--yes'], { BILLBOARD_DATA_DIR: path.join(root, folder) })).toMatchObject({ status: 1 });
  expect(left()).toEqual(FOLDERS);
  const own = path.join(root, 'data/local');
  expect((await reset(['--yes'], { BILLBOARD_DATA_DIR: own })).output).toContain('left alone');
  expect(left()).toEqual(['dev-kiosk', 'local', 'kiosk-vm']);
});
