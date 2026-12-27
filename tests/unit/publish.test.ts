import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { buildApp } from '../../apps/api/src/app.ts';

let dataDir: string;
let app: Awaited<ReturnType<typeof buildApp>>;
beforeEach(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'billboard-'));
  app = await buildApp(dataDir);
});
afterEach(async () => {
  await app.close();
  await rm(dataDir, { recursive: true, force: true });
});

const png = await readFile('fixtures/sample/assets/sample.png');
const upload = (payload: Buffer) => app.inject({ method: 'POST', url: '/api/assets', headers: { 'content-type': 'image/png' }, payload });
const active = async () => (await app.inject('/api/active')).json().manifest;
const publish = async (html: string) => {
  const project = (await app.inject('/api/project')).json();
  return app.inject({ method: 'POST', url: '/api/publish', payload: { project, slides: [{ id: 'slide-1', html, css: '' }] } });
};

test('stores an uploaded image once and serves it', async () => {
  const { src } = (await upload(png)).json();
  expect(src).toMatch(/^assets\/[0-9a-f]{64}\.png$/);
  expect((await upload(png)).json().src).toBe(src);
  expect((await app.inject(`/${src}`)).rawPayload.equals(png)).toBe(true);
});

test('refuses a file that only claims to be an image', async () => {
  expect((await upload(Buffer.from('<svg><script>alert(1)</script></svg>'))).statusCode).toBe(400);
});

test('a revision holds everything it needs, with correct checksums', async () => {
  expect(await active()).toBeNull();
  const { src } = (await upload(png)).json();
  const { revisionId } = (await publish(`<img src="${src}">`)).json();
  const manifest = await active();
  expect(manifest.revisionId).toBe(revisionId);
  expect(manifest.files.map((file: { path: string }) => file.path)).toEqual(['slides/001.html', src, 'project.json']);
  for (const file of manifest.files) {
    const data = await readFile(path.join(dataDir, 'revisions', revisionId, file.path));
    expect(createHash('sha256').update(data).digest('hex')).toBe(file.sha256);
  }
});

test('saving a draft or publishing again never changes an older revision', async () => {
  const { revisionId } = (await publish('one')).json();
  const read = () => readFile(path.join(dataDir, 'revisions', revisionId, 'slides/001.html'), 'utf8');
  const before = await read();
  const project = (await app.inject('/api/project')).json();
  await app.inject({ method: 'PUT', url: '/api/project', payload: { ...project, title: 'Draft' } });
  expect((await active()).title).toBe('Sample presentation');
  await publish('two');
  expect((await active()).revisionId).not.toBe(revisionId);
  expect(await read()).toBe(before);
});

test('a failed publish leaves the active revision alone and cleans up', async () => {
  const { revisionId } = (await publish('good')).json();
  for (const bad of ['<img src="https://example.com/a.png">', '<img src=//example.com/a.png>', '<img src="assets/missing.png">']) {
    expect((await publish(bad)).statusCode, bad).toBe(400);
  }
  expect((await active()).revisionId).toBe(revisionId);
  expect(await readdir(path.join(dataDir, 'revisions'))).toEqual([revisionId]);
});
