import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { buildApp } from '../../apps/api/src/app.ts';

let dataDir: string;
let app: Awaited<ReturnType<typeof buildApp>>;
beforeEach(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'billboard-'));
  app = await buildApp({ dataDir, sampleDir: 'fixtures/sample', fontsDir: 'packages/fonts/files' });
});
afterEach(async () => {
  await app.close();
  await rm(dataDir, { recursive: true, force: true });
});

const png = await readFile('fixtures/sample/assets/sample.png');
const upload = (payload: Buffer) => app.inject({ method: 'POST', url: '/api/assets', headers: { 'content-type': 'image/png' }, payload });
const active = async () => (await app.inject('/api/active')).json().manifest;
/** The sample project with a different picture. */
const projectWith = async (src: string) =>
  JSON.parse((await app.inject('/api/project')).payload.replaceAll('assets/sample.png', src));
const publish = async (html: string, src = 'assets/sample.png') => {
  const project = await projectWith(src);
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
  const { revisionId } = (await publish(`<img src="${src}">`, src)).json();
  const manifest = await active();
  expect(manifest.revisionId).toBe(revisionId);
  const paths = manifest.files.map((file: { path: string }) => file.path);
  expect(paths.filter((name: string) => !name.startsWith('fonts/'))).toEqual(['slides/001.html', src, 'project.json']);
  expect(paths).toContain('fonts/arimo-latin-wght-normal.woff2');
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
  for (const bad of ['https://example.com/a.png', '//example.com/a.png', '&#104;ttps://example.com/a.png', 'assets/../active.json', 'assets/missing.png']) {
    expect((await publish('x', bad)).statusCode, bad).toBe(400);
  }
  expect((await active()).revisionId).toBe(revisionId);
  expect(await readdir(path.join(dataDir, 'revisions'))).toEqual([revisionId]);
});

test('ordinary words that look like files or links can be published', async () => {
  expect((await publish('<div>See assets/menu.png, or src=//shop</div>')).statusCode).toBe(200);
});

test('refuses slides that are duplicated, missing or extra', async () => {
  const project = await projectWith('assets/sample.png');
  const slide = { id: 'slide-1', html: 'x', css: '' };
  const attempt = async (payload: object) => (await app.inject({ method: 'POST', url: '/api/publish', payload })).statusCode;
  expect(await attempt({ project: { ...project, slides: [...project.slides, ...project.slides] }, slides: [slide] })).toBe(400);
  expect(await attempt({ project, slides: [slide, slide] })).toBe(400);
  expect(await attempt({ project, slides: [] })).toBe(400);
  expect(await attempt({ project, slides: [slide, { ...slide, id: 'other' }] })).toBe(400);
  expect(await attempt({ project, slides: [slide] })).toBe(200);
});

test('accepts every supported image type and refuses damaged or huge ones', async () => {
  const picture = () => sharp({ create: { width: 40, height: 30, channels: 3, background: 'red' } });
  for (const [type, extension] of [['png', 'png'], ['jpeg', 'jpg'], ['webp', 'webp'], ['gif', 'gif']] as const) {
    expect((await upload(await picture().toFormat(type).toBuffer())).json().src).toMatch(new RegExp(`\\.${extension}$`));
  }
  const cutOff = await upload(png.subarray(0, png.length / 2));
  expect([cutOff.statusCode, cutOff.json().error]).toEqual([400, 'That image is damaged.']);
  // Small files that claim 100 megapixels, or one extremely long side.
  for (const [width, height] of [[10_000, 10_000], [20_000, 10]] as const) {
    const huge = await sharp({ create: { width, height, channels: 3, background: 'red' } }).png().toBuffer();
    expect((await upload(huge)).json().error).toMatch(/too large/);
  }
});

test('a revision carries only the fonts it uses', async () => {
  const project = await projectWith('assets/sample.png');
  project.editorDocument.data.styles[2].style['font-family'] = 'Lobster';
  await app.inject({ method: 'POST', url: '/api/publish', payload: { project, slides: [{ id: 'slide-1', html: 'x', css: '' }] } });
  const { files, revisionId } = await active();
  const families = files.flatMap(({ path }: { path: string }) => /^fonts\/([a-z]+)/.exec(path)?.[1] ?? []);
  expect([...new Set(families)].sort()).toEqual(['arimo', 'lobster']);
  const font = await app.inject(`/revisions/${revisionId}/fonts/lobster-latin-400-normal.woff2`);
  expect([font.statusCode, font.headers['access-control-allow-origin']]).toEqual([200, '*']);
  expect((await app.inject(`/revisions/${revisionId}/project.json`)).headers['access-control-allow-origin']).toBeUndefined();
});
