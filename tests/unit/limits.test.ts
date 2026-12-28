import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createWriteStream, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { projectSchema, type Manifest } from '@billboard/schema';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { prepareDataDir } from '../../apps/api/src/app.ts';
import { exportBundle, installBundle } from '../../apps/api/src/bundle.ts';
import { BUNDLE_LIMITS, bundleBytes, type BundleLimits } from '../../apps/api/src/limits.ts';
import { activate, publish, readActive } from '../../apps/api/src/revisions.ts';
import sample from '../../fixtures/sample/project.json' with { type: 'json' };

const project = projectSchema.parse(sample);
let dir: string;
let server: string;
let screen: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'billboard-'));
  [server, screen] = [path.join(dir, 'server'), path.join(dir, 'screen')];
  for (const folder of [server, screen]) await prepareDataDir(folder, 'fixtures/sample');
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const publishWith = (limits: Partial<BundleLimits>) =>
  publish(server, 'packages/fonts/files', project, [{ id: 'slide-1', html: 'x'.repeat(5000), css: '' }], { limits: { ...BUNDLE_LIMITS, ...limits } });
async function sizesOf(manifest: Manifest) {
  const names = ['manifest.json', ...manifest.files.map((file) => file.path)];
  return Promise.all(names.map(async (name) => ({ path: name, size: (await stat(path.join(server, 'revisions', manifest.revisionId, name))).size })));
}

test('whatever can be published can be installed, right up to each limit', async () => {
  const first = await publishWith({});
  const sizes = await sizesOf(first);
  const largest = (pattern: RegExp) => Math.max(...sizes.filter((file) => pattern.test(file.path)).map((file) => file.size));
  const exact: BundleLimits = {
    files: sizes.length,
    bytes: bundleBytes(sizes),
    text: largest(/^(?!assets)/),
    image: largest(/^assets/),
    video: BUNDLE_LIMITS.video,
  };

  for (const [key, message] of [['files', /files, and the limit is/], ['bytes', /The presentation is .* limit/], ['text', /is .* limit/], ['image', /sample\.png is .* limit/]] as const) {
    await expect(publishWith({ [key]: exact[key] - 1 }), key).rejects.toThrow(message);
  }
  // Refused before anything changed.
  expect((await readActive(server))!.revisionId).toBe(first.revisionId);
  expect(await readdir(path.join(server, 'revisions'))).toEqual([first.revisionId]);

  const manifest = await publishWith(exact);
  const zip = path.join(dir, 'bundle.zip');
  await pipeline(exportBundle(server, manifest).stream, createWriteStream(zip));
  expect((await stat(zip)).size).toBeLessThanOrEqual(exact.bytes);
  await installBundle(screen, zip, manifest.revisionId, exact);
  await activate(screen, manifest.revisionId);
  expect((await readActive(screen))!.revisionId).toBe(manifest.revisionId);
});

test('several videos that each fit can still be too much together', async () => {
  const slides = ['a', 'b', 'c'].map((name) => ({ ...project.slides[0]!, id: name, backgroundVideo: `assets/${name}.mp4` }));
  for (const name of ['a', 'b', 'c']) await writeFile(path.join(server, `assets/${name}.mp4`), Buffer.alloc(1_000_000, name));
  const [page] = project.editorDocument.data.pages as { frames: unknown }[];
  const large = { ...project, slides, editorDocument: { ...project.editorDocument, data: { ...project.editorDocument.data, pages: slides.map(({ id }) => ({ id, frames: page!.frames })) } } };
  const attempt = (bytes: number) => publish(server, 'packages/fonts/files', large, slides.map(({ id }) => ({ id, html: 'x', css: '' })), { limits: { ...BUNDLE_LIMITS, video: 1_100_000, bytes } });
  await expect(attempt(2_900_000)).rejects.toThrow(/fewer or smaller videos/);
  expect(existsSync(path.join(server, 'active.json'))).toBe(false);
  await attempt(5_000_000);
});
