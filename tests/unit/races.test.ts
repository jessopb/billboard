import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { projectSchema } from '@billboard/schema';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { prepareDataDir } from '../../apps/api/src/app.ts';
import { withLock } from '../../apps/api/src/files.ts';
import { activate, deleteRevision, publish, readActive } from '../../apps/api/src/revisions.ts';
import sample from '../../fixtures/sample/project.json' with { type: 'json' };

/** Holds up the moment a version becomes the active one. */
let beforeSwitch: () => Promise<void> = async () => {};
vi.mock('../../apps/api/src/files.ts', async (original) => {
  const files = await original<typeof import('../../apps/api/src/files.ts')>();
  return {
    ...files,
    writeAtomic: async (...args: Parameters<typeof files.writeAtomic>) => {
      if (args[0].endsWith('active.json')) await beforeSwitch();
      return files.writeAtomic(...args);
    },
  };
});

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'billboard-'));
  await prepareDataDir(dir, 'fixtures/sample');
});
afterEach(async () => {
  beforeSwitch = async () => {};
  await rm(dir, { recursive: true, force: true });
});
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const publishOne = async () => (await publish(dir, 'packages/fonts/files', projectSchema.parse(sample), [{ id: 'slide-1', html: 'x', css: '' }])).revisionId;
async function activeIsComplete(): Promise<boolean> {
  const manifest = (await readActive(dir))!;
  return manifest.files.every((file) => existsSync(path.join(dir, 'revisions', manifest.revisionId, file.path)));
}

test('a version cannot be deleted while it is being put on screen, whichever starts first', async () => {
  const [old, newer] = [await publishOne(), await publishOne()];
  let reached = () => {};
  let release = () => {};
  const atSwitch = new Promise<void>((resolve) => (reached = resolve));
  const held = new Promise<void>((resolve) => (release = resolve));
  beforeSwitch = () => (reached(), held);
  const showing = activate(dir, old);
  await atSwitch;
  const deleting = deleteRevision(dir, old).then(() => 'deleted', (error: Error) => error.message);
  await pause(100);
  release();
  await showing;
  expect(await deleting).toMatch(/on the screen/);
  expect((await readActive(dir))!.revisionId).toBe(old);
  expect(await activeIsComplete()).toBe(true);

  beforeSwitch = async () => {};
  const results = await Promise.allSettled([deleteRevision(dir, newer), activate(dir, newer)]);
  expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);
  expect((await readActive(dir))!.revisionId).toBe(old);
  expect(await activeIsComplete()).toBe(true);
});

test('a lock holds up its own folder only, and survives a failure', async () => {
  const order: string[] = [];
  const slow = withLock(dir, async () => (await pause(50), order.push('first')));
  const failing = withLock(dir, () => Promise.reject(new Error('x')));
  const after = withLock(`${dir}/`, async () => order.push('second'));
  await withLock(path.join(dir, 'other'), async () => order.push('other'));
  await expect(failing).rejects.toThrow('x');
  await Promise.all([slow, after]);
  expect(order).toEqual(['other', 'first', 'second']);
});
