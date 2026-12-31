import { chmod, cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { Accounts, Queue, viewKey, visitorOf } from '../../apps/api/src/accounts.ts';
import { buildApp } from '../../apps/api/src/app.ts';
import { exportBundle } from '../../apps/api/src/bundle.ts';
import { buildCentralApp } from '../../apps/api/src/centralApp.ts';
import { readActive } from '../../apps/api/src/revisions.ts';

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
  await central.createCustomer('Ann', PASSWORD);
  await central.createCustomer('bob', PASSWORD);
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
async function startKiosk(name: string, setupKey?: string) {
  const dataDir = path.join(dir, name);
  const app = await buildApp({ ...shared, dataDir, server: `http://127.0.0.1:${(central.server.address() as { port: number }).port}`, setupKey });
  kiosks.push(app);
  const playing = async () => {
    const { manifest } = (await app.inject('/api/active')).json();
    return manifest && (await app.inject(`/revisions/${manifest.revisionId}/slides/001.html`)).body.match(/slide-root">(.*?)<\/div>/)?.[1];
  };
  /** What the Player on the screen would say. */
  const report = (revisionId: string | null, problem: { revisionId: string; message: string } | null = null) =>
    app.inject({ method: 'POST', url: '/api/playback', payload: { playing: revisionId, problem } });
  return { app, dataDir, sync: app.sync!, playing, report };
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
    ['GET', '/api/devices'], ['POST', '/api/devices'], ['POST', '/api/devices/prepare'], ['GET', '/assets/sample.png'], ['GET', '/revisions/00000000-0000-4000-8000-000000000000/manifest.json'],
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

test('a password changed during a sign-in wins: no session for the old one', async () => {
  const signedIn = await as('ann');
  const { filesBase } = (await signedIn.call('GET', '/api/session')).json();
  // A second connection, as when the owner runs the command next to the service.
  const other = new DatabaseSync(path.join(dir, 'central/central.db'));
  await central.createCustomer('spare', 'the new password');
  const pending = central.accounts.signIn('ann', PASSWORD);
  // The old password has been read by now, and is still being checked.
  other.exec(`BEGIN IMMEDIATE; UPDATE users SET password = (SELECT password FROM users WHERE username = 'spare') WHERE username = 'ann';
    DELETE FROM sessions; COMMIT;`);
  expect(await pending).toBeNull();
  expect(other.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 0 });
  expect((await signedIn.call('GET', '/api/project')).statusCode).toBe(401);
  expect((await central.inject(`${filesBase}assets/sample.png`)).statusCode).toBe(404);
  expect((await login('ann', 'the new password')).statusCode).toBe(200);

  // Both halves of a reset happen, or neither.
  other.exec("CREATE TRIGGER stuck BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'stuck'); END");
  await expect(central.accounts.setPassword('ann', 'yet another one')).rejects.toThrow('stuck');
  other.exec('DROP TRIGGER stuck');
  other.close();
  expect((await login('ann', 'yet another one')).statusCode).toBe(401);
  expect((await login('ann', 'the new password')).statusCode).toBe(200);
  await central.accounts.setPassword('ann', 'yet another one');
  expect((await login('ann', 'yet another one')).statusCode).toBe(200);
});

test('accounts never see or change each other', async () => {
  const [ann, bob] = [await as('ann'), await as('bob')];
  const project = (await ann.call('GET', '/api/project')).json();
  await ann.call('PUT', '/api/project', { ...project, title: "Ann's shop" });
  expect((await bob.call('GET', '/api/project')).json().title).toBe('Sample presentation');
  const revision = await ann.publish('secret');
  const [annsFolder] = central.accounts.list().filter(({ username }) => username === 'ann').map(({ customerId }) => customerId);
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

test('only the service itself can read the database, also one from before this', async () => {
  const folder = path.join(dir, 'private');
  const modes = async () => Promise.all((await readdir(folder)).filter((name) => name.startsWith('central.db')).map(async (name) => (await stat(path.join(folder, name))).mode & 0o777));
  new Accounts(folder).close();
  await chmod(path.join(folder, 'central.db'), 0o644);
  const accounts = new Accounts(folder);
  await accounts.createAdmin('boss', PASSWORD);
  const found = await modes();
  accounts.close();
  expect(found.length).toBeGreaterThan(1);
  expect(new Set(found)).toEqual(new Set([0o600]));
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
  const { app, dataDir, sync, playing, report } = await startKiosk('kiosk');
  await sync.check();
  const { pairing } = (await app.inject('/api/active')).json();
  expect(pairing.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  expect((await stat(path.join(dataDir, 'device.json'))).mode & 0o777).toBe(0o600);
  await sync.check();
  expect(sync.unlinked?.code).toBe(pairing.code);

  expect((await ann.call('POST', '/api/devices', { code: 'AAAA-AAAA', name: 'x' })).statusCode).toBe(400);
  expect((await ann.call('POST', '/api/devices', { code: pairing.code.toLowerCase().replace('-', ' '), name: 'Window' })).statusCode).toBe(200);
  // Each code works once.
  expect((await bob.call('POST', '/api/devices', { code: pairing.code, name: 'Mine' })).statusCode).toBe(400);

  await bob.publish('from bob');
  const first = await ann.publish('one');
  await sync.check();
  expect(await playing()).toBe('one');
  expect((await app.inject('/api/active')).json().pairing).toBeNull();
  const [screen] = (await ann.call('GET', '/api/devices')).json().screens;
  // Downloaded, but nobody has seen it play yet.
  expect(screen).toMatchObject({ name: 'Window', online: true, current: true, playing: 'nothing', error: null });
  await report(first);
  await sync.check();
  expect((await ann.call('GET', '/api/devices')).json().screens[0]).toMatchObject({ current: true, playing: 'current' });
  expect((await bob.call('GET', '/api/devices')).json().screens).toEqual([]);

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
  expect((await ann.call('GET', '/api/devices')).json().screens).toHaveLength(1);
  await ann.call('DELETE', `/api/devices/${screen.id}`);
  await ann.publish('six');
  await sync.check();
  expect(await playing()).toBe('five');
  expect(sync.unlinked?.code).toBeTruthy();
});

test('a screen keeps playing when the server is down, damaged or sends nonsense, then recovers', async () => {
  await central.listen({ port: 0, host: '127.0.0.1' });
  const ann = await as('ann');
  const { sync, playing, dataDir, app } = await startKiosk('kiosk');
  await sync.check();
  await ann.call('POST', '/api/devices', { code: sync.unlinked!.code, name: 'Window' });
  await ann.publish('good');
  await sync.check();

  // The new version is damaged on the server.
  const bad = await ann.publish('bad');
  const folder = central.accounts.dataDirOf(central.accounts.customers()[0]!.id);
  const file = path.join(folder, 'revisions', bad, 'slides/001.html');
  const original = await readFile(file);
  await writeFile(file, 'tampered');
  await sync.check();
  expect(await playing()).toBe('good');
  expect((await ann.call('GET', '/api/devices')).json().screens[0]).toMatchObject({ current: false, error: expect.stringMatching(/damaged/) });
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
  expect((await ann.call('GET', '/api/devices')).json().screens[0]).toMatchObject({ current: true, error: null });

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

test('a screen that cannot play what it downloaded says so, and repairs its copy', async () => {
  await central.listen({ port: 0, host: '127.0.0.1' });
  const ann = await as('ann');
  const { setupKey } = (await ann.call('POST', '/api/devices/prepare', { name: 'Counter' })).json();
  const { sync, playing, report, dataDir } = await startKiosk('kiosk', setupKey);
  const status = async () => (await ann.call('GET', '/api/devices')).json().screens[0];
  const id = await ann.publish('good');
  await sync.check();
  await report(id);
  await sync.check();
  expect(await status()).toMatchObject({ current: true, playing: 'current', error: null });

  // A file goes missing while the manifest stays, and the server can't send a new copy yet.
  const slide = path.join(dataDir, 'revisions', id, 'slides/001.html');
  const image = path.join(dataDir, 'revisions', id, 'project.json');
  await rm(slide);
  const onServer = path.join(central.accounts.dataDirOf(central.accounts.customers()[0]!.id), 'revisions', id, 'slides/001.html');
  const original = await readFile(onServer);
  await writeFile(onServer, 'tampered');
  const problem = { revisionId: id, message: 'The revision is incomplete' };
  await report(null, problem);
  await sync.check();
  expect(await status()).toMatchObject({ current: true, playing: 'nothing', error: expect.stringMatching(/damaged/) });
  // What is left of the old copy stays until there is a complete new one.
  expect(await readFile(image, 'utf8')).toContain('Sample presentation');

  await writeFile(onServer, original);
  await report(null, problem);
  await sync.check();
  expect(await playing()).toBe('good');
  expect(await readdir(path.join(dataDir, 'revisions'))).toEqual([id]);
  await report(id);
  await sync.check();
  expect(await status()).toMatchObject({ playing: 'current', error: null });

  // The files are fine but the Player still fails: they are checked once, not over and over.
  await report(null, problem);
  await sync.check();
  const fetched = vi.spyOn(globalThis, 'fetch');
  await sync.check();
  expect(fetched).toHaveBeenCalledTimes(1);
  expect(await status()).toMatchObject({ playing: 'nothing', error: problem.message });

  // The browser stops: it goes quiet, and the last thing it said no longer counts.
  await report(id);
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now + 20_000);
  await sync.check();
  expect(await status()).toMatchObject({ online: true, current: true, playing: 'nothing', error: null });
});

test('a download is the version that was asked for, even if another is published meanwhile', async () => {
  const ann = await as('ann');
  const folder = central.accounts.dataDirOf(central.accounts.customers()[0]!.id);
  const first = await ann.publish('one');
  const manifest = (await readActive(folder))!;
  await ann.publish('two');
  const chunks: Buffer[] = [];
  for await (const chunk of exportBundle(folder, manifest).stream) chunks.push(chunk as Buffer);
  const files = unzipSync(Buffer.concat(chunks));
  expect(JSON.parse(Buffer.from(files['manifest.json']!).toString()).revisionId).toBe(first);
  expect(Buffer.from(files['slides/001.html']!).toString()).toContain('one');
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

const checkIn = (server: Central, token: string, remoteAddress: string, setupKey?: string) =>
  server.inject({ method: 'POST', url: '/api/device/check-in', remoteAddress, headers: { authorization: `Bearer ${token.padEnd(43, 'x')}` }, payload: { revisionId: null, error: null, setupKey } });

test('a prepared kiosk links itself to the account that prepared it, once', async () => {
  await central.listen({ port: 0, host: '127.0.0.1' });
  const [ann, bob] = [await as('ann'), await as('bob')];
  await ann.publish('for ann');
  const { setupKey } = (await ann.call('POST', '/api/devices/prepare', { name: 'Counter' })).json();
  expect((await ann.call('GET', '/api/devices')).json().screens).toMatchObject([{ name: 'Counter', online: false, lastSeenAt: null, setupUntil: expect.any(String) }]);

  const { sync, playing } = await startKiosk('kiosk', setupKey);
  await sync.check();
  expect(sync.unlinked).toBeNull();
  expect(await playing()).toBe('for ann');
  expect((await ann.call('GET', '/api/devices')).json().screens).toMatchObject([{ name: 'Counter', online: true, current: true, setupUntil: null }]);
  expect((await bob.call('GET', '/api/devices')).json().screens).toEqual([]);

  // A copy of the key is worth nothing, even after the screen is removed.
  expect((await checkIn(central, 'copy', '127.0.0.1', setupKey)).json()).toMatchObject({ paired: false });
  const [{ id }] = (await ann.call('GET', '/api/devices')).json().screens;
  await ann.call('DELETE', `/api/devices/${id}`);
  await sync.check();
  expect(sync.unlinked?.code).toBeTruthy();

  // Removing a prepared kiosk cancels its key, and keys run out.
  const cancelled = (await ann.call('POST', '/api/devices/prepare', { name: 'Gone' })).json().setupKey;
  await ann.call('DELETE', `/api/devices/${(await ann.call('GET', '/api/devices')).json().screens[0].id}`);
  expect((await checkIn(central, 'late', '127.0.0.1', cancelled)).json().paired).toBe(false);
  const old = (await ann.call('POST', '/api/devices/prepare', { name: 'Old' })).json().setupKey;
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 91 * 24 * 60 * 60_000);
  expect((await checkIn(central, 'older', '127.0.0.1', old)).json().paired).toBe(false);
});

test('with codes turned off, unknown devices get nothing but prepared ones still work', async () => {
  const strict = await buildCentralApp({ ...shared, dataDir: path.join(dir, 'strict'), pairingCodes: false });
  try {
    const account = await strict.createCustomer('ann', PASSWORD);
    expect((await checkIn(strict, 'a', '127.0.0.1')).json()).toEqual({ paired: false, code: null });
    const key = strict.accounts.prepareDevice(account.customerId, 'Counter');
    expect((await checkIn(strict, 'a', '127.0.0.1', key)).json()).toEqual({ paired: true, revisionId: null });
  } finally {
    await strict.close();
  }
});

test('a flood from one network is limited, without affecting others or linked screens', async () => {
  const account = (await central.accounts.signIn('ann', PASSWORD))!.user as { customerId: string };
  const key = central.accounts.prepareDevice(account.customerId, 'Counter');
  await checkIn(central, 'linked', '2001:db8:1:1::1', key);
  // A new device and a new address in the same IPv6 network each time.
  const statuses: number[] = [];
  for (let i = 1; i <= 130; i++) statuses.push((await checkIn(central, `t${i}`, `2001:db8:1:1::${i.toString(16)}`)).statusCode);
  expect(statuses.filter((status) => status === 200)).toHaveLength(50);
  expect(statuses.at(-1)).toBe(429);
  expect((await checkIn(central, 'linked', '2001:db8:1:1::1')).json().paired).toBe(true);
  expect((await checkIn(central, 'new', '2001:db8:1:2::1')).statusCode).toBe(200);
});

test('counts IPv6 networks and IPv4 addresses as one visitor each', () => {
  expect(visitorOf('203.0.113.9')).toBe('203.0.113.9');
  expect(visitorOf('::ffff:203.0.113.9')).toBe('203.0.113.9');
  for (const ip of ['2001:db8:0:1::1', '2001:0db8:0000:0001:ffff:1:2:3', '2001:DB8:0:1:a::']) expect(visitorOf(ip)).toBe('2001:db8:0:1::/64');
  expect(visitorOf('2001:db8::1')).toBe('2001:db8:0:0::/64');
  expect(visitorOf('::1')).toBe('0:0:0:0::/64');
});

test('only a few passwords are checked at once, and a flood is turned away', async () => {
  const queue = new Queue(2, 3);
  let running = 0;
  let most = 0;
  const job = async () => {
    most = Math.max(most, ++running);
    await new Promise((resolve) => setTimeout(resolve, 5));
    running -= 1;
  };
  const results = await Promise.allSettled(Array.from({ length: 10 }, () => queue.run(job)));
  expect([most, results.filter(({ status }) => status === 'fulfilled').length]).toEqual([2, 5]);
  await expect(queue.run(() => Promise.reject(new Error('x')))).rejects.toThrow('x');
  await Promise.all([queue.run(job), queue.run(job), queue.run(job)]);
  expect(most).toBe(2);
});

/** A database as the first version that had setup keys and Player reports left it, or an even older one. */
async function olderDatabase(folder: string, version: 0 | 2, rows: string): Promise<void> {
  await mkdir(folder, { recursive: true });
  const db = new DatabaseSync(path.join(folder, 'central.db'));
  db.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE accounts (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL) STRICT;
    CREATE TABLE sessions (token TEXT PRIMARY KEY, view TEXT NOT NULL UNIQUE, account TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE, expires INTEGER NOT NULL) STRICT;
    ${version === 0
      ? 'CREATE TABLE devices (id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE, name TEXT NOT NULL, token TEXT NOT NULL UNIQUE, last_seen INTEGER, revision TEXT, error TEXT) STRICT;'
      : 'CREATE TABLE devices (id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE, name TEXT NOT NULL, token TEXT UNIQUE, setup TEXT UNIQUE, setup_until INTEGER, last_seen INTEGER, revision TEXT, error TEXT, playing TEXT) STRICT;'}
    PRAGMA user_version = ${version}; ${rows}`);
  db.close();
}

test('screens added before setup keys existed keep working', async () => {
  const folder = path.join(dir, 'older');
  await olderDatabase(folder, 0, "INSERT INTO accounts VALUES ('a', 'ann', 'x'); INSERT INTO devices VALUES ('d', 'a', 'Window', 'hash', 5, NULL, NULL);");
  for (let i = 0; i < 2; i++) {
    const accounts = new Accounts(folder);
    expect(accounts.devices('a')).toMatchObject([{ id: 'd', name: 'Window', lastSeenAt: 5, setupUntil: null, playing: null }]);
    accounts.close();
  }
});

test('upgrading keeps every login, session, screen and file, makes nobody an administrator, and can be undone', async () => {
  // Real data: two customers with slides, one called admin, a session, a linked kiosk and a prepared one.
  await central.createCustomer('admin', PASSWORD);
  const people = [await as('admin'), await as('bob')];
  const revision = await people[0]!.publish('from admin');
  const { setupKey } = (await people[0]!.call('POST', '/api/devices/prepare', { name: 'Window' })).json();
  const { setupKey: unused } = (await people[1]!.call('POST', '/api/devices/prepare', { name: 'Later' })).json();
  const cookie = String((await login('admin')).headers['set-cookie']).split(';')[0]!;
  const checkIn = (app: Central, token: string, key?: string) =>
    app.inject({ method: 'POST', url: '/api/device/check-in', headers: { authorization: `Bearer ${token}` }, payload: { revisionId: null, error: null, setupKey: key } });
  const [window, later] = ['w'.repeat(43), 'l'.repeat(43)];
  expect((await checkIn(central, window, setupKey)).json()).toEqual({ paired: true, revisionId: revision });

  // The same data in the older tables. An account's ID named its folder.
  const old = path.join(dir, 'before');
  await cp(path.join(dir, 'central/accounts'), path.join(old, 'accounts'), { recursive: true });
  await olderDatabase(old, 2, `ATTACH '${path.join(dir, 'central/central.db')}' AS now;
    INSERT INTO accounts SELECT customer, username, password FROM now.users;
    INSERT INTO sessions SELECT token, view, customer, expires FROM now.sessions s JOIN now.users u ON u.id = s.user;
    INSERT INTO devices SELECT id, customer, name, token, setup, setup_until, last_seen, revision, error, playing FROM now.devices;`);
  const files = async () => (await readdir(path.join(old, 'accounts'), { recursive: true })).sort();
  const before = await files();
  // Left by an earlier upgrade that was undone.
  await writeFile(path.join(old, 'central-before-v5.db'), 'out of date');

  for (let i = 0; i < 2; i++) {
    const upgraded = await buildCentralApp({ ...shared, dataDir: old });
    expect(upgraded.accounts.list().map(({ username, admin }) => [username, admin])).toEqual([['admin', false], ['ann', false], ['bob', false]]);
    expect(await upgraded.accounts.createFirstAdmin('owner', PASSWORD)).toBeNull();
    // Still signed in from before.
    expect((await upgraded.inject({ url: '/api/active', headers: { cookie } })).json().manifest.revisionId).toBe(revision);
    expect((await checkIn(upgraded, window)).json()).toEqual({ paired: true, revisionId: revision });
    expect((await upgraded.inject({ url: `/api/device/revisions/${revision}`, headers: { authorization: `Bearer ${window}` } })).statusCode).toBe(200);
    expect((await checkIn(upgraded, later, i ? undefined : unused)).json()).toEqual({ paired: true, revisionId: null });
    expect((await upgraded.inject({ method: 'POST', url: '/api/login', payload: { username: 'bob', password: PASSWORD } })).statusCode).toBe(200);
    await upgraded.close();
  }
  expect(await files()).toEqual(before);

  // The copy made beforehand is what the previous version needs to start again.
  const copy = path.join(old, 'central-before-v5.db');
  expect((await stat(copy)).mode & 0o777).toBe(0o600);
  const saved = new DatabaseSync(copy);
  expect(saved.prepare('SELECT username FROM accounts ORDER BY username').all().map((row) => row.username)).toEqual(['admin', 'ann', 'bob']);
  expect(saved.prepare("SELECT (SELECT count(*) FROM devices) AS devices, (SELECT count(*) > 0 FROM sessions) AS sessions, (SELECT user_version FROM pragma_user_version) AS version").get()).toEqual({ devices: 2, sessions: 1, version: 2 });
  saved.close();
});

test('data from a newer version is refused, and a new database has no copy', async () => {
  expect((await readdir(path.join(dir, 'central'))).filter((name) => name.includes('before'))).toEqual([]);
  const folder = path.join(dir, 'newer');
  new Accounts(folder).close();
  const db = new DatabaseSync(path.join(folder, 'central.db'));
  db.exec('PRAGMA user_version = 99');
  db.close();
  expect(() => new Accounts(folder)).toThrow(/newer version/);
});

test('an administrator has no slides or screens, and reaches nobody else\'s', async () => {
  const revision = await (await as('ann')).publish('private');
  await central.accounts.createAdmin('Boss', PASSWORD);
  const boss = await as('boss');
  expect((await boss.call('GET', '/api/session')).json()).toEqual({ mode: 'central', username: 'boss', admin: true, mustChange: false, filesBase: null });
  expect((await (await as('ann')).call('GET', '/api/session')).json()).toMatchObject({ username: 'ann', admin: false });
  for (const [method, url] of [
    ['GET', '/api/project'], ['PUT', '/api/project'], ['POST', '/api/publish'], ['GET', '/api/export'], ['GET', '/api/revisions'], ['GET', '/api/active'], ['PUT', '/api/active'],
    ['GET', '/api/templates'], ['GET', '/api/devices'], ['POST', '/api/devices/prepare'], ['GET', '/assets/sample.png'], ['GET', `/revisions/${revision}/manifest.json`],
  ] as const) expect([url, (await boss.call(method, url, method === 'GET' ? undefined : {})).statusCode]).toEqual([url, 403]);
  // Nor with the address that works without a cookie.
  const cookie = String((await login('boss')).headers['set-cookie']).split(';')[0]!.split('=')[1]!;
  expect((await central.inject(`/view/${viewKey(cookie)}/revisions/${revision}/manifest.json`)).statusCode).toBe(404);
});

test('administrators are added and removed on purpose, never the last one, and it is written down', async () => {
  const { accounts } = central;
  await accounts.createAdmin('boss', PASSWORD);
  await expect(accounts.createAdmin('ann', PASSWORD)).rejects.toThrow('"ann" already exists.');
  expect(() => accounts.removeAdmin('boss')).toThrow(/only administrator/);
  expect(() => accounts.removeAdmin('ann')).toThrow(/no administrator called/);
  await accounts.createAdmin('second', PASSWORD);
  const boss = await as('boss');
  accounts.removeAdmin('Boss');
  expect((await boss.call('GET', '/api/session')).json().username).toBeNull();
  await accounts.setPassword('second', 'another password');
  expect(accounts.log().map(({ action, username }) => `${action} ${username}`)).toEqual([
    'changed password second', 'removed administrator boss', 'added administrator second', 'added administrator boss', 'added customer bob', 'added customer ann',
  ]);
  expect(JSON.stringify(accounts.log())).not.toContain('another password');
});

test('a customer whose files could not be prepared is not added', async () => {
  const folders = () => readdir(path.join(dir, 'central/accounts'));
  const before = await folders();
  await expect(central.accounts.createCustomer('carl', PASSWORD, async (folder) => { await mkdir(folder); throw new Error('disk full'); })).rejects.toThrow('disk full');
  await expect(central.createCustomer('ann', PASSWORD)).rejects.toThrow('already exists');
  expect([central.accounts.customers().map(({ name }) => name), await folders()]).toEqual([['ann', 'bob'], before]);
  await central.createCustomer('carl', PASSWORD);
});

test('an almost full disk refuses new files, but drafts, sign-ins and screens carry on', async () => {
  const full = await buildCentralApp({ ...shared, dataDir: path.join(dir, 'full'), reserveBytes: Number.MAX_SAFE_INTEGER });
  try {
    await full.createCustomer('ann', PASSWORD);
    const cookie = String((await full.inject({ method: 'POST', url: '/api/login', payload: { username: 'ann', password: PASSWORD } })).headers['set-cookie']).split(';')[0]!;
    const project = (await full.inject({ url: '/api/project', headers: { cookie } })).json();
    for (const [url, type] of [['/api/assets', 'image/png'], ['/api/videos', 'video/mp4'], ['/api/import', 'application/zip'], ['/api/publish', 'application/json'], ['/api/templates', 'application/json']] as const) {
      const response = await full.inject({ method: 'POST', url, headers: { cookie, 'content-type': type }, payload: '{}' });
      expect([url, response.statusCode, response.json().error]).toEqual([url, 507, expect.stringContaining('almost out of space')]);
    }
    expect((await full.inject({ method: 'PUT', url: '/api/project', headers: { cookie }, payload: project })).statusCode).toBe(200);
    expect((await full.inject({ url: '/api/devices', headers: { cookie } })).statusCode).toBe(200);
  } finally {
    await full.close();
  }
});
