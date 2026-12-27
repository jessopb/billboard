import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { InputError } from './errors.ts';

export const MB = 1024 * 1024;

export const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

/** Write then rename, so a crash cannot leave a half-written file. */
export async function writeAtomic(file: string, content: string | Buffer): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, content);
  await rename(temporary, file);
}

/** Saves a stream to a temporary file while `use` runs, without holding it in memory. */
export async function withUpload<T>(dataDir: string, source: Readable, maxBytes: number, use: (file: string) => Promise<T>): Promise<T> {
  const folder = path.join(dataDir, 'tmp');
  await mkdir(folder, { recursive: true });
  const file = path.join(folder, randomUUID());
  let size = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      done(size > maxBytes ? new InputError('That file is too large.', 413) : null, chunk);
    },
  });
  try {
    await pipeline(source, limit, createWriteStream(file));
    return await use(file);
  } finally {
    await rm(file, { force: true });
  }
}
