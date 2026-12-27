import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { checkEditorDocument, listImages } from '@billboard/editor-document';
import { buildSlideDocument } from '@billboard/renderer';
import { manifestSchema, type Manifest, type Project, type SlideContent } from '@billboard/schema';
import { InputError } from './errors.ts';
import { sha256, writeAtomic } from './files.ts';

/** Writes a complete new revision, then makes it the active one. */
export async function publish(dataDir: string, project: Project, contents: SlideContent[]): Promise<Manifest> {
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
  try {
    const files: Manifest['files'] = [];
    const add = async (name: string, data: string | Buffer) => {
      await writeFile(path.join(work, name), data);
      files.push({ path: name, sha256: sha256(data) });
    };
    const slides: Manifest['slides'] = [];
    for (const [index, slide] of project.slides.entries()) {
      const content = byId.get(slide.id);
      if (!content) throw new InputError(`Slide "${slide.name}" has no content.`);
      const name = `slides/${String(index + 1).padStart(3, '0')}.html`;
      await add(name, buildSlideDocument(content, project.canvas, '../'));
      slides.push({ id: slide.id, path: name, durationMs: slide.durationMs });
    }
    for (const name of listImages(project.editorDocument)) {
      const data = await readFile(path.join(dataDir, name)).catch(() => {
        throw new InputError(`The image ${name} is missing.`);
      });
      await add(name, data);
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
