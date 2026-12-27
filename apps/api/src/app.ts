import { copyFile, cp, mkdir, readFile, rm } from 'node:fs/promises';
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
import { activate, deleteRevision, listRevisions, publish, readActive } from './revisions.ts';
import { deleteTemplate, listTemplates, saveTemplate } from './templates.ts';
import { checkVideo, MAX_VIDEO_BYTES, storeVideo } from './videos.ts';

const MAX_BUNDLE_BYTES = 1000 * MB;

const publishSchema = z.object({ project: projectSchema, slides: z.array(slideContentSchema) });

export interface AppOptions {
  dataDir: string;
  /** Copied into the data folder on first launch. */
  sampleDir: string;
  fontsDir: string;
  /** Serves the built apps on the same port. Left out in development, where Vite does this. */
  web?: { studioDir: string; playerDir: string; allowedHosts: string[] };
}

/** Holds one draft project, as a JSON file. Step 3.1 adds several projects. */
export async function buildApp({ dataDir, sampleDir, fontsDir, web }: AppOptions) {
  const projectFile = path.join(dataDir, 'project.json');
  await mkdir(path.join(dataDir, 'assets'), { recursive: true });
  await mkdir(path.join(dataDir, 'revisions'), { recursive: true });
  // Left behind if the power went out during an import.
  await rm(path.join(dataDir, 'tmp'), { recursive: true, force: true });
  // Added to older data folders too, as the built-in templates use the placeholder picture.
  await cp(path.join(sampleDir, 'assets'), path.join(dataDir, 'assets'), { recursive: true, force: false });
  if (!existsSync(projectFile)) await cp(path.join(sampleDir, 'project.json'), projectFile);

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
  app.addContentTypeParser(/^(?:video\/|application\/zip$)/, (_request, payload, done) => done(null, payload));

  if (web) {
    // There is no login, so refuse other hostnames: a website could otherwise point its own name
    // at this machine and use the API through the visitor's browser.
    const hosts = new Set(['localhost', '127.0.0.1', '[::1]', ...web.allowedHosts]);
    app.addHook('onRequest', async (request, reply) => {
      if (!hosts.has(request.host.replace(/:\d+$/, ''))) return reply.code(403).send({ error: 'This address is not allowed.' });
    });
  }

  let first = true;
  const serve = async (prefix: string, root: string, options: object = {}) => {
    await app.register(fastifyStatic, { root: path.resolve(root), prefix, decorateReply: first, ...options });
    first = false;
  };
  // Slides run without an origin of their own, so browsers treat their fonts as cross-origin.
  const shareFonts = {
    setHeaders: (reply: { header(name: string, value: string): unknown }, file: string) => {
      if (file.endsWith('.woff2')) reply.header('access-control-allow-origin', '*');
    },
  };
  await serve('/assets/', path.join(dataDir, 'assets'));
  await serve('/revisions/', path.join(dataDir, 'revisions'), shareFonts);
  await serve('/fonts/', fontsDir, shareFonts);
  if (web) {
    await serve('/player/', web.playerDir);
    await serve('/', web.studioDir);
    app.get('/player', (_request, reply) => reply.redirect('/player/'));
  }

  app.get('/api/health', async () => ({ ok: true }));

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

  app.post('/api/videos', { bodyLimit: MAX_VIDEO_BYTES }, async (request) => {
    if (!(request.body instanceof Readable)) throw new InputError('Send a video file.');
    return withUpload(dataDir, request.body, MAX_VIDEO_BYTES, async (file) => ({ src: await storeVideo(dataDir, file, await checkVideo(file)) }));
  });

  app.get('/api/templates', () => listTemplates(dataDir));
  app.post('/api/templates', (request) => saveTemplate(dataDir, request.body));
  app.delete('/api/templates/:id', async (request) => {
    await deleteTemplate(dataDir, (request.params as { id: string }).id);
    return { ok: true };
  });

  app.post('/api/publish', async (request) => {
    const { project, slides } = publishSchema.parse(request.body);
    return publish(dataDir, fontsDir, project, slides);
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

  app.get('/api/revisions', () => listRevisions(dataDir));
  app.delete('/api/revisions/:id', async (request) => {
    await deleteRevision(dataDir, (request.params as { id: string }).id);
    return { ok: true };
  });
  /** Changes what is on screen, never the draft. */
  app.put('/api/active', async (request) => {
    await activate(dataDir, z.object({ revisionId: z.uuid() }).parse(request.body).revisionId);
    return { ok: true };
  });

  /** What the Player should be showing. */
  app.get('/api/active', async () => ({ manifest: await readActive(dataDir) }));

  return app;
}
