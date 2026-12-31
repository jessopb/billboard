import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, link, mkdir, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { checkEditorDocument, listFonts, listImages } from '@billboard/editor-document';
import { fontFiles } from '@billboard/fonts';
import { buildSlideDocument } from '@billboard/renderer';
import { manifestSchema, type Manifest, type Project, type SlideContent, type Version } from '@billboard/schema';
import { z } from 'zod';
import { checkRoom } from './allowance.ts';
import { InputError } from './errors.ts';
import { sha256, sha256File, withLock, writeAtomic, writeDurable } from './files.ts';
import { BUNDLE_LIMITS, checkBundleSize, isVideo, type SizedFile } from './limits.ts';

/** Adds a stored video without using more disk space where possible. Stored files never change. */
async function shareVideo(from: string, to: string): Promise<string> {
  try {
    await link(from, to).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') throw error;
      return copyFile(from, to);
    });
  } catch {
    throw new InputError('A background video is missing. Add it again.');
  }
  return sha256File(to);
}

/** Writes a complete new revision, then makes it the active one. */
export async function publish(dataDir: string, fontsDir: string, project: Project, contents: SlideContent[], { limits = BUNDLE_LIMITS, room = Infinity } = {}): Promise<Manifest> {
  checkEditorDocument(project);
  const byId = new Map(contents.map((content) => [content.id, content]));
  if (byId.size !== contents.length || byId.size !== project.slides.length) {
    throw new InputError("The slides to publish don't match the presentation.");
  }

  const revisionId = randomUUID();
  const revisions = path.join(dataDir, 'revisions');
  const work = path.join(revisions, `.tmp-${revisionId}`);
  await mkdir(path.join(work, 'slides'), { recursive: true });
  await mkdir(path.join(work, 'assets'));
  await mkdir(path.join(work, 'fonts'));
  try {
    const files: Manifest['files'] = [];
    const sizes: SizedFile[] = [];
    const add = async (name: string, data: string | Buffer) => {
      sizes.push({ path: name, size: Buffer.byteLength(data) });
      await writeDurable(path.join(work, name), data);
      files.push({ path: name, sha256: sha256(data) });
    };
    const slides: Manifest['slides'] = [];
    for (const [index, slide] of project.slides.entries()) {
      const content = byId.get(slide.id);
      if (!content) throw new InputError(`Slide "${slide.name}" has no content.`);
      const name = `slides/${String(index + 1).padStart(3, '0')}.html`;
      await add(name, buildSlideDocument(content, project.canvas, slide, '../'));
      slides.push({ id: slide.id, path: name, durationMs: slide.durationMs, backgroundVideo: slide.backgroundVideo });
    }
    for (const name of new Set(project.slides.flatMap((slide) => slide.backgroundVideo ?? []))) {
      files.push({ path: name, sha256: await shareVideo(path.join(dataDir, name), path.join(work, name)) });
      sizes.push({ path: name, size: (await stat(path.join(work, name))).size });
    }
    for (const name of new Set([...listImages(project.editorDocument), ...project.slides.flatMap((slide) => slide.backgroundImage ?? [])])) {
      const data = await readFile(path.join(dataDir, name)).catch(() => {
        throw new InputError(`The image ${name} is missing.`);
      });
      await add(name, data);
    }
    for (const name of fontFiles(listFonts(project.editorDocument))) await add(`fonts/${name}`, await readFile(path.join(fontsDir, name)));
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
    const manifestText = JSON.stringify(manifest, null, 2);
    checkBundleSize([...sizes, { path: 'manifest.json', size: Buffer.byteLength(manifestText) }], limits);
    // Videos are shared with the library, so they take no extra space.
    checkRoom(sizes.reduce((total, { path: name, size }) => total + (isVideo(name) ? 0 : size), Buffer.byteLength(manifestText)), room);
    await writeDurable(path.join(work, 'manifest.json'), manifestText);
    await withLock(dataDir, async () => {
      await rename(work, path.join(revisions, revisionId));
      await writeAtomic(path.join(dataDir, 'active.json'), JSON.stringify({ revisionId }));
    });
    return manifest;
  } catch (error) {
    await rm(work, { recursive: true, force: true });
    throw error;
  }
}

const readManifest = async (dataDir: string, revisionId: string): Promise<Manifest> =>
  manifestSchema.parse(JSON.parse(await readFile(path.join(dataDir, 'revisions', revisionId, 'manifest.json'), 'utf8')));

async function activeId(dataDir: string): Promise<string | null> {
  try {
    return (JSON.parse(await readFile(path.join(dataDir, 'active.json'), 'utf8')) as { revisionId: string }).revisionId;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** The active revision's manifest, or null when nothing has been published. */
export async function readActive(dataDir: string): Promise<Manifest | null> {
  const id = await activeId(dataDir);
  return id === null ? null : readManifest(dataDir, id);
}

/** Whether the saved draft is exactly what the active revision was made from. */
export async function draftIsPublished(dataDir: string): Promise<boolean> {
  const active = await readActive(dataDir);
  const published = active?.files.find((file) => file.path === 'project.json');
  return published !== undefined && published.sha256 === (await sha256File(path.join(dataDir, 'project.json')));
}

/** Every complete revision, newest first. */
export async function listRevisions(dataDir: string): Promise<Version[]> {
  const active = await activeId(dataDir);
  const versions: Version[] = [];
  for (const name of await readdir(path.join(dataDir, 'revisions'))) {
    // Skips unfinished revisions, whose names start with a dot.
    if (!z.uuid().safeParse(name).success) continue;
    try {
      const { revisionId, title, publishedAt, canvas, slides } = await readManifest(dataDir, name);
      versions.push({ revisionId, title, publishedAt, canvas, slides, active: revisionId === active });
    } catch (error) {
      // One damaged revision must not hide the others.
      console.warn(`Skipped the revision ${name}:`, (error as Error).message);
    }
  }
  return versions.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}

/** Puts an earlier revision back on screen, once every file in it has been checked. */
export async function activate(dataDir: string, id: string): Promise<void> {
  const folder = path.join(dataDir, 'revisions', z.uuid().parse(id));
  // Locked throughout, so the revision can't be deleted between the check and the switch.
  await withLock(dataDir, async () => {
    if (!existsSync(folder)) throw new InputError('That version no longer exists.', 404);
    try {
      const { files } = await readManifest(dataDir, id);
      for (const file of files) if ((await sha256File(path.join(folder, file.path))) !== file.sha256) throw new Error(`${file.path} was changed`);
    } catch (error) {
      console.warn(`Refused to activate ${id}:`, (error as Error).message);
      throw new InputError("That version is damaged, so it can't be shown.");
    }
    await writeAtomic(path.join(dataDir, 'active.json'), JSON.stringify({ revisionId: id }));
  });
}

export async function deleteRevision(dataDir: string, id: string): Promise<void> {
  const folder = path.join(dataDir, 'revisions', z.uuid().parse(id));
  await withLock(dataDir, async () => {
    if (id === (await activeId(dataDir))) throw new InputError("This version is on the screen, so it can't be deleted.");
    if (!existsSync(folder)) return;
    // Renamed first, so a power cut can't leave half a revision in the list.
    const doomed = path.join(dataDir, 'revisions', `.tmp-${id}`);
    await rm(doomed, { recursive: true, force: true });
    await rename(folder, doomed);
    await rm(doomed, { recursive: true, force: true });
  });
}
