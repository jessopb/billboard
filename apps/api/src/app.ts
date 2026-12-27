import { copyFile, cp, mkdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { z } from 'zod';
import { EditorDocumentError } from '@billboard/editor-document';
import { projectSchema, slideContentSchema } from '@billboard/schema';
import { exportBundle, importBundle } from './bundle.ts';
import { InputError } from './errors.ts';
import { MB, withUpload, writeAtomic } from './files.ts';
import { checkImage, MAX_IMAGE_BYTES, storeImage } from './images.ts';
import { publish, readActive } from './revisions.ts';

const SAMPLE_DIR = path.resolve(import.meta.dirname, '../../../fixtures/sample');
const MAX_BUNDLE_BYTES = 250 * MB;

const publishSchema = z.object({ project: projectSchema, slides: z.array(slideContentSchema) });

/** Holds one draft project, as a JSON file. Step 3.1 adds several projects. */
export async function buildApp(dataDir: string) {
  const projectFile = path.join(dataDir, 'project.json');
  await mkdir(path.join(dataDir, 'assets'), { recursive: true });
  await mkdir(path.join(dataDir, 'revisions'), { recursive: true });
  if (!existsSync(projectFile)) {
    await cp(path.join(SAMPLE_DIR, 'assets'), path.join(dataDir, 'assets'), { recursive: true });
    await cp(path.join(SAMPLE_DIR, 'project.json'), projectFile);
  }

  const app = Fastify({ bodyLimit: 10 * MB });
  app.setErrorHandler((error: Error & { statusCode?: number }, _request, reply) => {
    if (error instanceof z.ZodError) return reply.code(400).send({ error: 'Invalid data.', issues: error.issues });
    if (error instanceof EditorDocumentError) return reply.code(400).send({ error: error.message });
    const status = error.statusCode ?? 500;
    if (status === 413) return reply.code(413).send({ error: 'That file is too large.' });
    if (status >= 500) console.error(error);
    return reply.code(status).send({ error: status >= 500 ? 'Something went wrong in the local API.' : error.message });
  });
  app.addHook('onSend', async (_request, reply) => void reply.header('x-content-type-options', 'nosniff'));
  app.addContentTypeParser(/^image\//, { parseAs: 'buffer' }, (_request, body, done) => done(null, body));
  // Passed on as a stream, so large files never sit in memory.
  app.addContentTypeParser('application/zip', (_request, payload, done) => done(null, payload));

  await app.register(fastifyStatic, { root: path.resolve(dataDir, 'assets'), prefix: '/assets/' });
  await app.register(fastifyStatic, { root: path.resolve(dataDir, 'revisions'), prefix: '/revisions/', decorateReply: false });

  app.get('/api/project', async () => projectSchema.parse(JSON.parse(await readFile(projectFile, 'utf8'))));

  app.put('/api/project', async (request) => {
    const project = projectSchema.parse(request.body);
    await writeAtomic(projectFile, JSON.stringify(project, null, 2));
    return project;
  });

  app.post('/api/assets', { bodyLimit: MAX_IMAGE_BYTES }, async (request) => {
    if (!Buffer.isBuffer(request.body)) throw new InputError('Send an image file.');
    return { src: await storeImage(dataDir, request.body, await checkImage(request.body)) };
  });

  app.post('/api/publish', async (request) => {
    const { project, slides } = publishSchema.parse(request.body);
    return publish(dataDir, project, slides);
  });

  app.get('/api/export', async (_request, reply) => {
    const { name, stream } = await exportBundle(dataDir);
    return reply.type('application/zip').header('content-disposition', `attachment; filename="${name}"`).send(stream);
  });

  /** Replaces the draft, never what is playing. The old draft is kept in `backups/`. */
  app.post('/api/import', { bodyLimit: MAX_BUNDLE_BYTES }, async (request) => {
    if (!(request.body instanceof Readable)) throw new InputError('Send a ZIP file.');
    const project = await withUpload(dataDir, request.body, MAX_BUNDLE_BYTES, (file) => importBundle(dataDir, file));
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
