import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { strToU8, unzipSync, zipSync } from 'fflate';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { buildApp } from '../../apps/api/src/app.ts';

type App = Awaited<ReturnType<typeof buildApp>>;
type Files = Record<string, Uint8Array>;
const opened: { app: App; dir: string }[] = [];
let app: App;
let dir: string;
let good: Files;

async function start() {
  const machine = { dir: await mkdtemp(path.join(tmpdir(), 'billboard-')) } as { app: App; dir: string };
  machine.app = await buildApp({ dataDir: machine.dir, sampleDir: 'fixtures/sample', fontsDir: 'packages/fonts/files' });
  opened.push(machine);
  return machine;
}
const project = async (on = app) => (await on.inject('/api/project')).json();
const send = (zip: Uint8Array, on = app) =>
  on.inject({ method: 'POST', url: '/api/import', headers: { 'content-type': 'application/zip' }, payload: Buffer.from(zip) });

/** Changes files and keeps the manifest's checksums honest, as a careful attacker would. */
function rebuild(change: (files: Files, manifest: any) => void, level: 0 | 6 = 6): Uint8Array {
  const files = { ...good };
  const manifest = JSON.parse(Buffer.from(files['manifest.json']!).toString());
  change(files, manifest);
  for (const file of manifest.files) {
    if (files[file.path]) file.sha256 = createHash('sha256').update(files[file.path]!).digest('hex');
  }
  files['manifest.json'] = strToU8(JSON.stringify(manifest));
  return zipSync(files, { level });
}

beforeEach(async () => {
  ({ app, dir } = await start());
  const html = '<img src="assets/sample.png">';
  await app.inject({ method: 'POST', url: '/api/publish', payload: { project: await project(), slides: [{ id: 'slide-1', html, css: '' }] } });
  good = unzipSync((await app.inject('/api/export')).rawPayload);
});
afterEach(async () => {
  for (const machine of opened.splice(0)) {
    await machine.app.close();
    await rm(machine.dir, { recursive: true, force: true });
  }
});

test('exports a complete bundle, or explains that nothing is published', async () => {
  const response = await app.inject('/api/export');
  expect(response.headers['content-disposition']).toBe('attachment; filename="sample-presentation.zip"');
  expect(Object.keys(good).filter((name) => !name.startsWith('fonts/')).sort()).toEqual(['assets/sample.png', 'manifest.json', 'project.json', 'slides/001.html']);
  const empty = await (await start()).app.inject('/api/export');
  expect([empty.statusCode, empty.json().error]).toEqual([400, 'Publish the presentation before exporting it.']);
});

test('moves a presentation to another machine without touching what plays there', async () => {
  const other = await start();
  // The other machine has a different picture under the same name.
  const local = Buffer.concat([await readFile(path.join(other.dir, 'assets/sample.png')), Buffer.from('different')]);
  await writeFile(path.join(other.dir, 'assets/sample.png'), local);
  const before = await project(other.app);
  await other.app.inject({ method: 'PUT', url: '/api/project', payload: { ...before, title: 'Old draft' } });

  expect((await send(zipSync(good), other.app)).statusCode).toBe(200);
  const imported = await project(other.app);
  expect(imported.title).toBe('Sample presentation');
  const [, src] = /"src":"(assets\/[0-9a-f]{64}\.png)"/.exec(JSON.stringify(imported))!;
  expect((await other.app.inject(`/${src}`)).rawPayload.equals(Buffer.from(good['assets/sample.png']!))).toBe(true);
  expect((await readFile(path.join(other.dir, 'assets/sample.png'))).equals(local)).toBe(true);
  expect((await other.app.inject('/api/active')).json().manifest).toBeNull();
  const [backup] = await readdir(path.join(other.dir, 'backups'));
  expect(JSON.parse(await readFile(path.join(other.dir, 'backups', backup!), 'utf8')).title).toBe('Old draft');
});

/** Forges the unpacked size that a ZIP's directory states for one file. */
function claimSize(zip: Uint8Array, name: string, size: number): Uint8Array {
  const data = Buffer.from(zip);
  // Directory entries start with this signature; the size is at byte 24 and the name at byte 46.
  const signature = Buffer.from('504b0102', 'hex');
  for (let at = data.indexOf(signature); at >= 0; at = data.indexOf(signature, at + 1)) {
    if (data.toString('latin1', at + 46, at + 46 + data.readUInt16LE(at + 28)) === name) {
      data.writeUInt32LE(size, at + 24);
      return data;
    }
  }
  throw new Error(`${name} is not in the ZIP`);
}

/** Changes the editable project inside the bundle. */
const withProject = (change: (project: any) => void) =>
  rebuild((files) => {
    const edited = JSON.parse(Buffer.from(files['project.json']!).toString());
    change(edited);
    files['project.json'] = strToU8(JSON.stringify(edited));
  });
const root = (project: any) => project.editorDocument.data.pages[0].frames[0].component;

const text = (value: string) => strToU8(value);
test('import changes image paths but never ordinary words', async () => {
  const words = 'See assets/sample.png';
  const zip = rebuild((files, manifest) => {
    const edited = JSON.parse(Buffer.from(files['project.json']!).toString());
    edited.title = edited.slides[0].name = manifest.title = words;
    root(edited).components[2].components[0].content = words;
    root(edited).components[1].attributes.alt = words;
    files['project.json'] = strToU8(JSON.stringify(edited));
  });
  expect((await send(zip)).statusCode).toBe(200);
  const imported = await project();
  const [, image, headline] = root(imported).components;
  expect([imported.title, imported.slides[0].name, headline.components[0].content, image.attributes.alt]).toEqual([words, words, words, words]);
  expect(image.attributes.src).toMatch(/^assets\/[0-9a-f]{64}\.png$/);
  expect((await app.inject(`/${image.attributes.src}`)).statusCode).toBe(200);
});

test('a large import leaves the API responsive and cleans up', async () => {
  // Noise doesn't compress, so this is about 100 MB of real images.
  const size = 2400;
  const images = await Promise.all(
    Array.from({ length: 6 }, () => sharp(randomBytes(size * size * 3), { raw: { width: size, height: size, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer()),
  );
  const zip = rebuild((files, manifest) => images.forEach((image, i) => {
    files[`assets/big${i}.png`] = image;
    manifest.files.push({ path: `assets/big${i}.png`, sha256: '' });
  }), 0);
  let longest = 0;
  let last = performance.now();
  const timer = setInterval(() => {
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
  }, 5);
  const response = await send(zip);
  clearInterval(timer);
  expect(response.statusCode).toBe(200);
  expect(longest).toBeLessThan(500);
  expect(await readdir(path.join(dir, 'tmp'))).toEqual([]);
}, 20_000);

const damaged: [string, () => Uint8Array, RegExp][] = [
  ['not a ZIP', () => text('hello'), /not a readable ZIP/],
  ['a cut-off ZIP', () => zipSync(good).slice(0, 4000), /not a readable ZIP/],
  ['a path outside the bundle', () => zipSync({ ...good, '../../evil.png': text('x') }), /not a readable ZIP/],
  ['an absolute path', () => zipSync({ ...good, '/etc/evil': text('x') }), /not a readable ZIP/],
  ['a Windows path', () => zipSync({ ...good, 'assets\\..\\evil.png': text('x') }), /not a readable ZIP/],
  ['a script file', () => zipSync({ ...good, 'assets/evil.js': text('x') }), /unexpected/],
  ['an unlisted file', () => zipSync({ ...good, 'assets/extra.png': good['assets/sample.png']! }), /not listed/],
  ['a changed file', () => zipSync({ ...good, 'slides/001.html': text('changed') }), /damaged or was changed/],
  ['a missing file', () => rebuild((files) => delete files['assets/sample.png']), /is missing/],
  ['a missing manifest', () => zipSync({ 'project.json': good['project.json']! }), /not a Billboard presentation/],
  ['a newer format', () => rebuild((_files, manifest) => (manifest.schemaVersion = 2)), /newer version/],
  ['a negative duration', () => rebuild((_files, manifest) => (manifest.slides[0].durationMs = -1)), /not valid/],
  ['a fake image', () => rebuild((files) => (files['assets/sample.png'] = text('<script>'))), /not a PNG/],
  ['a cut-off image', () => rebuild((files) => (files['assets/sample.png'] = files['assets/sample.png']!.slice(0, 5000))), /image is damaged/],
  ['a mismatched project', () => rebuild((_files, manifest) => (manifest.presentationId = 'other')), /do not match/],
  ['another editor', () => withProject((p) => (p.editorDocument.engine = 'other')), /different editor/],
  ['no slides in the editor data', () => withProject((p) => (p.editorDocument.data.pages = [])), /don't match/],
  ['the wrong slide ID', () => withProject((p) => (p.editorDocument.data.pages[0].id = 'zzz')), /has no content/],
  ['a script element', () => withProject((p) => root(p).components.push({ tagName: 'script', type: 'script', content: 'x' })), /unsupported element/],
  ['a script setting', () => withProject((p) => (root(p).components[0].script = 'x')), /unsupported setting, "script"/],
  ['an event handler', () => withProject((p) => (root(p).components[1].attributes.onerror = 'x')), /unsupported setting, "onerror"/],
  ['raw HTML as content', () => withProject((p) => root(p).components.push({ type: 'slide-text', content: '<img src=x>' })), /unsupported markup/],
  ['HTML in place of elements', () => withProject((p) => (root(p).components = '<img src=x>')), /malformed/],
  ['a table inside text', () => withProject((p) => root(p).components[2].components.push({ type: 'table' })), /doesn't support \(table\)/],
  ['very deep nesting', () => withProject((p) => { let at = root(p).components[2]; for (let i = 0; i < 60; i++) at.components = [at = { tagName: 'b' }]; }), /malformed/],
  ['an image from another website', () => withProject((p) => (root(p).components[1].attributes.src = 'https://example.com/a.png')), /would not work offline/],
  ['an image that is not included', () => withProject((p) => (root(p).components[1].attributes.src = 'assets/other.png')), /other\.png is missing/],
  ['a style that loads a file', () => withProject((p) => (p.editorDocument.data.styles[0].style['background-image'] = 'url(//example.com/a.png)')), /unsupported value/],
  ['a disguised style', () => withProject((p) => (p.editorDocument.data.styles[0].style.background = 'u\\72l(//example.com/a.png)')), /unsupported value/],
  ['a ZIP bomb', () => claimSize(zipSync(good), 'assets/sample.png', 600e6), /not a readable ZIP|too large/],
  ['thousands of files', () => zipSync(Object.fromEntries(Array.from({ length: 2001 }, (_, i) => [`assets/${i}.png`, text('x')]))), /too large/],
  ['a file bigger than it claims', () => claimSize(zipSync(good), 'project.json', 10), /not a readable ZIP|damaged|unexpected/],
];
test.each(damaged)('refuses %s and changes nothing', async (_name, zip, message) => {
  const [before, assets] = [await project(), await readdir(path.join(dir, 'assets'))];
  const response = await send(zip());
  expect(response.json().error).toMatch(message);
  expect(response.statusCode).toBe(400);
  expect(await project()).toEqual(before);
  expect(await readdir(path.join(dir, 'assets'))).toEqual(assets);
});
