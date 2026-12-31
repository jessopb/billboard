import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { buildApp } from '../../apps/api/src/app.ts';

let dataDir: string;
beforeEach(async () => { dataDir = await mkdtemp(path.join(tmpdir(), 'billboard-')); });
afterEach(() => rm(dataDir, { recursive: true, force: true }));

test('seeds the sample project and its image on first launch', async () => {
  const app = await buildApp({ dataDir, sampleDir: 'fixtures/sample', fontsDir: 'packages/fonts/files' });
  expect((await app.inject('/api/project')).json().title).toBe('Sample presentation');
  expect((await app.inject('/assets/sample.png')).headers['content-type']).toBe('image/png');
});

test('a saved project survives a restart', async () => {
  const first = await buildApp({ dataDir, sampleDir: 'fixtures/sample', fontsDir: 'packages/fonts/files' });
  const project = (await first.inject('/api/project')).json();
  await first.inject({ method: 'PUT', url: '/api/project', payload: { ...project, title: 'Changed' } });
  await first.close();
  const second = await buildApp({ dataDir, sampleDir: 'fixtures/sample', fontsDir: 'packages/fonts/files' });
  expect((await second.inject('/api/project')).json()).toEqual({ ...project, title: 'Changed' });
});

test('rejects an invalid project and keeps the old one', async () => {
  const app = await buildApp({ dataDir, sampleDir: 'fixtures/sample', fontsDir: 'packages/fonts/files' });
  expect((await app.inject({ method: 'PUT', url: '/api/project', payload: { title: 'x' } })).statusCode).toBe(400);
  expect((await app.inject('/api/project')).json().title).toBe('Sample presentation');
});

test('a draft Studio could not open again never replaces a good one', async () => {
  const app = await buildApp({ dataDir, sampleDir: 'fixtures/sample', fontsDir: 'packages/fonts/files' });
  const good = (await app.inject('/api/project')).json();
  const save = async (change: (project: any) => void) => {
    const project = structuredClone(good);
    change(project);
    const response = await app.inject({ method: 'PUT', url: '/api/project', payload: project });
    return [response.statusCode, response.json().error];
  };
  expect(await save((project) => (project.editorDocument.engine = 'other'))).toEqual([400, expect.stringMatching(/different editor/)]);
  expect(await save((project) => (project.editorDocument.data.pages = []))).toEqual([400, expect.stringMatching(/don't match/)]);
  expect(await save((project) => project.slides.push({ ...project.slides[0], id: 'extra' }))).toEqual([400, expect.stringMatching(/don't match/)]);
  expect((await app.inject('/api/project')).json()).toEqual(good);
  // A new slide that nobody has touched yet is fine.
  expect((await save((project) => {
    project.slides.push({ ...project.slides[0], id: 'new' });
    project.editorDocument.data.pages.push({ id: 'new', frames: [{}] });
  }))[0]).toBe(200);
});

test('serves Studio, the Player and the API together, on allowed hostnames only', async () => {
  const web = { studioDir: 'apps/studio', playerDir: 'apps/player', allowedHosts: ['signs.example'] };
  const app = await buildApp({ dataDir, sampleDir: 'fixtures/sample', fontsDir: 'packages/fonts/files', web });
  const get = (url: string, host = 'localhost:3000') => app.inject({ url, headers: { host } });
  expect((await get('/')).payload).toContain('Billboard Studio');
  expect((await get('/player/')).payload).toContain('Billboard Player');
  expect((await get('/player')).headers.location).toBe('/player/');
  expect((await get('/api/health')).json()).toEqual({ ok: true, playerLastSeenMs: null });
  expect((await get('/fonts/arimo-latin-wght-normal.woff2')).statusCode).toBe(200);
  await writeFile(`${dataDir}/secret`, 'x');
  expect((await get('/assets/../secret')).statusCode).not.toBe(200);
  expect((await get('/assets/%2e%2e/secret')).statusCode).not.toBe(200);
  for (const host of ['127.0.0.1:3000', '[::1]:3000', 'signs.example']) expect((await get('/api/project', host)).statusCode, host).toBe(200);
  for (const host of ['evil.example', 'localhost.evil.example', 'evil.example:3000']) expect((await get('/api/project', host)).statusCode, host).toBe(403);
});

test('another website cannot use the local service through the browser, and nothing can stall it forever', async () => {
  const app = await buildApp({ dataDir, sampleDir: 'fixtures/sample', fontsDir: 'packages/fonts/files' });
  const payload = (await app.inject('/api/project')).json();
  const save = (origin?: string) => app.inject({ method: 'PUT', url: '/api/project', headers: { host: 'localhost:3000', ...(origin && { origin }) }, payload });
  for (const origin of ['https://evil.example', 'http://localhost:4000', 'null']) expect((await save(origin)).statusCode, origin).toBe(403);
  for (const origin of ['http://localhost:3000', undefined]) expect((await save(origin)).statusCode, origin).toBe(200);
  expect(app.server.requestTimeout).toBeGreaterThan(0);
});

test('knows whether the saved draft is what is published', async () => {
  const app = await buildApp({ dataDir, sampleDir: 'fixtures/sample', fontsDir: 'packages/fonts/files' });
  const draft = async () => (await app.inject('/api/draft')).json();
  expect(await draft()).toEqual({ published: false });
  const project = (await app.inject('/api/project')).json();
  const slides = project.slides.map(({ id }: { id: string }) => ({ id, html: '', css: '' }));
  const save = (changes: object) => app.inject({ method: 'PUT', url: '/api/project', payload: { ...project, ...changes } });
  await save({});
  expect(await draft()).toEqual({ published: false });
  expect((await app.inject({ method: 'POST', url: '/api/publish', payload: { project, slides } })).statusCode).toBe(200);
  expect(await draft()).toEqual({ published: true });
  await save({ title: 'Changed' });
  expect(await draft()).toEqual({ published: false });
  await save({});
  expect(await draft()).toEqual({ published: true });
});

test('the Player heartbeat shows up in the health check', async () => {
  const app = await buildApp({ dataDir, sampleDir: 'fixtures/sample', fontsDir: 'packages/fonts/files' });
  expect((await app.inject('/api/health')).json()).toEqual({ ok: true, playerLastSeenMs: null });
  // A report that makes no sense is no sign of a working Player.
  expect((await app.inject({ method: 'POST', url: '/api/playback', payload: {} })).statusCode).toBe(400);
  expect((await app.inject('/api/health')).json().playerLastSeenMs).toBeNull();
  const before = Date.now();
  await app.inject({ method: 'POST', url: '/api/playback', payload: { playing: null, problem: null } });
  const seen = (await app.inject('/api/health')).json().playerLastSeenMs;
  expect(seen).toBeGreaterThanOrEqual(before);
  expect(seen).toBeLessThanOrEqual(Date.now());
});
