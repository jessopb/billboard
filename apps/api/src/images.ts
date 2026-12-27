import path from 'node:path';
import sharp from 'sharp';
import { InputError } from './errors.ts';
import { MB, sha256, writeAtomic } from './files.ts';

export const MAX_IMAGE_BYTES = 25 * MB;
/** Enough for large phone photos. Browsers also struggle beyond this side length. */
const MAX_PIXELS = 60_000_000;
const MAX_SIDE = 16_384;

/** Decoding only recognised formats keeps the decoder's many others, such as SVG, out of reach. */
function signatureOf(data: Buffer): string | undefined {
  if (data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png';
  if (data.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'jpg';
  if (/^GIF8[79]a$/.test(data.toString('latin1', 0, 6))) return 'gif';
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'webp';
}

/** Fully decodes an image and returns its file extension. Animations are checked by their first frame. */
export async function checkImage(data: Buffer): Promise<string> {
  const extension = signatureOf(data);
  if (!extension) throw new InputError('That file is not a PNG, JPEG, GIF or WebP image.');
  const open = () => sharp(data, { limitInputPixels: false, failOn: 'truncated', sequentialRead: true });
  let size: { width: number; height: number };
  try {
    size = await open().metadata();
  } catch {
    throw new InputError('That image is damaged.');
  }
  if (size.width * size.height > MAX_PIXELS || Math.max(size.width, size.height) > MAX_SIDE) {
    throw new InputError(`That image is too large (${size.width}×${size.height}). Use one up to 60 megapixels.`);
  }
  try {
    await open().stats();
  } catch {
    throw new InputError('That image is damaged.');
  }
  return extension;
}

/** Saves a checked image under its checksum, so the same picture is stored once. */
export async function storeImage(dataDir: string, data: Buffer, extension: string): Promise<string> {
  const name = `assets/${sha256(data)}.${extension}`;
  await writeAtomic(path.join(dataDir, name), data);
  return name;
}
