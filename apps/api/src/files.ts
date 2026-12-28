import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, readdir, rename, rm, stat, statfs } from 'node:fs/promises';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { InputError } from './errors.ts';

export const MB = 1024 * 1024;

export const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

export async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

/** Waits until the data is really on the disk, so a power cut right afterwards can't lose it. */
export async function writeDurable(file: string, content: string | Buffer, mode?: number): Promise<void> {
  const handle = await open(file, 'w', mode);
  try {
    await handle.writeFile(content);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Write then rename, so a crash cannot leave a half-written file. */
export async function writeAtomic(file: string, content: string | Buffer, mode?: number): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeDurable(temporary, content, mode);
  await rename(temporary, file);
}

/** Refuses to store more when less than `bytes` would be free. Several at once can still pass together. */
export async function checkSpace(folder: string, bytes: number): Promise<void> {
  const { bavail, bsize } = await statfs(folder);
  if (bavail * bsize >= bytes) return;
  console.warn(`Refused to store files: only ${Math.round((bavail * bsize) / MB)} MB is free on the server.`);
  throw new InputError('The server is almost out of space, so this was not stored. Tell the person who runs it.', 507);
}

/**
 * What a data folder takes up on the disk, without what is still being received or written. Files
 * may come and go meanwhile.
 */
export async function usedBytes(dataDir: string): Promise<number> {
  let bytes = 0;
  // Versions share their videos, which are then on the disk only once.
  const counted = new Set<number>();
  for (const entry of await readdir(dataDir, { recursive: true, withFileTypes: true }).catch(() => [])) {
    if (!entry.isFile() || entry.parentPath === path.join(dataDir, 'tmp') || entry.parentPath.includes(`${path.sep}.tmp-`)) continue;
    const file = await stat(path.join(entry.parentPath, entry.name)).catch(() => null);
    if (!file || counted.has(file.ino)) continue;
    counted.add(file.ino);
    bytes += file.size;
  }
  return bytes;
}

const locks = new Map<string, Promise<unknown>>();

/** Runs jobs for the same folder one after another. Other folders don't wait. Must not be nested. */
export async function withLock<T>(folder: string, job: () => Promise<T>): Promise<T> {
  const key = path.resolve(folder);
  const turn = (locks.get(key) ?? Promise.resolve()).then(job);
  const done = turn.catch(() => {});
  locks.set(key, done);
  try {
    return await turn;
  } finally {
    if (locks.get(key) === done) locks.delete(key);
  }
}

/** Writes a stream to a file, stopping as soon as it passes `maxBytes`. */
export async function saveStream(source: Readable, file: string, maxBytes: number): Promise<void> {
  let size = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      done(size > maxBytes ? new InputError('That file is too large.', 413) : null, chunk);
    },
  });
  await pipeline(source, limit, createWriteStream(file, { flush: true }));
}

/** Saves a stream to a temporary file while `use` runs, without holding it in memory. */
export async function withUpload<T>(dataDir: string, source: Readable, maxBytes: number, use: (file: string) => Promise<T>): Promise<T> {
  const folder = path.join(dataDir, 'tmp');
  await mkdir(folder, { recursive: true });
  const file = path.join(folder, randomUUID());
  try {
    await saveStream(source, file, maxBytes);
    return await use(file);
  } finally {
    await rm(file, { force: true });
  }
}
