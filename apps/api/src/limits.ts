import { InputError } from './errors.ts';
import { MB } from './files.ts';
import { MAX_IMAGE_BYTES } from './images.ts';
import { MAX_VIDEO_BYTES } from './videos.ts';

/**
 * What one presentation may hold. Publishing and installing use the same limits, so a screen can
 * always install what was published.
 */
export interface BundleLimits { files: number; bytes: number; text: number; image: number; video: number }
export const BUNDLE_LIMITS: BundleLimits = { files: 2000, bytes: 1000 * MB, text: 10 * MB, image: MAX_IMAGE_BYTES, video: MAX_VIDEO_BYTES };

export const isVideo = (name: string) => /\.(?:mp4|webm)$/.test(name);
export const isImage = (name: string) => name.startsWith('assets/') && !isVideo(name);
export const limitOf = (name: string, limits: BundleLimits) => (isVideo(name) ? limits.video : isImage(name) ? limits.image : limits.text);

export interface SizedFile { path: string; size: number }

/** The most a bundle can take up, packed or unpacked. Packing adds a little for each file. */
export const bundleBytes = (files: SizedFile[]) => files.reduce((total, { path, size }) => total + size + Math.ceil(size / 2000) + 2 * path.length + 256, 256);

const inMB = (bytes: number) => `${Math.ceil(bytes / MB).toLocaleString('en')} MB`;

/** `files` is everything in the bundle, including its manifest. */
export function checkBundleSize(files: SizedFile[], limits: BundleLimits): void {
  if (files.length > limits.files) throw new InputError(`The presentation has ${files.length} files, and the limit is ${limits.files}. Use fewer slides or pictures.`);
  const large = files.find(({ path, size }) => size > limitOf(path, limits));
  if (large) throw new InputError(`${large.path} is ${inMB(large.size)}, and the limit is ${inMB(limitOf(large.path, limits))}.`);
  const total = bundleBytes(files);
  if (total > limits.bytes) throw new InputError(`The presentation is ${inMB(total)}, and the limit is ${inMB(limits.bytes)}. Use fewer or smaller videos and pictures.`);
}
