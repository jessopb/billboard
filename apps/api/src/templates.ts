import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { checkEditorDocument } from '@billboard/editor-document';
import { templateSchema, type Template } from '@billboard/schema';
import { z } from 'zod';
import { writeAtomic } from './files.ts';

const folderOf = (dataDir: string) => path.join(dataDir, 'templates');

/** The owner's own templates, by name. The built-in ones are part of Studio. */
export async function listTemplates(dataDir: string): Promise<Template[]> {
  const names = await readdir(folderOf(dataDir)).catch(() => []);
  const templates: Template[] = [];
  for (const name of names.filter((name) => name.endsWith('.json'))) {
    try {
      const template = templateSchema.parse(JSON.parse(await readFile(path.join(folderOf(dataDir), name), 'utf8')));
      checkEditorDocument(template.project);
      templates.push(template);
    } catch (error) {
      // One damaged file must not hide the others.
      console.warn(`Skipped the template ${name}:`, (error as Error).message);
    }
  }
  return templates.sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveTemplate(dataDir: string, body: unknown): Promise<Template> {
  const template = { id: randomUUID(), ...templateSchema.omit({ id: true }).parse(body) };
  checkEditorDocument(template.project);
  await mkdir(folderOf(dataDir), { recursive: true });
  await writeAtomic(path.join(folderOf(dataDir), `${template.id}.json`), JSON.stringify(template, null, 2));
  return template;
}

export async function deleteTemplate(dataDir: string, id: unknown): Promise<void> {
  await rm(path.join(folderOf(dataDir), `${z.uuid().parse(id)}.json`), { force: true });
}
