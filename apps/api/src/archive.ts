import type { Readable } from 'node:stream';
import { openPromise, type Entry } from 'yauzl';
import { InputError } from './errors.ts';
import { MB } from './files.ts';

const MAX_FILES = 2000;
const MAX_UNPACKED = 500 * MB;

const unreadable = () => new InputError('That is not a readable ZIP file.');

export interface Archive {
  names: string[];
  /** Unpacks one file, stopping as soon as it passes `maxBytes`. */
  read(name: string, maxBytes: number): Promise<Buffer>;
  close(): void;
}

/** Opens a ZIP on disk and checks its file list. Contents are only unpacked by `read`. */
export async function openArchive(file: string, allowed: RegExp): Promise<Archive> {
  const zip = await openPromise(file, { lazyEntries: true, autoClose: false }).catch(() => {
    throw unreadable();
  });
  const entries = new Map<string, Entry>();
  let total = 0;
  try {
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName;
      if (name.endsWith('/')) continue;
      if (!allowed.test(name)) throw new InputError(`The file contains something unexpected: ${name.slice(0, 100)}`);
      if (entries.has(name)) throw new InputError(`The file contains ${name} twice.`);
      entries.set(name, entry);
      total += entry.uncompressedSize;
      if (entries.size > MAX_FILES || total > MAX_UNPACKED) throw new InputError('The presentation is too large to import.');
    }
  } catch (error) {
    zip.close();
    throw error instanceof InputError ? error : unreadable();
  }

  return {
    names: [...entries.keys()],
    async read(name, maxBytes) {
      const entry = entries.get(name)!;
      if (entry.uncompressedSize > maxBytes) throw new InputError(`${name} is too large.`);
      try {
        // The library also fails if the real size differs from the stated one.
        const stream: Readable = await zip.openReadStreamPromise(entry);
        const chunks: Buffer[] = [];
        for await (const chunk of stream) chunks.push(chunk as Buffer);
        return Buffer.concat(chunks);
      } catch {
        throw new InputError(`${name} is damaged.`);
      }
    },
    close: () => zip.close(),
  };
}
