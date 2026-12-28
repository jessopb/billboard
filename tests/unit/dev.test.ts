import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { buildCentralApp } from '../../apps/api/src/centralApp.ts';
import { devSettings } from '../../apps/api/src/devSettings.ts';

let dir: string;
let central: Awaited<ReturnType<typeof buildCentralApp>>;
let running: ChildProcess[] = [];
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'billboard-'));
  central = await buildCentralApp({ dataDir: path.join(dir, 'central'), sampleDir: 'fixtures/sample', fontsDir: 'packages/fonts/files' });
  await central.listen({ port: 0, host: '127.0.0.1' });
});
const stop = async (child: ChildProcess) => {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const gone = new Promise((resolve) => child.once('exit', resolve));
  child.kill();
  await gone;
};
afterEach(async () => {
  await Promise.all(running.splice(0).map(stop));
  await central.close();
  await rm(dir, { recursive: true, force: true });
});

const serverUrl = () => `http://127.0.0.1:${(central.server.address() as AddressInfo).port}`;
async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}
/** Starts the real development API, as `npm run dev` does, without this computer's own settings. */
async function startDev(folder: string, settings: Record<string, string> = {}) {
  const port = await freePort();
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('BILLBOARD_')));
  const child = spawn(process.execPath, ['apps/api/src/main.ts'], {
    env: { ...inherited, BILLBOARD_API_PORT: String(port), BILLBOARD_DATA_DIR: path.join(dir, folder), ...settings },
  });
  running.push(child);
  const machine = { child, output: '', get: async (route: string) => (await fetch(`http://127.0.0.1:${port}${route}`)).json() as Promise<any> };
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (machine.output += data));
  await expect.poll(() => machine.output, { timeout: 10_000 }).toContain('Local API');
  return machine;
}

test('development keeps kiosk data apart from the usual project, unless told where to put it', () => {
  const settings = (env: Record<string, string>) => devSettings(env, '/repo');
  expect(settings({})).toEqual({ port: 3002, server: undefined, setupKey: undefined, dataDir: '/repo/data/dev' });
  expect(settings({ BILLBOARD_SERVER: '', BILLBOARD_SETUP_KEY: '', BILLBOARD_DATA_DIR: '' })).toEqual(settings({}));
  expect(settings({ BILLBOARD_SERVER: 'https://a.example', BILLBOARD_SETUP_KEY: 'k' })).toMatchObject({ server: 'https://a.example', setupKey: 'k', dataDir: '/repo/data/dev-kiosk' });
  for (const server of ['', 'https://a.example']) expect(settings({ BILLBOARD_SERVER: server, BILLBOARD_DATA_DIR: '/x' }).dataDir).toBe('/x');
});

test('development works on its own, or shows a code for a server', async () => {
  const [alone, kiosk] = await Promise.all([startDev('alone'), startDev('kiosk', { BILLBOARD_SERVER: serverUrl() })]);
  expect(await alone.get('/api/active')).toEqual({ manifest: null, pairing: null });
  expect(alone.output).not.toContain('Following');
  await expect.poll(async () => (await kiosk.get('/api/active')).pairing?.code, { timeout: 5000 }).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
});

test('development links itself with a setup key, keeps it out of the log, and stays linked without it', async () => {
  const account = await central.createCustomer('ann', 'correct horse battery');
  const setupKey = central.accounts.prepareDevice(account.customerId, 'Desk');
  const host = new URL(serverUrl()).host;
  const first = await startDev('kiosk', { BILLBOARD_SERVER: serverUrl(), BILLBOARD_SETUP_KEY: setupKey });
  await expect.poll(() => first.get('/api/session'), { timeout: 5000 }).toEqual({ mode: 'local', managedBy: host });
  expect(first.output).toContain(`Following ${host}`);
  expect(first.output).not.toContain(setupKey);
  expect(await readFile(path.join(dir, 'kiosk/device.json'), 'utf8')).not.toContain(setupKey);
  await stop(first.child);
  const again = await startDev('kiosk', { BILLBOARD_SERVER: serverUrl() });
  // If it was stopped before it could save that it is linked, it hears so again at its first check-in.
  await expect.poll(() => again.get('/api/session'), { timeout: 5000 }).toEqual({ mode: 'local', managedBy: host });
});
