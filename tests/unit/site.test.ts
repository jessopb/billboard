import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { buildCentralApp } from '../../apps/api/src/centralApp.ts';
import { contactProblem, fillPage } from '../../apps/api/src/sitePages.ts';

const html = readFileSync('site/index.html', 'utf8');

test('the front page shows how to make contact, or leaves all of it out', () => {
  const page = fillPage(html, "o'neil+tv@example.com");
  expect(page).toContain('href="mailto:o&#39;neil%2Btv@example.com?subject=Billboard"');
  expect(page).toContain('>o&#39;neil+tv@example.com</a>');
  expect(page).not.toContain('{{');
  const without = fillPage(html);
  for (const part of ['{{', '#contact', 'mailto:', 'Email us', '<!--']) expect(without).not.toContain(part);
  expect(without).toContain('href="/login"');
  // A typing mistake must not stop the service, or end up on the page.
  expect(fillPage(html, '"><script>')).toBe(without);
  expect(contactProblem('"><script>')).toContain('not an email address');
  expect(contactProblem('sales@example.com')).toBeNull();
  expect(html).not.toMatch(/<script|https?:|style=/);
});

test('the central server opens on the front page, with Studio at its own addresses', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'billboard-'));
  for (const name of ['studio', 'player']) {
    await mkdir(path.join(dir, name));
    await writeFile(path.join(dir, name, 'index.html'), name);
  }
  const app = await buildCentralApp({ dataDir: path.join(dir, 'data'), sampleDir: 'fixtures/sample', fontsDir: 'packages/fonts/files', siteDir: 'site', web: { studioDir: path.join(dir, 'studio'), playerDir: path.join(dir, 'player'), allowedHosts: [] } });
  try {
    const front = await app.inject('/');
    expect(front.body).toContain('Put your TV to work.');
    expect(front.headers['content-security-policy']).toContain("default-src 'none'");
    for (const url of ['/login', '/manage']) expect((await app.inject(url)).body).toBe('studio');
    expect((await app.inject('/manage/')).headers.location).toBe('/manage');
    expect((await app.inject('/player/')).body).toBe('player');
    expect((await app.inject('/site/site.css')).statusCode).toBe(200);
    // Pages stay public, but nothing behind them does.
    expect((await app.inject('/api/project')).statusCode).toBe(401);
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});
