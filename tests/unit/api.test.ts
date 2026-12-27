import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { buildApp } from '../../apps/api/src/app.ts';

let dataDir: string;
beforeEach(async () => { dataDir = await mkdtemp(path.join(tmpdir(), 'billboard-')); });
afterEach(() => rm(dataDir, { recursive: true, force: true }));

test('seeds the sample project and its image on first launch', async () => {
  const app = await buildApp(dataDir);
  expect((await app.inject('/api/project')).json().title).toBe('Sample presentation');
  expect((await app.inject('/assets/sample.png')).headers['content-type']).toBe('image/png');
});

test('a saved project survives a restart', async () => {
  const first = await buildApp(dataDir);
  const project = (await first.inject('/api/project')).json();
  await first.inject({ method: 'PUT', url: '/api/project', payload: { ...project, title: 'Changed' } });
  await first.close();
  const second = await buildApp(dataDir);
  expect((await second.inject('/api/project')).json()).toEqual({ ...project, title: 'Changed' });
});

test('rejects an invalid project and keeps the old one', async () => {
  const app = await buildApp(dataDir);
  expect((await app.inject({ method: 'PUT', url: '/api/project', payload: { title: 'x' } })).statusCode).toBe(400);
  expect((await app.inject('/api/project')).json().title).toBe('Sample presentation');
});
