import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Customer, CustomerDetails, CustomerStatus, NewLogin } from '@billboard/schema';
import { Accounts } from '../../apps/api/src/accounts.ts';
import { buildApp } from '../../apps/api/src/app.ts';
import { buildCentralApp } from '../../apps/api/src/centralApp.ts';

const shared = { sampleDir: 'fixtures/sample', fontsDir: 'packages/fonts/files' };
const PASSWORD = 'correct horse battery';
let dir: string;
let central: Awaited<ReturnType<typeof buildCentralApp>>;

beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  dir = await mkdtemp(path.join(tmpdir(), 'billboard-'));
  central = await buildCentralApp({ ...shared, dataDir: path.join(dir, 'central') });
  await central.accounts.createAdmin('boss', PASSWORD);
  await central.createCustomer('ann', PASSWORD);
  await central.createCustomer('bob', PASSWORD);
});
afterEach(async () => {
  await central.close();
  await rm(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const login = (username: string, password = PASSWORD) => central.inject({ method: 'POST', url: '/api/login', payload: { username, password } });
async function as(username: string, password = PASSWORD) {
  const response = await login(username, password);
  expect(response.statusCode).toBe(200);
  const cookie = String(response.headers['set-cookie']).split(';')[0]!;
  const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => central.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
  const publish = async (html: string): Promise<string> => {
    const project = (await call('GET', '/api/project')).json();
    return (await call('POST', '/api/publish', { project, slides: [{ id: 'slide-1', html, css: '' }] })).json().revisionId;
  };
  return { call, publish };
}
const idOf = (name: string) => central.accounts.customers().find((customer) => customer.name === name)!.id;
const setStatus = async (name: string, status: CustomerStatus) => expect((await (await as('boss')).call('PUT', `/api/admin/customers/${idOf(name)}`, { status })).statusCode).toBe(200);
const checkIn = async (token: string, setupKey?: string) =>
  (await central.inject({ method: 'POST', url: '/api/device/check-in', headers: { authorization: `Bearer ${token}` }, payload: { revisionId: null, error: null, setupKey } })).json();
const download = async (token: string, id: string) => (await central.inject({ url: `/api/device/revisions/${id}`, headers: { authorization: `Bearer ${token}` } })).statusCode;

test('only administrators can manage customers', async () => {
  const ann = await as('ann');
  for (const [method, url] of [
    ['GET', '/api/admin/customers'], ['POST', '/api/admin/customers'], ['GET', `/api/admin/customers/${idOf('bob')}`],
    ['PUT', `/api/admin/customers/${idOf('ann')}`], ['POST', `/api/admin/customers/${idOf('bob')}/password`],
  ] as const) {
    const payload = method === 'GET' ? {} : { payload: { name: 'x', username: 'xx', status: 'active' } };
    expect([url, (await central.inject({ method, url, ...payload })).statusCode]).toEqual([url, 401]);
    expect([url, (await ann.call(method, url, payload.payload)).statusCode]).toEqual([url, 403]);
  }
  expect(central.accounts.customers()).toHaveLength(2);
});

test('an administrator sees sizes and screens, but nothing from the slides or any key', async () => {
  const ann = await as('ann');
  const revision = await ann.publish('a secret offer');
  const { setupKey } = (await ann.call('POST', '/api/devices/prepare', { name: 'Window' })).json();
  await checkIn('w'.repeat(43), setupKey);
  const boss = await as('boss');
  const list: Customer[] = (await boss.call('GET', '/api/admin/customers')).json();
  expect(list).toMatchObject([{ name: 'ann', status: 'active', screens: 1, online: 1 }, { name: 'bob', screens: 0, lastSignInAt: null }]);
  expect(list[0]!.bytes).toBeGreaterThan(list[1]!.bytes);
  expect(Date.now() - Date.parse(list[0]!.lastSignInAt!)).toBeLessThan(10_000);
  const response = await boss.call('GET', `/api/admin/customers/${idOf('ann')}`);
  const details: CustomerDetails = response.json();
  expect(details).toMatchObject({ users: [{ username: 'ann', mustChange: false }], devices: [{ name: 'Window', online: true }], log: [{ actor: 'command line', action: 'added customer' }] });
  for (const hidden of ['a secret offer', revision, 'Sample presentation', setupKey, 'w'.repeat(43)]) expect(response.body + JSON.stringify(list)).not.toContain(hidden);
  expect((await boss.call('GET', '/api/admin/customers/nobody')).statusCode).toBe(404);
});

test('a new customer gets a password that only works for choosing their own', async () => {
  const boss = await as('boss');
  const added: NewLogin = (await boss.call('POST', '/api/admin/customers', { name: " Carl's Café ", username: 'Carl' })).json();
  expect(added).toEqual({ username: 'carl', password: expect.stringMatching(/^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/) });
  for (const username of ['ann', 'a b']) expect((await boss.call('POST', '/api/admin/customers', { name: 'Other', username })).statusCode).toBe(400);
  expect(central.accounts.customers().map(({ name }) => name)).toEqual(['ann', 'bob', "Carl's Café"]);
  expect(await readdir(path.join(dir, 'central/accounts'))).toHaveLength(3);

  const carl = await as('carl', added.password);
  const session = (await carl.call('GET', '/api/session')).json();
  expect(session.mustChange).toBe(true);
  expect((await carl.call('GET', '/api/project')).statusCode).toBe(403);
  expect((await central.inject(`${session.filesBase}assets/sample.png`)).statusCode).toBe(404);
  const change = (current: string, next: string) => carl.call('POST', '/api/password', { current, next });
  expect((await change('not right', 'my own password')).json().error).toMatch(/not right/);
  expect((await change(added.password, 'short')).json().error).toMatch(/10 to 200/);
  expect((await change(added.password, added.password)).json().error).toMatch(/different/);
  expect((await change(added.password, 'my own password')).statusCode).toBe(200);
  expect((await carl.call('GET', '/api/project')).json().title).toBe('Sample presentation');
  expect((await login('carl', added.password)).statusCode).toBe(401);
  expect(JSON.stringify(central.accounts.log())).not.toContain(added.password);
});

test('changing a password signs out everywhere else, and guessing the current one is slowed down', async () => {
  const [here, elsewhere] = [await as('ann'), await as('ann')];
  expect((await here.call('POST', '/api/password', { current: PASSWORD, next: 'my own password' })).statusCode).toBe(200);
  expect((await here.call('GET', '/api/project')).statusCode).toBe(200);
  expect((await elsewhere.call('GET', '/api/project')).statusCode).toBe(401);
  expect((await central.inject({ method: 'POST', url: '/api/password', payload: { current: 'x', next: 'y' } })).statusCode).toBe(401);
  for (let i = 0; i < 10; i++) expect((await here.call('POST', '/api/password', { current: 'guess', next: 'my own password' })).statusCode).toBe(400);
  expect((await here.call('POST', '/api/password', { current: 'my own password', next: 'yet another one' })).statusCode).toBe(429);
  // Administrators change theirs the same way.
  expect((await (await as('boss')).call('POST', '/api/password', { current: PASSWORD, next: 'my own password' })).statusCode).toBe(200);
});

test('a reset wins from someone changing their own password at the same moment', async () => {
  const ann = await as('ann');
  const changing = ann.call('POST', '/api/password', { current: PASSWORD, next: 'my own password' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const reset = await central.accounts.resetPassword('ann', 'boss');
  await changing;
  expect((await login('ann', 'my own password')).statusCode).toBe(401);
  expect((await login('ann', reset.password)).statusCode).toBe(200);
});

test("resetting a customer's password signs them out, and never reaches an administrator or another customer", async () => {
  const [boss, ann] = [await as('boss'), await as('ann')];
  const reset = (customer: string, username: string) => boss.call('POST', `/api/admin/customers/${idOf(customer)}/password`, { username });
  for (const username of ['boss', 'bob', 'nobody']) expect((await reset('ann', username)).statusCode).toBe(404);
  const { password } = (await reset('ann', 'ann')).json();
  expect((await ann.call('GET', '/api/project')).statusCode).toBe(401);
  expect((await login('ann')).statusCode).toBe(401);
  expect((await (await as('ann', password)).call('GET', '/api/session')).json().mustChange).toBe(true);
  expect((await (await as('bob')).call('GET', '/api/project')).statusCode).toBe(200);
  expect(central.accounts.log(idOf('ann'))[0]).toMatchObject({ actor: 'boss', action: 'reset password', username: 'ann' });
});

test.each(['suspended', 'cancelled'] as const)('a %s customer is locked out and gets no updates, until reinstated', async (status) => {
  const [ann, bob] = [await as('ann'), await as('bob')];
  const first = await ann.publish('first');
  const { setupKey } = (await ann.call('POST', '/api/devices/prepare', { name: 'Window' })).json();
  const { setupKey: later } = (await ann.call('POST', '/api/devices/prepare', { name: 'Later' })).json();
  const { filesBase } = (await ann.call('GET', '/api/session')).json();
  const [window, waiting, code] = ['w'.repeat(43), 'l'.repeat(43), 'c'.repeat(43)];
  expect(await checkIn(window, setupKey)).toEqual({ paired: true, revisionId: first });

  await setStatus('ann', status);
  expect((await ann.call('GET', '/api/project')).statusCode).toBe(401);
  expect((await ann.call('POST', '/api/publish', {})).statusCode).toBe(401);
  expect((await central.inject(`${filesBase}assets/sample.png`)).statusCode).toBe(404);
  // The reason is only for whoever knows the password.
  const refused = await login('ann');
  expect([refused.statusCode, refused.json().error]).toEqual([403, expect.stringContaining('not active')]);
  expect((await login('ann', 'a wrong guess')).statusCode).toBe(401);
  // "Paired, nothing new" is what keeps a screen playing.
  expect(await checkIn(window)).toEqual({ paired: true, revisionId: null });
  expect(await download(window, first)).toBe(403);
  expect(await checkIn(waiting, later)).toMatchObject({ paired: false });
  await checkIn(code);
  expect(() => central.accounts.addDevice(idOf('ann'), 'x', 'hash')).toThrow(/not active/);
  expect(() => central.accounts.prepareDevice(idOf('ann'), 'x')).toThrow(/not active/);
  const seen: CustomerDetails = (await (await as('boss')).call('GET', `/api/admin/customers/${idOf('ann')}`)).json();
  expect(seen).toMatchObject({ status, online: 1 });
  expect((await bob.call('GET', '/api/project')).statusCode).toBe(200);
  expect(await bob.publish('bob carries on')).toBeTruthy();

  await setStatus('ann', 'active');
  expect(await checkIn(window)).toEqual({ paired: true, revisionId: first });
  expect(await download(window, first)).toBe(200);
  expect(await checkIn(waiting, later)).toEqual({ paired: true, revisionId: first });
  // The old session stays ended.
  expect((await ann.call('GET', '/api/project')).statusCode).toBe(401);
  expect((await (await as('ann')).call('GET', '/api/project')).statusCode).toBe(200);
});

test('a real kiosk keeps playing while its customer is suspended, also after a restart, and catches up without being added again', async () => {
  await central.listen({ port: 0, host: '127.0.0.1' });
  const ann = await as('ann');
  await ann.publish('before');
  const { setupKey } = (await ann.call('POST', '/api/devices/prepare', { name: 'Window' })).json();
  const start = (key?: string) => buildApp({ ...shared, dataDir: path.join(dir, 'kiosk'), server: `http://127.0.0.1:${(central.server.address() as { port: number }).port}`, setupKey: key });
  let kiosk = await start(setupKey);
  const playing = async () => {
    const { manifest, pairing } = (await kiosk.inject('/api/active')).json();
    return [(await kiosk.inject(`/revisions/${manifest.revisionId}/slides/001.html`)).body.match(/slide-root">(.*?)<\/div>/)?.[1], pairing];
  };
  try {
    await kiosk.sync!.check();
    expect(await playing()).toEqual(['before', null]);
    // Published, but not fetched yet when the service is paused.
    await ann.publish('after');
    await setStatus('ann', 'suspended');
    await kiosk.sync!.check();
    expect(await playing()).toEqual(['before', null]);
    await kiosk.close();
    kiosk = await start();
    await kiosk.sync!.check();
    expect([await playing(), kiosk.sync!.paired]).toEqual([['before', null], true]);
    await setStatus('ann', 'active');
    await kiosk.sync!.check();
    expect(await playing()).toEqual(['after', null]);
  } finally {
    await kiosk.close();
  }
});

test('a customer suspended during a sign-in does not get through', async () => {
  const pending = central.accounts.signIn('ann', PASSWORD);
  central.accounts.changeCustomer(idOf('ann'), { status: 'suspended' }, 'boss');
  expect(await pending.catch(() => null)).toBeNull();
  const other = new DatabaseSync(path.join(dir, 'central/central.db'));
  expect(other.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 0 });
  other.close();
});

test('names can be changed, unknown states are refused, and changes are written down once', async () => {
  const boss = await as('boss');
  const id = idOf('ann');
  const change = async (changes: object) => (await boss.call('PUT', `/api/admin/customers/${id}`, changes)).statusCode;
  expect([await change({ name: "Ann's Shop" }), await change({ status: 'suspended' }), await change({ status: 'suspended' }), await change({ status: 'active' })]).toEqual([200, 200, 200, 200]);
  expect([await change({ status: 'deleted' }), await change({ name: ' ' })]).toEqual([400, 400]);
  expect(central.accounts.log(id).map(({ actor, action, username }) => [actor, action, username])).toEqual([
    ['boss', 'reinstated customer', "Ann's Shop"], ['boss', 'suspended customer', "Ann's Shop"], ['boss', "renamed customer to Ann's Shop", 'ann'], ['command line', 'added customer', 'ann'],
  ]);
  // The name is only a label: the login stays the same.
  expect((await login('ann')).statusCode).toBe(200);
});

test('a database with administrators but no customer states is upgraded, after making a copy', async () => {
  const folder = path.join(dir, 'version3');
  new Accounts(folder).close();
  const db = new DatabaseSync(path.join(folder, 'central.db'));
  db.exec(`ALTER TABLE customers DROP COLUMN status; ${['plan', 'max_screens', 'max_bytes', 'renews_on', 'notes'].map((name) => `ALTER TABLE customers DROP COLUMN ${name};`).join(' ')} ALTER TABLE users DROP COLUMN must_change; ALTER TABLE users DROP COLUMN last_sign_in; ALTER TABLE log DROP COLUMN customer;
    INSERT INTO customers VALUES ('c', 'ann'); INSERT INTO users VALUES ('u', 'ann', 'x', 0, 'c'), ('o', 'owner', 'x', 1, NULL); PRAGMA user_version = 3;`);
  db.close();
  const accounts = new Accounts(folder);
  expect(accounts.customers()).toEqual([{ id: 'c', name: 'ann', status: 'active', plan: '', maxScreens: null, maxBytes: null, renewsOn: null, notes: '' }]);
  expect(accounts.list()).toMatchObject([{ username: 'ann', admin: false, mustChange: false }, { username: 'owner', admin: true, mustChange: false }]);
  accounts.close();
  expect(await readdir(folder)).toContain('central-before-v5.db');
});
