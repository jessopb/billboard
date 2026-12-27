import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { z } from 'zod';
import { projectSchema, slideContentSchema } from '@billboard/schema';
import { exportBundle, importBundle } from './bundle.ts';
import { InputError, publish, readActive, saveImage, seed, writeAtomic } from './storage.ts';

const SAMPLE_DIR = path.resolve(import.meta.dirname, '../../../fixtures/sample');
const MB = 1024 * 1024;

const publishSchema = z.object({ project: projectSchema, slides: z.array(slideContentSchema) });

/** One project in one JSON file for now. Real storage arrives in step 3.1. */
export async function buildApp(dataDir: string) {
  const projectFile = path.join(dataDir, 'project.json');
  await mkdir(path.join(dataDir, 'assets'), { recursive: true });
  await mkdir(path.join(dataDir, 'revisions'), { recursive: true });
  if (!existsSync(projectFile)) await seed(dataDir, SAMPLE_DIR);

  const app = Fastify({ bodyLimit: 10 * MB });
  app.setErrorHandler((error: Error & { statusCode?: number }, _request, reply) => {
    if (error instanceof z.ZodError) return reply.code(400).send({ error: 'Invalid data.', issues: error.issues });
    if (error instanceof InputError) return reply.code(400).send({ error: error.message });
    const status = error.statusCode ?? 500;
    if (status === 413) return reply.code(413).send({ error: 'That is too large.' });
    if (status >= 500) console.error(error);
    return reply.code(status).send({ error: status >= 500 ? 'Something went wrong in the local API.' : error.message });
  });
  app.addHook('onSend', async (_request, reply) => void reply.header('x-content-type-options', 'nosniff'));
  app.addContentTypeParser(/^(?:image\/|application\/zip$)/, { parseAs: 'buffer' }, (_request, body, done) => done(null, body));

  await app.register(fastifyStatic, { root: path.resolve(dataDir, 'assets'), prefix: '/assets/' });
  await app.register(fastifyStatic, { root: path.resolve(dataDir, 'revisions'), prefix: '/revisions/', decorateReply: false });

  app.get('/api/project', async () => projectSchema.parse(JSON.parse(await readFile(projectFile, 'utf8'))));

  app.put('/api/project', async (request) => {
    const project = projectSchema.parse(request.body);
    await writeAtomic(projectFile, JSON.stringify(project, null, 2));
    return project;
  });

  app.post('/api/assets', { bodyLimit: 25 * MB }, async (request) => {
    if (!Buffer.isBuffer(request.body)) throw new InputError('Send an image file.');
    return { src: await saveImage(dataDir, request.body) };
  });

  app.post('/api/publish', async (request) => {
    const { project, slides } = publishSchema.parse(request.body);
    return publish(dataDir, project, slides);
  });

  app.get('/api/export', async (_request, reply) => {
    const { name, zip } = await exportBundle(dataDir);
    return reply.type('application/zip').header('content-disposition', `attachment; filename="${name}"`).send(Buffer.from(zip));
  });

  /** Replaces the draft, never what is playing. The old draft is kept in `backups/`. */
  app.post('/api/import', { bodyLimit: 250 * MB }, async (request) => {
    if (!Buffer.isBuffer(request.body)) throw new InputError('Send a ZIP file.');
    const project = await importBundle(dataDir, request.body);
    const backups = path.join(dataDir, 'backups');
    await mkdir(backups, { recursive: true });
    await copyFile(projectFile, path.join(backups, `project-${new Date().toISOString().replaceAll(':', '-')}.json`));
    await writeAtomic(projectFile, JSON.stringify(project, null, 2));
    return project;
  });

  /** What the Player should be showing. */
  app.get('/api/active', async () => ({ manifest: await readActive(dataDir) }));

  return app;
}
