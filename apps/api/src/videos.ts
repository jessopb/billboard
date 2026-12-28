import { open, rename } from 'node:fs/promises';
import path from 'node:path';
import { InputError } from './errors.ts';
import { MB, sha256File } from './files.ts';

export const MAX_VIDEO_BYTES = 200 * MB;
const MAX_INDEX_BYTES = 20 * MB;
/** Real videos have a few parts before their index. Without a limit, a made-up file could have millions. */
const MAX_PARTS = 10_000;
const HELP = 'Use an MP4 with H.264 video, or a WebM.';

/** Checks a video's container and format, and returns its file extension. It is not decoded. */
export async function checkVideo(file: string): Promise<'mp4' | 'webm'> {
  const handle = await open(file);
  try {
    const { size } = await handle.stat();
    const read = async (position: number, length: number) => {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, position);
      return buffer.subarray(0, bytesRead);
    };
    const start = await read(0, 64);
    if (start.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex')) && start.includes('webm')) return 'webm';
    if (start.toString('latin1', 4, 8) !== 'ftyp') throw new InputError(`That file is not a supported video. ${HELP}`);

    // An MP4 is a row of boxes. The "moov" box says which formats are inside.
    for (let at = 0, parts = 0; at + 16 <= size && parts < MAX_PARTS; parts++) {
      const header = await read(at, 16);
      let length = header.readUInt32BE(0);
      if (length === 1) length = Number(header.readBigUInt64BE(8));
      if (length === 0) length = size - at;
      if (length < 8 || at + length > size) break;
      if (header.toString('latin1', 4, 8) === 'moov') {
        if (length > MAX_INDEX_BYTES) break;
        const index = await read(at, length);
        // Phones often record H.265, which many computers can't play in Chrome.
        if (['avc1', 'avc3', 'vp09', 'av01'].some((format) => index.includes(format))) return 'mp4';
        throw new InputError(`That video's format may not play on the TV. ${HELP}`);
      }
      at += length;
    }
    throw new InputError('That video is damaged or incomplete.');
  } finally {
    await handle.close();
  }
}

/** Moves a checked video into the library under its checksum. */
export async function storeVideo(dataDir: string, file: string, extension: string): Promise<string> {
  const name = `assets/${await sha256File(file)}.${extension}`;
  await rename(file, path.join(dataDir, name));
  return name;
}
