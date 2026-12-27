import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { buildApp } from '../../apps/api/src/app.ts';

type App = Awaited<ReturnType<typeof buildApp>>;
const machines: { app: App; dir: string }[] = [];
let app: App;
let dir: string;

async function start() {
  const folder = await mkdtemp(path.join(tmpdir(), 'billboard-'));
  const machine = { dir: folder, app: await buildApp({ dataDir: folder, sampleDir: 'fixtures/sample', fontsDir: 'packages/fonts/files' }) };
  machines.push(machine);
  return machine;
}
beforeEach(async () => ({ app, dir } = await start()));
afterEach(async () => {
  for (const machine of machines.splice(0)) {
    await machine.app.close();
    await rm(machine.dir, { recursive: true, force: true });
  }
});

/** The outline of an MP4, enough to say which format it holds. */
function mp4(format: string): Buffer {
  const box = (type: string, content: Buffer) => {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(8 + content.length);
    header.write(type, 4, 'latin1');
    return Buffer.concat([header, content]);
  };
  return Buffer.concat([box('ftyp', Buffer.from('isom0000')), box('mdat', Buffer.alloc(5000, 7)), box('moov', Buffer.from(`....stsd....${format}....`))]);
}
const upload = (payload: Buffer, on = app) => on.inject({ method: 'POST', url: '/api/videos', headers: { 'content-type': 'video/mp4' }, payload });
const publish = async (backgroundVideo: string) => {
  const project = (await app.inject('/api/project')).json();
  project.slides[0].backgroundVideo = backgroundVideo;
  return app.inject({ method: 'POST', url: '/api/publish', payload: { project, slides: [{ id: 'slide-1', html: 'x', css: '' }] } });
};

test('accepts videos that play in Chrome and refuses others', async () => {
  expect((await upload(mp4('avc1'))).json().src).toMatch(/^assets\/[0-9a-f]{64}\.mp4$/);
  for (const [file, message] of [
    [mp4('hvc1'), /may not play/],
    [mp4('avc1').subarray(0, 4000), /damaged or incomplete/],
    [Buffer.from('<script>'), /not a supported video/],
    [Buffer.alloc(0), /not a supported video/],
  ] as const) {
    const response = await upload(file);
    expect([response.statusCode, message.test(response.json().error)]).toEqual([400, true]);
  }
  expect(await readdir(path.join(dir, 'tmp'))).toEqual([]);
});

test('a published video uses no extra disk space, and travels in an export', async () => {
  const video = mp4('avc1');
  const { src } = (await upload(video)).json();
  const { revisionId, slides, files } = (await publish(src)).json();
  expect(slides[0].backgroundVideo).toBe(src);
  expect(files.find((file: { path: string }) => file.path === src).sha256).toBe(/[0-9a-f]{64}/.exec(src)![0]);
  expect((await stat(path.join(dir, 'revisions', revisionId, src))).ino).toBe((await stat(path.join(dir, src))).ino);

  const zip = (await app.inject('/api/export')).rawPayload;
  const other = await start();
  const imported = await other.app.inject({ method: 'POST', url: '/api/import', headers: { 'content-type': 'application/zip' }, payload: zip });
  expect(imported.json().slides[0].backgroundVideo).toBe(src);
  expect((await other.app.inject(`/${src}`)).rawPayload.equals(video)).toBe(true);
  expect(await readdir(path.join(other.dir, 'tmp'))).toEqual([]);
});

test('a background picture is published and exported, and unsafe backgrounds are refused', async () => {
  const project = (await app.inject('/api/project')).json();
  const send = (changes: object) => {
    Object.assign(project.slides[0], changes);
    return app.inject({ method: 'POST', url: '/api/publish', payload: { project, slides: [{ id: 'slide-1', html: 'x', css: '' }] } });
  };
  for (const bad of [{ backgroundColor: 'red;} body{' }, { backgroundColor: undefined, backgroundImage: 'https://example.com/a.png' }]) {
    expect((await send(bad)).statusCode).toBe(400);
  }
  const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'red' } }).png().toBuffer();
  const { src } = (await app.inject({ method: 'POST', url: '/api/assets', headers: { 'content-type': 'image/png' }, payload: png })).json();
  const { revisionId, files } = (await send({ backgroundColor: '#123456', backgroundImage: src })).json();
  expect(files.map((file: { path: string }) => file.path)).toContain(src);
  expect((await app.inject(`/revisions/${revisionId}/slides/001.html`)).body).toContain(`url("${src}") center / cover no-repeat #123456`);

  const zip = (await app.inject('/api/export')).rawPayload;
  const other = await start();
  const imported = await other.app.inject({ method: 'POST', url: '/api/import', headers: { 'content-type': 'application/zip' }, payload: zip });
  expect(imported.json().slides[0]).toMatchObject({ backgroundColor: '#123456', backgroundImage: src });
  expect((await other.app.inject(`/${src}`)).statusCode).toBe(200);
});

test('refuses to publish a missing or outside video', async () => {
  expect((await publish('assets/none.mp4')).json().error).toMatch(/video is missing/);
  expect((await publish('https://example.com/a.mp4')).statusCode).toBe(400);
  expect((await publish('assets/../project.json')).statusCode).toBe(400);
  expect((await app.inject('/api/active')).json().manifest).toBeNull();
});
