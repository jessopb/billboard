import path from 'node:path';
import type { Readable } from 'node:stream';
import { ZipFile } from 'yazl';
import { checkEditorDocument, listImages, renameImages } from '@billboard/editor-document';
import { manifestSchema, projectSchema, type Manifest, type Project } from '@billboard/schema';
import { openArchive, type Archive } from './archive.ts';
import { InputError } from './errors.ts';
import { MB, sha256 } from './files.ts';
import { checkImage, MAX_IMAGE_BYTES, storeImage } from './images.ts';
import { readActive } from './revisions.ts';

/** The only paths a bundle may contain, which also rules out any path outside its own folder. */
const ALLOWED_PATH = /^(?:manifest\.json|project\.json|slides\/\d{3,}\.html|assets\/[\w-]+\.(?:png|jpg|gif|webp))$/;
const MAX_TEXT_BYTES = 10 * MB;

const isImage = (name: string) => name.startsWith('assets/');

/** Packs the active revision into a ZIP, reading files only as they are sent. */
export async function exportBundle(dataDir: string): Promise<{ name: string; stream: Readable }> {
  const manifest = await readActive(dataDir);
  if (!manifest) throw new InputError('Publish the presentation before exporting it.');
  const folder = path.join(dataDir, 'revisions', manifest.revisionId);
  const zip = new ZipFile();
  const stream = zip.outputStream as Readable;
  zip.on('error', (error: Error) => stream.destroy(error));
  // Images are already compressed.
  for (const name of ['manifest.json', ...manifest.files.map((file) => file.path)]) zip.addFile(path.join(folder, name), name, { compress: !isImage(name) });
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
  const raw = parseJson(await archive.read('manifest.json', MAX_TEXT_BYTES), 'manifest.json');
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
async function checkBundle(archive: Archive): Promise<Project> {
  const manifest = await readManifest(archive);
  const listed = new Map(manifest.files.map((file) => [file.path, file.sha256]));
  if (listed.size !== manifest.files.length) throw new InputError('manifest.json lists a file twice.');
  const unlisted = archive.names.find((name) => name !== 'manifest.json' && !listed.has(name));
  if (unlisted) throw new InputError(`${unlisted} is not listed in manifest.json.`);

  let rawProject: unknown;
  for (const [name, checksum] of listed) {
    if (!archive.names.includes(name)) throw new InputError(`${name} is missing.`);
    const data = await archive.read(name, isImage(name) ? MAX_IMAGE_BYTES : MAX_TEXT_BYTES);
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
  const missing = listImages(project.editorDocument).find((name) => !listed.has(name));
  if (missing) throw new InputError(`${missing} is missing.`);
  return project;
}

/** Checks a bundle, stores its images and returns its editable project. */
export async function importBundle(dataDir: string, file: string): Promise<Project> {
  const archive = await openArchive(file, ALLOWED_PATH);
  try {
    const project = await checkBundle(archive);
    // Images are stored under their checksum, so an import can't replace a different local image
    // that happens to have the same name.
    const stored = new Map<string, string>();
    for (const name of archive.names.filter(isImage)) {
      stored.set(name, await storeImage(dataDir, await archive.read(name, MAX_IMAGE_BYTES), path.extname(name).slice(1)));
    }
    return { ...project, editorDocument: renameImages(project.editorDocument, stored) };
  } finally {
    archive.close();
  }
}
