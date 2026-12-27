import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { buildApp } from '../../apps/api/src/app.ts';
import { buildCentralApp } from '../../apps/api/src/centralApp.ts';

type Central = Awaited<ReturnType<typeof buildCentralApp>>;
type Kiosk = Awaited<ReturnType<typeof buildApp>>;
const shared = { sampleDir: 'fixtures/sample', fontsDir: 'packages/fonts/files' };
const PASSWORD = 'correct horse battery';
let dir: string;
let central: Central;
const kiosks: Kiosk[] = [];

beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  dir = await mkdtemp(path.join(tmpdir(), 'billboard-'));
  central = await buildCentralApp({ ...shared, dataDir: path.join(dir, 'central') });
  await central.createAccount('Ann', PASSWORD);
  await central.createAccount('bob', PASSWORD);
});
afterEach(async () => {
  for (const kiosk of kiosks.splice(0)) await kiosk.close();
  await central.close();
  await rm(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const login = (username: string, password = PASSWORD) => central.inject({ method: 'POST', url: '/api/login', payload: { username, password } });
async function as(username: string) {
  const cookie = String((await login(username)).headers['set-cookie']).split(';')[0]!;
  const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => central.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
  return {
    call,
    async publish(html: string): Promise<string> {
      const project = (await call('GET', '/api/project')).json();
      return (await call('POST', '/api/publish', { project, slides: [{ id: 'slide-1', html, css: '' }] })).json().revisionId;
    },
  };
}
async function startKiosk(name: string) {
  const dataDir = path.join(dir, name);
  const app = await buildApp({ ...shared, dataDir, server: `http://127.0.0.1:${(central.server.address() as { port: number }).port}` });
  kiosks.push(app);
  const playing = async () => {
    const { manifest } = (await app.inject('/api/active')).json();
    return manifest && (await app.inject(`/revisions/${manifest.revisionId}/slides/001.html`)).body.match(/slide-root">(.*?)<\/div>/)?.[1];
  };
  return { app, dataDir, sync: app.sync!, playing };
}

test('signing in: names ignore capitals, wrong passwords fail, and guessing is slowed down', async () => {
  const response = await login('ANN');
  expect(response.json()).toEqual({ username: 'ann' });
  expect(response.headers['set-cookie']).toMatch(/HttpOnly; SameSite=Strict/);
  expect((await central.inject({ method: 'POST', url: '/api/login', headers: { host: 'signs.example.com' }, payload: { username: 'ann', password: PASSWORD } })).headers['set-cookie']).toMatch(/; Secure$/);
  expect((await login('nobody')).statusCode).toBe(401);
  for (let i = 0; i < 10; i++) expect((await login('ann', 'wrong')).statusCode).toBe(401);
  // Even the right password has to wait now, but only for that name.
  expect((await login('ann')).statusCode).toBe(429);
  expect((await login('bob')).statusCode).toBe(200);
  const stored = (await readFile(path.join(dir, 'central/central.db'))).toString('latin1') + (await readFile(path.join(dir, 'central/central.db-wal'))).toString('latin1');
  expect(stored).not.toContain(PASSWORD);
});

test('nothing works without signing in, or after signing out or a new password', async () => {
  const project = (await (await as('ann')).call('GET', '/api/project')).json();
  const routes = [
    ['GET', '/api/project'], ['PUT', '/api/project'], ['POST', '/api/assets'], ['POST', '/api/videos'], ['GET', '/api/templates'], ['POST', '/api/templates'],
    ['POST', '/api/publish'], ['GET', '/api/export'], ['POST', '/api/import'], ['GET', '/api/revisions'], ['PUT', '/api/active'], ['GET', '/api/active'],
    ['GET', '/api/devices'], ['POST', '/api/devices'], ['GET', '/assets/sample.png'], ['GET', '/revisions/00000000-0000-4000-8000-000000000000/manifest.json'],
    ['GET', '/api/device/revisions/00000000-0000-4000-8000-000000000000'],
  ] as const;
  for (const [method, url] of routes) expect([url, (await central.inject({ method, url, ...(method === 'GET' ? {} : { payload: project }) })).statusCode]).toEqual([url, 401]);

  const [first, second] = [await as('ann'), await as('ann')];
  await first.call('POST', '/api/logout');
  expect((await first.call('GET', '/api/project')).statusCode).toBe(401);
  expect((await second.call('GET', '/api/project')).statusCode).toBe(200);
  await central.accounts.setPassword('ann', 'another password');
  expect((await second.call('GET', '/api/project')).statusCode).toBe(401);
  await expect(central.accounts.setPassword('ann', 'short')).rejects.toThrow(/10 to 200/);
});

test('accounts never see or change each other', async () => {
  const [ann, bob] = [await as('ann'), await as('bob')];
  const project = (await ann.call('GET', '/api/project')).json();
  await ann.call('PUT', '/api/project', { ...project, title: "Ann's shop" });
  expect((await bob.call('GET', '/api/project')).json().title).toBe('Sample presentation');
  const revision = await ann.publish('secret');
  const [annsFolder] = central.accounts.list().filter(({ username }) => username === 'ann').map(({ id }) => id);
  await writeFile(path.join(central.accounts.dataDirOf(annsFolder!), 'assets/private.png'), 'x');
  expect((await ann.call('GET', '/assets/private.png')).statusCode).toBe(200);
  for (const url of [
    '/assets/private.png', `/revisions/${revision}/slides/001.html`, `/assets/..%2F..%2F${annsFolder}%2Fassets%2Fprivate.png`,
    `/revisions/..%2F..%2F${annsFolder}%2Frevisions%2F${revision}/manifest.json`,
  ]) expect([url, (await bob.call('GET', url)).statusCode]).toEqual([url, 404]);
  expect((await bob.call('GET', '/api/active')).json().manifest).toBeNull();
  expect((await bob.call('PUT', '/api/active', { revisionId: revision })).statusCode).toBe(404);
  // The address slides use reads that account's files, nothing else, and ends with the session.
  const { filesBase } = (await ann.call('GET', '/api/session')).json();
  const read = async (url: string) => (await central.inject(url)).statusCode;
  expect(await read(`${filesBase}assets/private.png`)).toBe(200);
  expect(await read(`${filesBase}api/project`)).toBe(404);
  expect(await read(`${filesBase}fonts/..%2F..%2Fpackage.json`)).not.toBe(200);
  expect((await central.inject(`${filesBase}revisions/${revision}/project.json`)).headers['access-control-allow-origin']).toBeUndefined();
  const bobs = (await bob.call('GET', '/api/session')).json().filesBase;
  expect(await read(`${bobs}assets/private.png`)).toBe(404);
  expect(await read('/view/x/assets/private.png')).toBe(404);
  const other = await as('ann');
  const ended = (await other.call('GET', '/api/session')).json().filesBase;
  await other.call('POST', '/api/logout');
  expect(await read(`${ended}assets/private.png`)).toBe(404);
  await bob.call('DELETE', `/api/revisions/${revision}`);
  expect((await ann.call('GET', '/api/revisions')).json()).toHaveLength(1);
});

test('requests from other websites are refused, and slides opened directly are locked down', async () => {
  const ann = await as('ann');
  const payload = { username: 'ann', password: PASSWORD };
  expect((await central.inject({ method: 'POST', url: '/api/login', headers: { origin: 'https://evil.example' }, payload })).statusCode).toBe(403);
  expect((await central.inject({ method: 'POST', url: '/api/login', headers: { origin: 'http://localhost', host: 'localhost' }, payload })).statusCode).toBe(200);
  const revision = await ann.publish('x');
  expect((await ann.call('GET', `/revisions/${revision}/slides/001.html`)).headers['content-security-policy']).toMatch(/^sandbox; default-src 'none'/);
});

test('a screen is added with its code, follows its account and can be removed', async () => {
  await central.listen({ port: 0, host: '127.0.0.1' });
  const [ann, bob] = [await as('ann'), await as('bob')];
  const { app, dataDir, sync, playing } = await startKiosk('kiosk');
  await sync.check();
  const { pairing } = (await app.inject('/api/active')).json();
  expect(pairing.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  expect((await stat(path.join(dataDir, 'device.json'))).mode & 0o777).toBe(0o600);
  await sync.check();
  expect(sync.code).toBe(pairing.code);

  expect((await ann.call('POST', '/api/devices', { code: 'AAAA-AAAA', name: 'x' })).statusCode).toBe(400);
  expect((await ann.call('POST', '/api/devices', { code: pairing.code.toLowerCase().replace('-', ' '), name: 'Window' })).statusCode).toBe(200);
  // Each code works once.
  expect((await bob.call('POST', '/api/devices', { code: pairing.code, name: 'Mine' })).statusCode).toBe(400);

  await bob.publish('from bob');
  const first = await ann.publish('one');
  await sync.check();
  expect(await playing()).toBe('one');
  expect((await app.inject('/api/active')).json().pairing).toBeNull();
  const [screen] = (await ann.call('GET', '/api/devices')).json();
  expect(screen).toMatchObject({ name: 'Window', online: true, current: true, error: null });
  expect((await bob.call('GET', '/api/devices')).json()).toEqual([]);

  // Publishing on the screen itself is refused, as the account decides.
  const project = (await app.inject('/api/project')).json();
  expect((await app.inject({ method: 'POST', url: '/api/publish', payload: { project, slides: [{ id: 'slide-1', html: 'x', css: '' }] } })).statusCode).toBe(409);

  await ann.publish('two');
  await sync.check();
  expect(await playing()).toBe('two');
  // Going back to an earlier version works too, and old downloads are cleaned up.
  await ann.call('PUT', '/api/active', { revisionId: first });
  await sync.check();
  expect(await playing()).toBe('one');
  for (const html of ['three', 'four', 'five']) {
    await ann.publish(html);
    await sync.check();
  }
  expect(await playing()).toBe('five');
  expect(await readdir(path.join(dataDir, 'revisions'))).toHaveLength(3);
  expect(await readdir(path.join(dataDir, 'tmp'))).toEqual([]);

  await bob.call('DELETE', `/api/devices/${screen.id}`);
  expect((await ann.call('GET', '/api/devices')).json()).toHaveLength(1);
  await ann.call('DELETE', `/api/devices/${screen.id}`);
  await ann.publish('six');
  await sync.check();
  expect(await playing()).toBe('five');
  expect(sync.code).not.toBeNull();
});

test('a screen keeps playing when the server is down, damaged or sends nonsense, then recovers', async () => {
  await central.listen({ port: 0, host: '127.0.0.1' });
  const ann = await as('ann');
  const { sync, playing, dataDir, app } = await startKiosk('kiosk');
  await sync.check();
  await ann.call('POST', '/api/devices', { code: sync.code!, name: 'Window' });
  await ann.publish('good');
  await sync.check();

  // The new version is damaged on the server.
  const bad = await ann.publish('bad');
  const folder = central.accounts.dataDirOf(central.accounts.list()[0]!.id);
  const file = path.join(folder, 'revisions', bad, 'slides/001.html');
  const original = await readFile(file);
  await writeFile(file, 'tampered');
  await sync.check();
  expect(await playing()).toBe('good');
  expect((await ann.call('GET', '/api/devices')).json()[0]).toMatchObject({ current: false, error: expect.stringMatching(/damaged/) });
  expect(await readdir(path.join(dataDir, 'revisions'))).toHaveLength(1);

  const fetched = vi.spyOn(globalThis, 'fetch');
  fetched.mockRejectedValueOnce(new Error('offline'));
  await sync.check();
  fetched.mockResolvedValueOnce(new Response('<html>Welcome to the hotel wifi</html>'));
  await sync.check();
  expect(await playing()).toBe('good');
  expect(sync.paired).toBe(true);

  await writeFile(file, original);
  await sync.check();
  expect(await playing()).toBe('bad');
  expect((await ann.call('GET', '/api/devices')).json()[0]).toMatchObject({ current: true, error: null });

  // Restarted without a server, it still knows it is managed and plays on.
  await app.close();
  const again = await startKiosk('kiosk');
  expect(again.sync.paired).toBe(true);
  expect(await again.playing()).toBe('bad');
  // Damaged on the screen itself: replaced with a fresh copy.
  await rm(path.join(dataDir, 'revisions', bad, 'manifest.json'));
  await again.sync.check();
  expect(await again.playing()).toBe('bad');
});

test('a screen only accepts a secure server address, and makes a new key for a new server', async () => {
  const open = (server: string) => buildApp({ ...shared, dataDir: path.join(dir, 'other'), server });
  await expect(open('http://signs.example.com')).rejects.toThrow(/https/);
  const key = async (server: string) => {
    await (await open(server)).close();
    return JSON.parse(await readFile(path.join(dir, 'other/device.json'), 'utf8')).token;
  };
  const first = await key('https://a.example.com');
  expect(await key('https://a.example.com/')).toBe(first);
  expect(await key('https://b.example.com')).not.toBe(first);
});
