import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { strFromU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { manifestSchema, projectSchema, type Manifest, type Project } from '@billboard/schema';
import { imageExtension, InputError, readActive, saveImage, sha256 } from './storage.ts';

const MAX_FILES = 2000;
const MAX_UNPACKED = 500 * 1024 * 1024;
/** The only paths a bundle may contain, which also rules out any path outside its own folder. */
const ALLOWED_PATH = /^(?:manifest\.json|project\.json|slides\/\d{3,}\.html|assets\/[\w-]+\.(?:png|jpg|gif|webp))$/;

/** Packs the active revision into a ZIP. */
export async function exportBundle(dataDir: string): Promise<{ name: string; zip: Uint8Array }> {
  const manifest = await readActive(dataDir);
  if (!manifest) throw new InputError('Publish the presentation before exporting it.');
  const folder = path.join(dataDir, 'revisions', manifest.revisionId);
  const entries: Zippable = {};
  for (const name of ['manifest.json', ...manifest.files.map((file) => file.path)]) {
    // Images are already compressed.
    entries[name] = [await readFile(path.join(folder, name)), { level: name.startsWith('assets/') ? 0 : 6 }];
  }
  const slug = manifest.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'presentation';
  return { name: `${slug}.zip`, zip: zipSync(entries) };
}

function unpack(zip: Buffer): Map<string, Buffer> {
  const names = new Set<string>();
  let size = 0;
  let unpacked: Record<string, Uint8Array>;
  try {
    unpacked = unzipSync(zip, {
      // Runs before each file is unpacked, so oversized archives are refused up front.
      filter({ name, originalSize }) {
        if (name.endsWith('/')) return false;
        if (!ALLOWED_PATH.test(name)) throw new InputError(`The file contains something unexpected: ${name.slice(0, 100)}`);
        if (names.has(name)) throw new InputError(`The file contains ${name} twice.`);
        names.add(name);
        size += originalSize;
        if (names.size > MAX_FILES || size > MAX_UNPACKED) throw new InputError('The presentation is too large to import.');
        return true;
      },
    });
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError('That is not a readable ZIP file.');
  }
  return new Map(Object.entries(unpacked).map(([name, data]) => [name, Buffer.from(data)]));
}

function parseJson(files: Map<string, Buffer>, name: string): unknown {
  const data = files.get(name);
  if (!data) throw new InputError(`This is not a Billboard presentation: ${name} is missing.`);
  try {
    return JSON.parse(strFromU8(data));
  } catch {
    throw new InputError(`${name} is damaged.`);
  }
}

/** Checks a whole bundle without writing anything. */
export function readBundle(zip: Buffer): { manifest: Manifest; project: Project; files: Map<string, Buffer> } {
  const files = unpack(zip);

  const rawManifest = parseJson(files, 'manifest.json');
  const version = (rawManifest as { schemaVersion?: unknown } | null)?.schemaVersion;
  if (typeof version === 'number' && version > 1) throw new InputError('This presentation was made by a newer version of Billboard.');
  const parsedManifest = manifestSchema.safeParse(rawManifest);
  if (!parsedManifest.success) throw new InputError('manifest.json is not valid.');
  const manifest = parsedManifest.data;

  const listed = new Map(manifest.files.map((file) => [file.path, file.sha256]));
  if (listed.size !== manifest.files.length) throw new InputError('manifest.json lists a file twice.');
  for (const name of files.keys()) {
    if (name !== 'manifest.json' && !listed.has(name)) throw new InputError(`${name} is not listed in manifest.json.`);
  }
  for (const [name, checksum] of listed) {
    const data = files.get(name);
    if (!data) throw new InputError(`${name} is missing.`);
    if (sha256(data) !== checksum) throw new InputError(`${name} is damaged or was changed.`);
    if (name.startsWith('assets/') && imageExtension(data) !== path.extname(name).slice(1)) throw new InputError(`${name} is not a valid image.`);
  }

  const parsedProject = projectSchema.safeParse(parseJson(files, 'project.json'));
  if (!parsedProject.success) throw new InputError('project.json is not valid.');
  const project = parsedProject.data;
  const ids = (slides: { id: string }[]) => JSON.stringify(slides.map((slide) => slide.id));
  if (project.id !== manifest.presentationId || ids(project.slides) !== ids(manifest.slides) || manifest.slides.some((slide) => !listed.has(slide.path))) {
    throw new InputError('manifest.json and project.json do not match.');
  }
  return { manifest, project, files };
}

/** Validates a bundle, stores its images and returns its editable project. */
export async function importBundle(dataDir: string, zip: Buffer): Promise<Project> {
  const { project, files } = readBundle(zip);
  // Images are stored under their checksum, so an import can't replace a different local image
  // that happens to have the same name.
  const stored = new Map<string, string>();
  for (const [name, data] of files) {
    if (name.startsWith('assets/')) stored.set(name, await saveImage(dataDir, data));
  }
  const renamed = JSON.stringify(project).replace(/\bassets\/[\w-]+\.\w+/g, (name) => stored.get(name) ?? name);
  return projectSchema.parse(JSON.parse(renamed));
}
