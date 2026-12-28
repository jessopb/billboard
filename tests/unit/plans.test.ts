import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Customer, CustomerDetails, CustomerPlan, Usage } from '@billboard/schema';
import { Allowance } from '../../apps/api/src/allowance.ts';
import { buildCentralApp } from '../../apps/api/src/centralApp.ts';
import { usedBytes } from '../../apps/api/src/files.ts';

const PASSWORD = 'correct horse battery';
const MB = 1024 * 1024;
let dir: string;
let central: Awaited<ReturnType<typeof buildCentralApp>>;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'billboard-'));
  central = await buildCentralApp({ sampleDir: 'fixtures/sample', fontsDir: 'packages/fonts/files', dataDir: path.join(dir, 'central') });
  await central.accounts.createAdmin('boss', PASSWORD);
  await central.createCustomer('ann', PASSWORD);
  await central.createCustomer('bob', PASSWORD);
});
afterEach(async () => {
  await central.close();
  await rm(dir, { recursive: true, force: true });
});

async function as(username: string) {
  const cookie = String((await central.inject({ method: 'POST', url: '/api/login', payload: { username, password: PASSWORD } })).headers['set-cookie']).split(';')[0]!;
  const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object, type?: string) =>
    central.inject({ method, url, headers: { cookie, ...(type ? { 'content-type': type } : {}) }, ...(payload ? { payload } : {}) });
  const project = async () => (await call('GET', '/api/project')).json();
  return {
    call,
    project,
    upload: (image: Buffer) => call('POST', '/api/assets', image, 'image/png'),
    publish: async (html = 'x') => call('POST', '/api/publish', { project: await project(), slides: [{ id: 'slide-1', html, css: '' }] }),
    usage: async (): Promise<Usage> => (await call('GET', '/api/usage')).json(),
  };
}
const idOf = (name: string) => central.accounts.customers().find((customer) => customer.name === name)!.id;
const folderOf = (name: string) => central.accounts.dataDirOf(idOf(name));
const setPlan = async (name: string, plan: Partial<CustomerPlan>) => expect((await (await as('boss')).call('PUT', `/api/admin/customers/${idOf(name)}`, plan)).statusCode).toBe(200);
/** Noise, so it doesn't shrink: a bit over 750 KB. */
const picture = (seed: number) => sharp(Buffer.from(Uint8Array.from({ length: 500 * 500 * 3 }, (_, i) => (Math.imul(i + seed * 7919, 2654435761) >>> 13) & 255)), { raw: { width: 500, height: 500, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();

test('plans are saved, shown and written down; notes stay with administrators', async () => {
  const boss = await as('boss');
  const url = `/api/admin/customers/${idOf('ann')}`;
  expect((await boss.call('GET', '/api/admin/customers')).json()[0]).toMatchObject({ plan: '', maxScreens: null, maxBytes: null, renewsOn: null });
  const plan = { plan: 'Small', maxScreens: 2, maxBytes: 500 * MB, renewsOn: '2027-01-31' };
  await setPlan('ann', plan);
  expect((await boss.call('PUT', url, { notes: 'pays late' })).statusCode).toBe(200);
  // Changing one thing leaves the rest alone.
  await setPlan('ann', { maxScreens: 3 });
  const list: Customer[] = (await boss.call('GET', '/api/admin/customers')).json();
  expect(list[0]).toMatchObject({ ...plan, maxScreens: 3 });
  const details: CustomerDetails = (await boss.call('GET', url)).json();
  expect(details.notes).toBe('pays late');
  expect(details.log.slice(0, 3).map(({ action }) => action)).toEqual([
    'changed plan to Small, screens: 3, storage: 500 MB, renews: 2027-01-31', 'changed notes', 'changed plan to Small, screens: 2, storage: 500 MB, renews: 2027-01-31',
  ]);
  for (const wrong of [{ maxScreens: -1 }, { maxScreens: 1.5 }, { maxScreens: 201 }, { maxBytes: -1 }, { renewsOn: 'soon' }, { renewsOn: '2027-02-30' }]) expect((await boss.call('PUT', url, wrong)).statusCode).toBe(400);
  const ann = await as('ann');
  const usage = await ann.call('GET', '/api/usage');
  expect(usage.json()).toEqual({ plan: 'Small', maxScreens: 3, maxBytes: 500 * MB, screens: 0, bytes: expect.any(Number) });
  expect((await ann.call('PUT', url, { maxScreens: 100 })).statusCode).toBe(403);
});

test('screens stop at the limit, counting prepared ones, and existing ones carry on when it is lowered', async () => {
  const ann = await as('ann');
  await ann.publish();
  await setPlan('ann', { maxScreens: 2 });
  const prepare = (name: string) => ann.call('POST', '/api/devices/prepare', { name });
  const { setupKey } = (await prepare('One')).json();
  expect((await prepare('Two')).statusCode).toBe(200);
  const refused = await prepare('Three');
  expect([refused.statusCode, refused.json().error]).toEqual([400, expect.stringContaining('room for 2 screens')]);
  expect(() => central.accounts.addDevice(idOf('ann'), 'By code', 'hash')).toThrow(/room for 2 screens/);
  expect((await (await as('bob')).call('POST', '/api/devices/prepare', { name: 'x' })).statusCode).toBe(200);

  await setPlan('ann', { maxScreens: 0 });
  const checkIn = await central.inject({ method: 'POST', url: '/api/device/check-in', headers: { authorization: `Bearer ${'w'.repeat(43)}` }, payload: { revisionId: null, error: null, setupKey } });
  expect(checkIn.json()).toMatchObject({ paired: true, revisionId: expect.any(String) });
  expect((await prepare('Three')).statusCode).toBe(400);

  // A key that ran out no longer takes a place.
  await setPlan('ann', { maxScreens: 2 });
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 91 * 24 * 60 * 60_000 });
  try {
    expect(central.accounts.screenCount(idOf('ann'))).toBe(1);
    central.accounts.addDevice(idOf('ann'), 'By code', 'hash');
    expect(() => central.accounts.addDevice(idOf('ann'), 'Another', 'hash2')).toThrow(/room for 2/);
  } finally {
    vi.useRealTimers();
  }
});

test('storage stops at the limit for every way of adding files, while drafts and playing carry on', async () => {
  const [ann, bob] = [await as('ann'), await as('bob')];
  const image = await picture(1);
  const published = await ann.publish();
  expect(published.statusCode).toBe(200);
  const bundle = (await ann.call('GET', '/api/export')).rawPayload;
  expect((await ann.call('POST', '/api/import', bundle, 'application/zip')).statusCode).toBe(200);
  await setPlan('ann', { maxBytes: (await ann.usage()).bytes + 1000 });
  const refusals = {
    image: await ann.upload(image),
    video: await ann.call('POST', '/api/videos', Buffer.alloc(5000), 'video/mp4'),
    template: await ann.call('POST', '/api/templates', { name: 'x'.repeat(2000) }),
    publish: await ann.publish(),
  };
  for (const [what, response] of Object.entries(refusals)) expect([what, response.statusCode, response.json().error]).toEqual([what, 507, expect.stringMatching(/not enough storage left.*File > Storage/)]);
  // Its pictures are here already, so opening it again adds next to nothing.
  expect((await ann.call('POST', '/api/import', bundle, 'application/zip')).statusCode).toBe(200);
  // Nothing half-finished stays behind.
  expect((await readdir(path.join(folderOf('ann'), 'revisions'))).length).toBe(1);
  expect(await readdir(path.join(folderOf('ann'), 'tmp'))).toEqual([]);

  await setPlan('ann', { maxBytes: 0 });
  const project = await ann.project();
  expect((await ann.call('PUT', '/api/project', { ...project, title: 'Still saved' })).statusCode).toBe(200);
  expect((await ann.call('PUT', '/api/active', { revisionId: published.json().revisionId })).statusCode).toBe(200);
  expect((await ann.upload(image)).statusCode).toBe(507);
  expect((await bob.upload(image)).statusCode).toBe(200);
  await setPlan('ann', { maxBytes: null });
  expect((await ann.upload(image)).statusCode).toBe(200);
});

test('an import that brings more than fits is refused before anything is stored', async () => {
  const [ann, bob] = [await as('ann'), await as('bob')];
  const { src } = (await bob.upload(await picture(2))).json();
  const project = await bob.project();
  project.slides[0].backgroundImage = src;
  expect((await bob.call('POST', '/api/publish', { project, slides: [{ id: 'slide-1', html: 'x', css: '' }] })).statusCode).toBe(200);
  const bundle = (await bob.call('GET', '/api/export')).rawPayload;
  await setPlan('ann', { maxBytes: (await ann.usage()).bytes + 500_000 });
  const before = await readdir(path.join(folderOf('ann'), 'assets'));
  expect((await ann.call('POST', '/api/import', bundle, 'application/zip')).statusCode).toBe(507);
  expect(await readdir(path.join(folderOf('ann'), 'assets'))).toEqual(before);
  await setPlan('ann', { maxBytes: 5 * MB });
  expect((await ann.call('POST', '/api/import', bundle, 'application/zip')).statusCode).toBe(200);
});

test('many uploads at once never go over the limit together', async () => {
  const ann = await as('ann');
  const images = await Promise.all([3, 4, 5, 6, 7, 8].map(picture));
  const { bytes } = await ann.usage();
  // Room for two and a half.
  const maxBytes = bytes + Math.floor(images[0]!.length * 2.5);
  await setPlan('ann', { maxBytes });
  const codes = (await Promise.all(images.map((image) => ann.upload(image)))).map(({ statusCode }) => statusCode);
  expect(codes.filter((code) => code === 200).length).toBeGreaterThanOrEqual(1);
  expect(codes.filter((code) => code === 200).length).toBeLessThanOrEqual(2);
  expect(codes.every((code) => [200, 409, 429, 507].includes(code))).toBe(true);
  expect((await ann.usage()).bytes).toBeLessThanOrEqual(maxBytes);
  // Whatever was held is given back.
  for (const image of images) await ann.upload(image);
  expect((await ann.usage()).bytes).toBe(bytes + images[0]!.length + images[1]!.length);
});

test('space is held while something is stored, and given back when that fails', async () => {
  const allowance = new Allowance();
  const folder = path.join(dir, 'files');
  await mkdir(folder);
  const use = (need: number | null, job: (room: number) => Promise<unknown>) => allowance.use('a', folder, 100, need, job);
  let finish!: () => void;
  const slow = use(60, () => new Promise<void>((resolve) => (finish = resolve)));
  await vi.waitFor(() => expect(finish).toBeDefined());
  await expect(use(60, async () => {})).rejects.toThrow(/still being stored/);
  await expect(use(null, async () => {})).rejects.toThrow(/still being stored/);
  await expect(use(101, async () => {})).rejects.toThrow(/not enough storage/);
  expect(await use(40, async (room) => room)).toBe(40);
  finish();
  await slow;
  await expect(use(100, async () => { throw new Error('broken'); })).rejects.toThrow('broken');
  expect(await use(null, async (room) => room)).toBe(100);
});

test('files shared between versions count once, and unfinished ones not at all', async () => {
  const folder = path.join(dir, 'files');
  for (const name of ['assets', 'tmp', 'revisions/a', 'revisions/.tmp-b/assets']) await mkdir(path.join(folder, name), { recursive: true });
  await writeFile(path.join(folder, 'assets/v.mp4'), 'x'.repeat(100));
  const { link } = await import('node:fs/promises');
  await link(path.join(folder, 'assets/v.mp4'), path.join(folder, 'revisions/a/v.mp4'));
  await writeFile(path.join(folder, 'tmp/upload'), 'x'.repeat(1000));
  await writeFile(path.join(folder, 'revisions/.tmp-b/assets/x'), 'x'.repeat(1000));
  expect(await usedBytes(folder)).toBe(100);
});

test('cleaning up deletes only uploads that nothing uses, and makes room again', async () => {
  const ann = await as('ann');
  const upload = async (seed: number): Promise<string> => (await ann.upload(await picture(seed))).json().src;
  const [draft, template, published, unused, recent] = [await upload(11), await upload(12), await upload(13), await upload(14), await upload(15)];
  const project = await ann.project();
  const withPicture = (src: string) => ({ ...project, slides: [{ ...project.slides[0], backgroundImage: src }] });
  expect((await ann.call('POST', '/api/publish', { project: withPicture(published), slides: [{ id: 'slide-1', html: 'x', css: '' }] })).statusCode).toBe(200);
  expect((await ann.call('PUT', '/api/project', withPicture(draft))).statusCode).toBe(200);
  expect((await ann.call('POST', '/api/templates', { name: 'Mine', project: withPicture(template), content: { id: 'slide-1', html: 'x', css: '' } })).statusCode).toBe(200);
  const folder = folderOf('ann');
  await mkdir(path.join(folder, 'backups'));
  await writeFile(path.join(folder, 'backups/project-1.json'), JSON.stringify(withPicture(unused)));
  await writeFile(path.join(folder, 'backups/project-2.json'), JSON.stringify(project));
  const old = new Date(Date.now() - 2 * 60 * 60_000);
  for (const src of [draft, template, published, unused]) await utimes(path.join(folder, src), old, old);

  const before = await ann.usage();
  const after: Usage = (await ann.call('POST', '/api/cleanup')).json();
  expect(before.bytes - after.bytes).toBeGreaterThan(2 * 750_000);
  expect((await readdir(path.join(folder, 'assets'))).map((name) => `assets/${name}`).sort()).toEqual(['assets/placeholder.png', 'assets/sample.png', draft, recent, template].sort());
  expect(await readdir(path.join(folder, 'backups'))).toEqual(['project-2.json']);
  // The version on the screens has its own copy.
  const { manifest } = (await ann.call('GET', '/api/active')).json();
  expect((await ann.call('GET', `/revisions/${manifest.revisionId}/${published}`)).statusCode).toBe(200);

  // Without knowing what the draft uses, nothing is deleted.
  await utimes(path.join(folder, recent), old, old);
  const saved = await readFile(path.join(folder, 'project.json'));
  await writeFile(path.join(folder, 'project.json'), '{ damaged');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  expect((await ann.call('POST', '/api/cleanup')).statusCode).toBe(500);
  vi.restoreAllMocks();
  expect(await readdir(path.join(folder, 'assets'))).toHaveLength(5);
  await writeFile(path.join(folder, 'project.json'), saved);
  await ann.call('POST', '/api/cleanup');
  expect(await readdir(path.join(folder, 'assets'))).toHaveLength(4);
});
