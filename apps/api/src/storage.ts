import { createHash, randomUUID } from 'node:crypto';
import { cp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildSlideDocument } from '@billboard/renderer';
import { manifestSchema, type Manifest, type Project, type SlideContent } from '@billboard/schema';

/** A problem the operator can fix. The message is shown in Studio. */
export class InputError extends Error {}

export const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

/** Write then rename, so a crash cannot leave a half-written file. */
export async function writeAtomic(file: string, content: string | Buffer): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, content);
  await rename(temporary, file);
}

/** Identifies an image by its content; the name and type the browser sends are not trusted. */
export function imageExtension(data: Buffer): string | undefined {
  if (data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png';
  if (data.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'jpg';
  if (/^GIF8[79]a$/.test(data.toString('latin1', 0, 6))) return 'gif';
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'webp';
}

/** Saves an image under its checksum, so the same picture is stored once. */
export async function saveImage(dataDir: string, data: Buffer): Promise<string> {
  const extension = imageExtension(data);
  if (!extension) throw new InputError('That file is not a PNG, JPEG, GIF or WebP image.');
  const name = `assets/${sha256(data)}.${extension}`;
  await writeAtomic(path.join(dataDir, name), data);
  return name;
}

const EXTERNAL = /(?:\b(?:src|srcset|poster)\s*=\s*["']?|url\(\s*["']?)\s*(?:https?:)?\/\/|@import/i;
const ASSET = /\bassets\/([\w-]+\.\w+)/g;

/** Writes a complete new revision, then makes it the active one. */
export async function publish(dataDir: string, project: Project, contents: SlideContent[]): Promise<Manifest> {
  const revisionId = randomUUID();
  const revisions = path.join(dataDir, 'revisions');
  const work = path.join(revisions, `.tmp-${revisionId}`);
  await mkdir(path.join(work, 'slides'), { recursive: true });
  await mkdir(path.join(work, 'assets'));
  try {
    const files: Manifest['files'] = [];
    const add = async (name: string, data: string | Buffer) => {
      await writeFile(path.join(work, name), data);
      files.push({ path: name, sha256: sha256(data) });
    };
    const slides: Manifest['slides'] = [];
    const assets = new Set<string>();
    for (const [index, slide] of project.slides.entries()) {
      const content = contents.find((item) => item.id === slide.id);
      if (!content) throw new InputError(`Slide "${slide.name}" has no content.`);
      if (EXTERNAL.test(content.html) || EXTERNAL.test(content.css)) {
        throw new InputError(`Slide "${slide.name}" uses something from another website, which would not work offline.`);
      }
      for (const [, name] of (content.html + content.css).matchAll(ASSET)) assets.add(name!);
      const name = `slides/${String(index + 1).padStart(3, '0')}.html`;
      await add(name, buildSlideDocument(content, project.canvas, '../'));
      slides.push({ id: slide.id, path: name, durationMs: slide.durationMs });
    }
    for (const name of assets) {
      const data = await readFile(path.join(dataDir, 'assets', name)).catch(() => {
        throw new InputError(`The image ${name} is missing.`);
      });
      await add(`assets/${name}`, data);
    }
    await add('project.json', JSON.stringify(project, null, 2));
    const manifest = manifestSchema.parse({
      schemaVersion: 1,
      presentationId: project.id,
      revisionId,
      title: project.title,
      publishedAt: new Date().toISOString(),
      canvas: project.canvas,
      slides,
      files,
    });
    await writeFile(path.join(work, 'manifest.json'), JSON.stringify(manifest, null, 2));
    await rename(work, path.join(revisions, revisionId));
    await writeAtomic(path.join(dataDir, 'active.json'), JSON.stringify({ revisionId }));
    return manifest;
  } catch (error) {
    await rm(work, { recursive: true, force: true });
    throw error;
  }
}

/** The active revision's manifest, or null when nothing has been published. */
export async function readActive(dataDir: string): Promise<Manifest | null> {
  let active: string;
  try {
    active = await readFile(path.join(dataDir, 'active.json'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  const { revisionId } = JSON.parse(active) as { revisionId: string };
  return manifestSchema.parse(JSON.parse(await readFile(path.join(dataDir, 'revisions', revisionId, 'manifest.json'), 'utf8')));
}

export async function seed(dataDir: string, sampleDir: string): Promise<void> {
  await cp(path.join(sampleDir, 'assets'), path.join(dataDir, 'assets'), { recursive: true });
  await cp(path.join(sampleDir, 'project.json'), path.join(dataDir, 'project.json'));
}
