import { readdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { listImages } from '@billboard/editor-document';
import { projectSchema, type Project } from '@billboard/schema';
import { withLock } from './files.ts';
import { listTemplates } from './templates.ts';

/** Someone may just have added these to slides that are not saved yet. */
const RECENT_MS = 60 * 60_000;
/** Uploads are named after their checksum. The files that come with Billboard are not. */
const UPLOAD = /^[0-9a-f]{64}\.\w+$/;

const filesOf = (project: Project) => [...listImages(project.editorDocument), ...project.slides.flatMap(({ backgroundImage, backgroundVideo }) => [backgroundImage ?? [], backgroundVideo ?? []].flat())];

/**
 * Deletes uploads that neither the draft, a template nor the last backup uses, and older backups.
 * Published versions have their own copies, so they and the screens are never affected.
 */
export async function removeUnused(dataDir: string, now = Date.now()): Promise<void> {
  await withLock(dataDir, async () => {
    const read = async (file: string) => projectSchema.parse(JSON.parse(await readFile(path.join(dataDir, file), 'utf8')));
    // Fails, and deletes nothing, when the draft can't be read.
    const used = new Set(filesOf(await read('project.json')));
    for (const { project } of await listTemplates(dataDir)) for (const name of filesOf(project)) used.add(name);
    const backups = (await readdir(path.join(dataDir, 'backups')).catch(() => [])).sort();
    const latest = backups.pop();
    if (latest) for (const name of filesOf(await read(`backups/${latest}`))) used.add(name);

    for (const name of backups) await rm(path.join(dataDir, 'backups', name), { force: true });
    for (const name of await readdir(path.join(dataDir, 'assets'))) {
      const file = path.join(dataDir, 'assets', name);
      if (UPLOAD.test(name) && !used.has(`assets/${name}`) && now - (await stat(file)).mtimeMs > RECENT_MS) await rm(file, { force: true });
    }
  });
}
