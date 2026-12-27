import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { strToU8, unzipSync, zipSync } from 'fflate';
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
  machine.app = await buildApp(machine.dir);
  opened.push(machine);
  return machine;
}
const project = async (on = app) => (await on.inject('/api/project')).json();
const send = (zip: Uint8Array, on = app) =>
  on.inject({ method: 'POST', url: '/api/import', headers: { 'content-type': 'application/zip' }, payload: Buffer.from(zip) });

/** Changes files and keeps the manifest's checksums honest, as a careful attacker would. */
function rebuild(change: (files: Files, manifest: any) => void): Uint8Array {
  const files = { ...good };
  const manifest = JSON.parse(Buffer.from(files['manifest.json']!).toString());
  change(files, manifest);
  for (const file of manifest.files) {
    if (files[file.path]) file.sha256 = createHash('sha256').update(files[file.path]!).digest('hex');
  }
  files['manifest.json'] = strToU8(JSON.stringify(manifest));
  return zipSync(files);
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
  expect(Object.keys(good).sort()).toEqual(['assets/sample.png', 'manifest.json', 'project.json', 'slides/001.html']);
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

const text = (value: string) => strToU8(value);
const damaged: [string, () => Uint8Array, RegExp][] = [
  ['not a ZIP', () => text('hello'), /not a readable ZIP/],
  ['a cut-off ZIP', () => zipSync(good).slice(0, 4000), /not a readable ZIP/],
  ['a path outside the bundle', () => zipSync({ ...good, '../../evil.png': text('x') }), /unexpected/],
  ['an absolute path', () => zipSync({ ...good, '/etc/evil': text('x') }), /unexpected/],
  ['a Windows path', () => zipSync({ ...good, 'assets\\..\\evil.png': text('x') }), /unexpected/],
  ['a script file', () => zipSync({ ...good, 'assets/evil.js': text('x') }), /unexpected/],
  ['an unlisted file', () => zipSync({ ...good, 'assets/extra.png': good['assets/sample.png']! }), /not listed/],
  ['a changed file', () => zipSync({ ...good, 'slides/001.html': text('changed') }), /damaged or was changed/],
  ['a missing file', () => rebuild((files) => delete files['assets/sample.png']), /is missing/],
  ['a missing manifest', () => zipSync({ 'project.json': good['project.json']! }), /not a Billboard presentation/],
  ['a newer format', () => rebuild((_files, manifest) => (manifest.schemaVersion = 2)), /newer version/],
  ['a negative duration', () => rebuild((_files, manifest) => (manifest.slides[0].durationMs = -1)), /not valid/],
  ['a fake image', () => rebuild((files) => (files['assets/sample.png'] = text('<script>'))), /not a valid image/],
  ['a mismatched project', () => rebuild((_files, manifest) => (manifest.presentationId = 'other')), /do not match/],
  ['a ZIP bomb', () => claimSize(zipSync(good), 'assets/sample.png', 600e6), /not a readable ZIP|too large/],
  ['thousands of files', () => zipSync(Object.fromEntries(Array.from({ length: 2001 }, (_, i) => [`assets/${i}.png`, text('x')]))), /too large/],
  ['a file bigger than it claims', () => claimSize(zipSync(good), 'project.json', 10), /not a readable ZIP|damaged/],
];
test.each(damaged)('refuses %s and changes nothing', async (_name, zip, message) => {
  const [before, assets] = [await project(), await readdir(path.join(dir, 'assets'))];
  const response = await send(zip());
  expect(response.json().error).toMatch(message);
  expect(response.statusCode).toBe(400);
  expect(await project()).toEqual(before);
  expect(await readdir(path.join(dir, 'assets'))).toEqual(assets);
});
