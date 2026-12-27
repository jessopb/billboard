import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { buildApp } from '../../apps/api/src/app.ts';

let app: Awaited<ReturnType<typeof buildApp>>;
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'billboard-'));
  app = await buildApp({ dataDir: dir, sampleDir: 'fixtures/sample', fontsDir: 'packages/fonts/files' });
});
afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

async function publish(html: string): Promise<string> {
  const project = (await app.inject('/api/project')).json();
  return (await app.inject({ method: 'POST', url: '/api/publish', payload: { project, slides: [{ id: 'slide-1', html, css: '' }] } })).json().revisionId;
}
const show = (revisionId: string) => app.inject({ method: 'PUT', url: '/api/active', payload: { revisionId } });
const remove = (id: string) => app.inject({ method: 'DELETE', url: `/api/revisions/${id}` });
const versions = async () => ((await app.inject('/api/revisions')).json() as { revisionId: string; active: boolean }[]).map((v) => [v.revisionId, v.active]);
const playing = async () => (await app.inject('/api/active')).json().manifest?.revisionId;

test('lists versions newest first and shows an earlier one without touching the draft', async () => {
  expect(await versions()).toEqual([]);
  const first = await publish('one');
  const second = await publish('two');
  // Left over from an interrupted publish, and a damaged one.
  await mkdir(path.join(dir, 'revisions', '.tmp-x'));
  await mkdir(path.join(dir, 'revisions', '00000000-0000-4000-8000-000000000000'));
  expect(await versions()).toEqual([[second, true], [first, false]]);
  const draft = await readFile(path.join(dir, 'project.json'), 'utf8');
  expect((await show(first)).statusCode).toBe(200);
  expect(await playing()).toBe(first);
  expect(await versions()).toEqual([[second, false], [first, true]]);
  expect(await readFile(path.join(dir, 'project.json'), 'utf8')).toBe(draft);
});

test('never shows a damaged, missing or made-up version', async () => {
  const first = await publish('one');
  const second = await publish('two');
  await writeFile(path.join(dir, 'revisions', first, 'slides/001.html'), 'changed');
  expect((await show(first)).json().error).toMatch(/damaged/);
  await rm(path.join(dir, 'revisions', first, 'slides/001.html'));
  expect((await show(first)).statusCode).toBe(400);
  expect((await show('00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
  expect((await show('../../etc')).statusCode).toBe(400);
  expect(await playing()).toBe(second);
});

test('deletes an old version, but not the one on screen or anything else', async () => {
  const first = await publish('one');
  const second = await publish('two');
  expect((await remove(second)).statusCode).toBe(400);
  expect((await remove('..%2Fassets')).statusCode).toBe(400);
  expect(existsSync(path.join(dir, 'assets'))).toBe(true);
  expect((await remove(first)).statusCode).toBe(200);
  expect(await readdir(path.join(dir, 'revisions'))).toEqual([second]);
  expect(await playing()).toBe(second);
});
