import { randomUUID } from 'node:crypto';
import { copyFile, link, mkdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { checkEditorDocument, listFonts, listImages } from '@billboard/editor-document';
import { fontFiles } from '@billboard/fonts';
import { buildSlideDocument } from '@billboard/renderer';
import { manifestSchema, type Manifest, type Project, type SlideContent } from '@billboard/schema';
import { InputError } from './errors.ts';
import { sha256, sha256File, writeAtomic, writeDurable } from './files.ts';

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
export async function publish(dataDir: string, fontsDir: string, project: Project, contents: SlideContent[]): Promise<Manifest> {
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
    const add = async (name: string, data: string | Buffer) => {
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
    await writeDurable(path.join(work, 'manifest.json'), JSON.stringify(manifest, null, 2));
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
