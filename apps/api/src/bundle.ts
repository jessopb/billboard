import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { ZipFile } from 'yazl';
import { checkEditorDocument, listImages, renameImages } from '@billboard/editor-document';
import { manifestSchema, projectSchema, type Manifest, type Project } from '@billboard/schema';
import { checkRoom } from './allowance.ts';
import { openArchive, type Archive } from './archive.ts';
import { InputError } from './errors.ts';
import { sha256, sha256File, withLock } from './files.ts';
import { checkImage, storeImage } from './images.ts';
import { BUNDLE_LIMITS, isImage, isVideo, limitOf } from './limits.ts';
import { checkVideo, storeVideo } from './videos.ts';

/** The only paths a bundle may contain, which also rules out any path outside its own folder. */
const ALLOWED_PATH = /^(?:manifest\.json|project\.json|slides\/\d{3,}\.html|assets\/[\w-]+\.(?:png|jpg|gif|webp|mp4|webm)|fonts\/[\w-]+\.woff2)$/;

/** Packs one revision into a ZIP, reading files only as they are sent. */
export function exportBundle(dataDir: string, manifest: Manifest): { name: string; stream: Readable } {
  const folder = path.join(dataDir, 'revisions', manifest.revisionId);
  const zip = new ZipFile();
  const stream = zip.outputStream as Readable;
  zip.on('error', (error: Error) => stream.destroy(error));
  // Images and fonts are already compressed.
  for (const name of ['manifest.json', ...manifest.files.map((file) => file.path)]) zip.addFile(path.join(folder, name), name, { compress: /\.(?:html|json)$/.test(name) });
  zip.end();
  const slug = manifest.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'presentation';
  return { name: `${slug}.zip`, stream };
}

function parseJson(data: Buffer, name: string): unknown {
  try {
    return JSON.parse(data.toString('utf8'));
  } catch {
    throw new InputError(`${name} is damaged.`);
  }
}

async function readManifest(archive: Archive): Promise<Manifest> {
  for (const name of ['manifest.json', 'project.json']) {
    if (!archive.names.includes(name)) throw new InputError(`This is not a Billboard presentation: ${name} is missing.`);
  }
  const raw = parseJson(await archive.read('manifest.json', BUNDLE_LIMITS.text), 'manifest.json');
  const version = (raw as { schemaVersion?: unknown } | null)?.schemaVersion;
  if (typeof version === 'number' && version > 1) throw new InputError('This presentation was made by a newer version of Billboard.');
  const result = manifestSchema.safeParse(raw);
  if (!result.success) throw new InputError('manifest.json is not valid.');
  return result.data;
}

/**
 * Checks a whole bundle without saving anything. The checksums catch damage, not bad intent:
 * whoever made the file also wrote them. The other checks are what make it safe to open.
 */
async function checkBundle(archive: Archive, scratch: string): Promise<{ manifest: Manifest; project: Project }> {
  const manifest = await readManifest(archive);
  const listed = new Map(manifest.files.map((file) => [file.path, file.sha256]));
  if (listed.size !== manifest.files.length) throw new InputError('manifest.json lists a file twice.');
  const unlisted = archive.names.find((name) => name !== 'manifest.json' && !listed.has(name));
  if (unlisted) throw new InputError(`${unlisted} is not listed in manifest.json.`);

  let rawProject: unknown;
  for (const [name, checksum] of listed) {
    if (!archive.names.includes(name)) throw new InputError(`${name} is missing.`);
    if (isVideo(name)) {
      await archive.extract(name, scratch, BUNDLE_LIMITS.video);
      if ((await sha256File(scratch)) !== checksum) throw new InputError(`${name} is damaged or was changed.`);
      if (`.${await checkVideo(scratch)}` !== path.extname(name)) throw new InputError(`${name} is not the kind of video its name says.`);
      continue;
    }
    const data = await archive.read(name, limitOf(name, BUNDLE_LIMITS));
    if (sha256(data) !== checksum) throw new InputError(`${name} is damaged or was changed.`);
    if (name === 'project.json') rawProject = parseJson(data, name);
    if (isImage(name)) {
      const extension = await checkImage(data).catch((error: Error) => {
        throw new InputError(`${name} can't be used: ${error.message}`);
      });
      if (extension !== path.extname(name).slice(1)) throw new InputError(`${name} is not the kind of image its name says.`);
    }
  }

  const result = projectSchema.safeParse(rawProject);
  if (!result.success) throw new InputError('project.json is not valid.');
  const project = result.data;
  const ids = (slides: { id: string }[]) => JSON.stringify(slides.map((slide) => slide.id));
  if (project.id !== manifest.presentationId || ids(project.slides) !== ids(manifest.slides) || manifest.slides.some((slide) => !listed.has(slide.path))) {
    throw new InputError('manifest.json and project.json do not match.');
  }
  checkEditorDocument(project);
  const used = [...listImages(project.editorDocument), ...project.slides.flatMap((slide) => [slide.backgroundImage ?? [], slide.backgroundVideo ?? []].flat())];
  used.push(...manifest.slides.flatMap((slide) => slide.backgroundVideo ?? []));
  const missing = used.find((name) => !listed.has(name));
  if (missing) throw new InputError(`${missing} is missing.`);
  return { manifest, project };
}

/** Checks a bundle, stores its images and videos and returns its editable project. */
export async function importBundle(dataDir: string, file: string, room = Infinity): Promise<Project> {
  const archive = await openArchive(file, ALLOWED_PATH, BUNDLE_LIMITS);
  const scratch = path.join(path.dirname(file), randomUUID());
  try {
    const { manifest, project } = await checkBundle(archive, scratch);
    const extra = manifest.files.filter(({ path: name, sha256: checksum }) => (isImage(name) || isVideo(name)) && !existsSync(path.join(dataDir, `assets/${checksum}${path.extname(name)}`)));
    checkRoom(extra.reduce((total, { path: name }) => total + archive.sizeOf(name), 0), room);
    // Files are stored under their checksum, so an import can't replace a different local file
    // that happens to have the same name.
    const stored = new Map<string, string>();
    for (const name of archive.names.filter(isImage)) {
      stored.set(name, await storeImage(dataDir, await archive.read(name, BUNDLE_LIMITS.image), path.extname(name).slice(1)));
    }
    for (const name of archive.names.filter(isVideo)) {
      await archive.extract(name, scratch, BUNDLE_LIMITS.video);
      stored.set(name, await storeVideo(dataDir, scratch, path.extname(name).slice(1)));
    }
    const renamed = (name?: string) => name && stored.get(name);
    const slides = project.slides.map((slide) => ({ ...slide, backgroundImage: renamed(slide.backgroundImage), backgroundVideo: renamed(slide.backgroundVideo) }));
    return { ...project, slides, editorDocument: renameImages(project.editorDocument, stored) };
  } finally {
    archive.close();
    await rm(scratch, { force: true });
  }
}

/**
 * Checks a bundle and stores it as a published revision, exactly as it was published. It is not
 * shown until it is activated. A copy that is already here, which must be damaged, stays until the
 * new one is complete.
 */
export async function installBundle(dataDir: string, file: string, revisionId: string, limits = BUNDLE_LIMITS): Promise<void> {
  const archive = await openArchive(file, ALLOWED_PATH, limits);
  const scratch = path.join(path.dirname(file), randomUUID());
  const target = path.join(dataDir, 'revisions', revisionId);
  const work = path.join(dataDir, 'revisions', `.tmp-${revisionId}`);
  const damaged = path.join(dataDir, 'revisions', `.tmp-old-${revisionId}`);
  try {
    const { manifest } = await checkBundle(archive, scratch);
    if (manifest.revisionId !== revisionId) throw new InputError('The server sent a different version than it announced.');
    await rm(damaged, { recursive: true, force: true });
    await rm(work, { recursive: true, force: true });
    for (const folder of ['slides', 'assets', 'fonts']) await mkdir(path.join(work, folder), { recursive: true });
    for (const name of archive.names) await archive.extract(name, path.join(work, name), limitOf(name, limits));
    await withLock(dataDir, async () => {
      await rename(target, damaged).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
      await rename(work, target);
    });
  } finally {
    archive.close();
    await rm(scratch, { force: true });
    await rm(work, { recursive: true, force: true });
    await rm(damaged, { recursive: true, force: true });
  }
}
