import { copyFile, cp, mkdir, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import { z } from 'zod';
import { checkEditorDocument, EditorDocumentError } from '@billboard/editor-document';
import { SLIDE_CSP } from '@billboard/renderer';
import { playbackSchema, projectSchema, slideContentSchema, type Draft, type Session } from '@billboard/schema';
import { exportBundle, importBundle } from './bundle.ts';
import { InputError } from './errors.ts';
import { MB, withUpload, writeAtomic } from './files.ts';
import { checkImage, MAX_IMAGE_BYTES, storeImage } from './images.ts';
import { BUNDLE_LIMITS } from './limits.ts';
import { activate, deleteRevision, draftIsPublished, listRevisions, publish, readActive } from './revisions.ts';
import { ScreenSync } from './sync.ts';
import { deleteTemplate, listTemplates, saveTemplate } from './templates.ts';
import { checkVideo, MAX_VIDEO_BYTES, storeVideo } from './videos.ts';

declare module 'fastify' {
  interface FastifyRequest {
    /** The folder this request may use. Set before any presentation route runs. */
    dataDir: string;
    /** How many bytes this request may add to that folder. */
    room: number;
  }
}

const publishSchema = z.object({ project: projectSchema, slides: z.array(slideContentSchema) });
const REVISION_FILE = /^(?:manifest\.json|project\.json|(?:slides|assets|fonts)\/[\w-]+\.\w+)$/;

export interface WebOptions { studioDir: string; playerDir: string; allowedHosts: string[] }

/** Creates a data folder for one presentation, or brings an older one up to date. */
export async function prepareDataDir(dataDir: string, sampleDir: string): Promise<void> {
  await mkdir(path.join(dataDir, 'assets'), { recursive: true });
  await mkdir(path.join(dataDir, 'revisions'), { recursive: true });
  // Left behind if the power went out during an import.
  await rm(path.join(dataDir, 'tmp'), { recursive: true, force: true });
  // Added to older data folders too, as the built-in templates use the placeholder picture.
  await cp(path.join(sampleDir, 'assets'), path.join(dataDir, 'assets'), { recursive: true, force: false });
  const projectFile = path.join(dataDir, 'project.json');
  if (!existsSync(projectFile)) await cp(path.join(sampleDir, 'project.json'), projectFile);
}

/** Slides, as Studio sends them. */
export const MAX_JSON_BYTES = 10 * MB;

/** Enough for the largest import on a slow line. Without a limit, a stalled upload would keep its place and its disk space forever. */
const REQUEST_MS = 60 * 60_000;

/** What the local and the central service have in common: errors, uploads, and the web apps. */
export async function buildBase({ fontsDir, web, trustProxy = false, bodyLimit = MAX_JSON_BYTES }: { fontsDir: string; web?: WebOptions; trustProxy?: boolean | string; bodyLimit?: number }) {
  const app = Fastify({ bodyLimit, trustProxy, requestTimeout: REQUEST_MS });
  app.setErrorHandler((error: Error & { statusCode?: number }, _request, reply) => {
    if (error instanceof z.ZodError) return reply.code(400).send({ error: 'Invalid data.', issues: error.issues });
    if (error instanceof EditorDocumentError) return reply.code(400).send({ error: error.message });
    const status = error.statusCode ?? 500;
    if (status === 413) return reply.code(413).send({ error: 'That file is too large.' });
    const unexpected = status >= 500 && !(error instanceof InputError);
    if (unexpected) console.error(error);
    return reply.code(status).send({ error: unexpected ? 'Something went wrong in the local API.' : error.message });
  });
  app.addHook('onSend', async (request, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    // Another website must not show Studio inside its own page, and trick people into clicking there.
    reply.header('x-frame-options', 'SAMEORIGIN');
    reply.header('referrer-policy', 'same-origin');
    if (request.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
  });
  app.addContentTypeParser(/^image\//, { parseAs: 'buffer' }, (_request, body, done) => done(null, body));
  // Passed on as a stream, so large files never sit in memory.
  app.addContentTypeParser(/^(?:video\/|application\/zip$)/, (_request, payload, done) => done(null, payload));

  if (web) {
    // A website could otherwise point its own name at this machine and use the API through the
    // visitor's browser.
    const hosts = new Set(['localhost', '127.0.0.1', '[::1]', ...web.allowedHosts]);
    app.addHook('onRequest', async (request, reply) => {
      if (!hosts.has(request.host.replace(/:\d+$/, ''))) return reply.code(403).send({ error: 'This address is not allowed.' });
    });
  }

  app.addHook('onRequest', async (request) => {
    // Another website must not be able to act through the browser of someone who can use this one.
    const { origin } = request.headers;
    if (origin && !['GET', 'HEAD'].includes(request.method) && URL.parse(origin)?.host !== request.host) throw new InputError('This request came from another website.', 403);
  });

  app.decorateRequest('dataDir', '');
  app.decorateRequest('room', Infinity);

  // Slides run without an origin of their own, so browsers treat their fonts as cross-origin.
  // This also applies to every `sendFile`, so it must never match anything but fonts.
  const setHeaders = (reply: { header(name: string, value: string): unknown }, file: string) => {
    if (file.endsWith('.woff2')) reply.header('access-control-allow-origin', '*');
  };
  await app.register(fastifyStatic, { root: path.resolve(fontsDir), prefix: '/fonts/', setHeaders });
  if (web) {
    await app.register(fastifyStatic, { root: path.resolve(web.playerDir), prefix: '/player/', decorateReply: false });
    await app.register(fastifyStatic, { root: path.resolve(web.studioDir), prefix: '/', decorateReply: false });
    app.get('/player', (_request, reply) => reply.redirect('/player/'));
  }
  return app;
}

export const sendStored = (reply: FastifyReply, folder: string, name: string) =>
  reply.header('cache-control', 'private, no-cache').sendFile(name, path.resolve(folder), { cacheControl: false });

/** The stored files of one presentation, as slides use them. */
export function addFileRoutes(app: FastifyInstance): void {
  app.get('/assets/:name', (request, reply) => {
    const { name } = request.params as { name: string };
    if (!/^[\w-]+\.\w+$/.test(name)) throw new InputError('Not found.', 404);
    return sendStored(reply, path.join(request.dataDir, 'assets'), name);
  });

  app.get('/revisions/:id/*', (request, reply) => {
    const { id, '*': name } = request.params as { id: string; '*': string };
    if (!z.uuid().safeParse(id).success || !REVISION_FILE.test(name)) throw new InputError('Not found.', 404);
    // Slides are untrusted, so they stay harmless even when opened directly.
    if (name.endsWith('.html')) reply.header('content-security-policy', `sandbox; ${SLIDE_CSP}`);
    return sendStored(reply, path.join(request.dataDir, 'revisions'), `${id}/${name}`);
  });
}

/**
 * Everything about one presentation. The routes only know `request.dataDir`, so whoever sets it
 * decides what a request can reach.
 */
export function addPresentationRoutes(app: FastifyInstance, fontsDir: string, beforeChangingScreen: () => void = () => {}): void {
  const projectFile = (request: FastifyRequest) => path.join(request.dataDir, 'project.json');

  addFileRoutes(app);

  app.get('/api/project', async (request) => projectSchema.parse(JSON.parse(await readFile(projectFile(request), 'utf8'))));

  app.put('/api/project', async (request) => {
    const project = projectSchema.parse(request.body);
    // Studio could not open a draft that fails this, so it must never replace one that works.
    checkEditorDocument(project);
    await writeAtomic(projectFile(request), JSON.stringify(project, null, 2));
    return project;
  });

  app.get('/api/draft', async (request): Promise<Draft> => ({ published: await draftIsPublished(request.dataDir) }));

  app.post('/api/assets', { bodyLimit: MAX_IMAGE_BYTES }, async (request) => {
    if (!Buffer.isBuffer(request.body)) throw new InputError('Send an image file.');
    return { src: await storeImage(request.dataDir, request.body, await checkImage(request.body)) };
  });

  app.post('/api/videos', { bodyLimit: MAX_VIDEO_BYTES }, async (request) => {
    if (!(request.body instanceof Readable)) throw new InputError('Send a video file.');
    return withUpload(request.dataDir, request.body, MAX_VIDEO_BYTES, async (file) => ({ src: await storeVideo(request.dataDir, file, await checkVideo(file)) }));
  });

  app.get('/api/templates', (request) => listTemplates(request.dataDir));
  app.post('/api/templates', (request) => saveTemplate(request.dataDir, request.body));
  app.delete('/api/templates/:id', async (request) => {
    await deleteTemplate(request.dataDir, (request.params as { id: string }).id);
    return { ok: true };
  });

  app.post('/api/publish', async (request) => {
    const { project, slides } = publishSchema.parse(request.body);
    beforeChangingScreen();
    return publish(request.dataDir, fontsDir, project, slides, { room: request.room });
  });

  app.get('/api/export', async (request, reply) => {
    const manifest = await readActive(request.dataDir);
    if (!manifest) throw new InputError('Publish the presentation before exporting it.');
    const { name, stream } = exportBundle(request.dataDir, manifest);
    return reply.type('application/zip').header('content-disposition', `attachment; filename="${name}"`).send(stream);
  });

  /** Replaces the draft, never what is playing. The old draft is kept in `backups/`. */
  app.post('/api/import', { bodyLimit: BUNDLE_LIMITS.bytes }, async (request) => {
    if (!(request.body instanceof Readable)) throw new InputError('Send a ZIP file.');
    const project = await withUpload(request.dataDir, request.body, BUNDLE_LIMITS.bytes, (file) => importBundle(request.dataDir, file, request.room));
    const backups = path.join(request.dataDir, 'backups');
    await mkdir(backups, { recursive: true });
    await copyFile(projectFile(request), path.join(backups, `project-${new Date().toISOString().replaceAll(':', '-')}.json`));
    await writeAtomic(projectFile(request), JSON.stringify(project, null, 2));
    return project;
  });

  app.get('/api/revisions', (request) => listRevisions(request.dataDir));
  app.delete('/api/revisions/:id', async (request) => {
    await deleteRevision(request.dataDir, (request.params as { id: string }).id);
    return { ok: true };
  });
  /** Changes what is on screen, never the draft. */
  app.put('/api/active', async (request) => {
    beforeChangingScreen();
    await activate(request.dataDir, z.object({ revisionId: z.uuid() }).parse(request.body).revisionId);
    return { ok: true };
  });
}

export interface AppOptions {
  dataDir: string;
  /** Copied into the data folder on first launch. */
  sampleDir: string;
  fontsDir: string;
  /** Serves the built apps on the same port. Left out in development, where Vite does this. */
  web?: WebOptions;
  /** The central service this screen follows. Without one, it works entirely on its own. */
  server?: string;
  /** Links the screen to the account that prepared it, instead of a code. */
  setupKey?: string;
}

/** The local service. It has no login, so it must only listen on this machine. */
export async function buildApp({ dataDir, sampleDir, fontsDir, web, server, setupKey }: AppOptions) {
  await prepareDataDir(dataDir, sampleDir);
  const sync = server ? await ScreenSync.open(dataDir, server, setupKey) : null;
  const app = await buildBase({ fontsDir, web });
  /** When the Player on this machine last reported. The kiosk's watchdog reads it to notice a frozen browser. */
  let playerLastSeenMs: number | null = null;
  app.get('/api/health', async () => ({ ok: true, playerLastSeenMs }));
  app.addHook('onRequest', async (request) => void (request.dataDir = dataDir));
  addPresentationRoutes(app, fontsDir, () => {
    if (sync?.paired) throw new InputError(`This screen follows ${sync.host}. Publish there instead.`, 409);
  });
  app.get('/api/session', async (): Promise<Session> => ({ mode: 'local', managedBy: sync?.paired ? sync.host : null }));
  /** What the Player should be showing. */
  app.get('/api/active', async () => ({ manifest: await readActive(dataDir), pairing: sync?.unlinked ? { ...sync.unlinked, host: sync.host } : null }));
  /** From the Player on the screen itself, every few seconds. */
  app.post('/api/playback', { bodyLimit: 10_000 }, async (request) => {
    const playback = playbackSchema.parse(request.body);
    playerLastSeenMs = Date.now();
    sync?.playerReported(playback);
    return { ok: true };
  });
  app.addHook('onClose', () => sync?.stop());
  return Object.assign(app, { sync });
}
