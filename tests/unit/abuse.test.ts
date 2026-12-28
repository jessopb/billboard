import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DiskSpace, Turns } from '../../apps/api/src/allowance.ts';
import { buildCentralApp } from '../../apps/api/src/centralApp.ts';
import { freeBytes, MB } from '../../apps/api/src/files.ts';
import { checkVideo } from '../../apps/api/src/videos.ts';

const PASSWORD = 'correct horse battery';
let dir: string;
let central: Awaited<ReturnType<typeof buildCentralApp>>;
let port: number;

beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  dir = await mkdtemp(path.join(tmpdir(), 'billboard-'));
  central = await buildCentralApp({ sampleDir: 'fixtures/sample', fontsDir: 'packages/fonts/files', dataDir: path.join(dir, 'central') });
  await central.createCustomer('ann', PASSWORD);
  await central.createCustomer('bob', PASSWORD);
  await central.listen({ port: 0, host: '127.0.0.1' });
  port = (central.server.address() as { port: number }).port;
});
afterEach(async () => {
  await central.close();
  await rm(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});
const cookieOf = async (username: string) =>
  String((await central.inject({ method: 'POST', url: '/api/login', payload: { username, password: PASSWORD } })).headers['set-cookie']).split(';')[0]!;

test('a customer can only send a few things at once, others are not affected, and hanging up gives the turn back', async () => {
  const [ann, bob] = [await cookieOf('ann'), await cookieOf('bob')];
  const save = async (cookie: string) => (await fetch(`http://127.0.0.1:${port}/api/project`, { method: 'PUT', headers: { cookie, 'content-type': 'application/json' }, body: '{}' })).status;
  // Uploads that were started, but never finish.
  const stuck = Array.from({ length: 4 }, () => {
    const request = http.request({ port, method: 'POST', path: '/api/videos', headers: { cookie: ann, 'content-type': 'video/mp4', 'content-length': 1000 } });
    request.on('error', () => {});
    request.write('x');
    return request;
  });
  await expect.poll(() => save(ann)).toBe(429);
  expect(await save(bob)).toBe(400);
  // Reading is never held up.
  expect((await fetch(`http://127.0.0.1:${port}/api/project`, { headers: { cookie: ann } })).status).toBe(200);
  stuck.forEach((request) => request.destroy());
  await expect.poll(() => save(ann)).toBe(400);
  // Nothing leaks away over time.
  for (let i = 0; i < 10; i++) expect(await save(ann)).toBe(400);
});

test('turns are given back once', () => {
  const turns = new Turns(1);
  const done = turns.take('a');
  expect(() => turns.take('a')).toThrow(/at once/);
  done();
  done();
  turns.take('a');
  expect(() => turns.take('a')).toThrow(/at once/);
});

test('files that arrive together never use more of the disk than there is', async () => {
  const free = await freeBytes(dir);
  // Leaves about 100 MB, so what else happens on this computer hardly matters.
  const disk = new DiskSpace(dir, free - 100 * MB);
  let finish!: () => void;
  const slow = disk.use(60 * MB, () => new Promise<void>((resolve) => (finish = resolve)));
  await vi.waitFor(() => expect(finish).toBeDefined());
  await expect(disk.use(60 * MB, async () => {})).rejects.toThrow(/still being stored/);
  await expect(disk.use(200 * MB, async () => {})).rejects.toThrow(/almost out of space/);
  finish();
  await slow;
  expect(await disk.use(60 * MB, async () => 'stored')).toBe('stored');
});

test('a made-up video with endless parts is refused quickly', async () => {
  const part = Buffer.alloc(8);
  part.writeUInt32BE(8, 0);
  part.write('free', 4, 'latin1');
  const start = Buffer.alloc(64);
  start.writeUInt32BE(64, 0);
  start.write('ftyp', 4, 'latin1');
  const file = path.join(dir, 'video.mp4');
  await writeFile(file, Buffer.concat([start, Buffer.alloc(24 * MB, part)]));
  const began = Date.now();
  await expect(checkVideo(file)).rejects.toThrow(/damaged/);
  expect(Date.now() - began).toBeLessThan(4000);
});

test('strangers can only send a little, and customers can still save large slides', async () => {
  const large = JSON.stringify({ text: 'x'.repeat(100_000) });
  for (const url of ['/api/login', '/api/logout', '/api/password', '/api/device/check-in', '/api/nothing']) {
    const { statusCode } = await central.inject({ method: 'POST', url, headers: { 'content-type': 'application/json', authorization: `Bearer ${'x'.repeat(43)}` }, payload: large });
    expect([url, statusCode]).toEqual([url, 413]);
  }
  const cookie = await cookieOf('ann');
  const project = (await central.inject({ url: '/api/project', headers: { cookie } })).json();
  project.editorDocument.data.styles = Array.from({ length: 40_000 }, (_, i) => ({ selectors: [`#a${i}`], style: { color: 'red' } }));
  const put = (payload: object) => central.inject({ method: 'PUT', url: '/api/project', headers: { cookie }, payload });
  expect((await put(project)).statusCode).toBe(200);
  expect((await put({ ...project, more: 'x'.repeat(11 * MB) })).statusCode).toBe(413);
});

test('other websites may not show Billboard in their page, and answers with private data are not kept', async () => {
  const { headers } = await central.inject('/api/session');
  expect(headers).toMatchObject({ 'x-frame-options': 'SAMEORIGIN', 'referrer-policy': 'same-origin', 'cache-control': 'no-store' });
  const page = await central.inject('/fonts/Arimo-Regular.woff2');
  expect(page.headers['x-frame-options']).toBe('SAMEORIGIN');
});
