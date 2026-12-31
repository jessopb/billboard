import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { checkInReplySchema, checkInSchema, type Device, type Screens, type Session, type Usage } from '@billboard/schema';
import { Accounts, PairingCodes, RateLimit, TryLimit, type User, viewKey, visitorOf } from './accounts.ts';
import { addAdminRoutes } from './adminRoutes.ts';
import { addFileRoutes, addPresentationRoutes, buildBase, MAX_JSON_BYTES, prepareDataDir, sendStored, type WebOptions } from './app.ts';
import { exportBundle } from './bundle.ts';
import { Allowance, DiskSpace, Turns } from './allowance.ts';
import { removeUnused } from './cleanup.ts';
import { addDownloadRoutes } from './downloads.ts';
import { InputError } from './errors.ts';
import { MB, usedBytes } from './files.ts';
import { BUNDLE_LIMITS } from './limits.ts';
import { readActive } from './revisions.ts';
import { addSitePages } from './sitePages.ts';

/** Screens check in every 10 seconds; this allows for a few missed ones. */
const ONLINE_MS = 45_000;
/** Studio sends one thing at a time; this leaves room for a second window. */
const AT_ONCE = 4;
/** Enough for everything except slides and files, which only customers can send. */
const SMALL_BODY = 10_000;
const COOKIE = 'billboard_session';

const loginSchema = z.object({ username: z.string().max(200), password: z.string().max(200) });
const changePasswordSchema = z.object({ current: z.string().max(200), next: z.string().max(200) });
const prepareDeviceSchema = z.object({ name: z.string().trim().min(1).max(60) });
const addDeviceSchema = z.object({ code: z.string().max(20), name: z.string().trim().min(1).max(60) });

declare module 'fastify' {
  interface FastifyRequest {
    /** Whose slides and screens this request is about. */
    customerId: string;
    /** Keeps this request's turn until the job is done, even when the sender hangs up. */
    whileWorking: (<T>(job: () => Promise<T>) => Promise<T>) | null;
  }
}

export interface CentralOptions {
  dataDir: string;
  sampleDir: string;
  fontsDir: string;
  web?: WebOptions;
  /** The public front page. Needs `web`. */
  siteDir?: string;
  /** Where that page sends people who want to buy. */
  contactEmail?: string;
  /** The kiosk software to offer, if the build signed any. */
  downloadsDir?: string;
  /** Turn off when every screen is prepared with a setup key. Unknown devices then get nothing. */
  pairingCodes?: boolean;
  /** Free disk space to keep. Without it, one customer could stop the service for all of them. */
  reserveBytes?: number;
}

/** What can take up a lot of space. Saving a draft is small, and must not fail. */
const STORES_FILES = new Set(['/api/assets', '/api/videos', '/api/templates', '/api/publish', '/api/import']);

const sessionToken = (request: FastifyRequest) => new RegExp(`(?:^|; *)${COOKIE}=([\\w-]+)`).exec(request.headers.cookie ?? '')?.[1] ?? '';
const deviceToken = (request: FastifyRequest) => {
  const token = /^Bearer ([\w-]{43})$/.exec(request.headers.authorization ?? '')?.[1];
  if (!token) throw new InputError('This is for screens only.', 401);
  return token;
};

/** The central service: the same Studio for several customers, plus the screens that follow them. */
export async function buildCentralApp({ dataDir, sampleDir, fontsDir, web, siteDir, contactEmail, downloadsDir, pairingCodes = true, reserveBytes = 2048 * MB }: CentralOptions) {
  const accounts = new Accounts(dataDir);
  for (const { id } of accounts.customers()) await prepareDataDir(accounts.dataDirOf(id), sampleDir);
  const codes = new PairingCodes();
  const allowance = new Allowance();
  const disk = new DiskSpace(dataDir, reserveBytes);
  const turns = new Turns(AT_ONCE);
  // Enough for a store's worth of new screens behind one address.
  const unknownScreens = new RateLimit(120);
  const [perName, perAddress] = [new TryLimit(10), new TryLimit(100)];

  // Behind a reverse proxy on the same machine or private network, use the visitor's real address.
  const app = await buildBase({ fontsDir, web, trustProxy: 'loopback, linklocal, uniquelocal', bodyLimit: SMALL_BODY });
  app.addHook('onClose', () => accounts.close());
  if (web && siteDir) await addSitePages(app, { siteDir, studioDir: web.studioDir, contactEmail });
  app.get('/api/health', async () => ({ ok: true }));
  const installer = downloadsDir ? await addDownloadRoutes(app, downloadsDir) : false;
  app.decorateRequest('customerId', '');
  app.decorateRequest('whileWorking', null);
  app.addHook('onRequest', async (request) => {
    // Another website must not be able to act for someone who is signed in here.
    const { origin } = request.headers;
    if (origin && !['GET', 'HEAD'].includes(request.method) && URL.parse(origin)?.host !== request.host) throw new InputError('This request came from another website.', 403);
  });

  // Secure cookies need HTTPS, which only a local try-out does without.
  const cookie = (request: FastifyRequest, value: string, maxAge: number) =>
    `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${['localhost', '127.0.0.1'].includes(request.hostname) ? '' : '; Secure'}`;

  const filesBase = (request: FastifyRequest) => `/view/${viewKey(sessionToken(request))}/`;
  app.get('/api/session', async (request): Promise<Session> => {
    const user = accounts.session(sessionToken(request));
    return { mode: 'central', username: user?.username ?? null, admin: user?.admin ?? false, mustChange: user?.mustChange ?? false, filesBase: user?.customerId ? filesBase(request) : null };
  });

  // Slides are locked down, so browsers don't send the login cookie for their pictures and fonts.
  // This address works instead of the cookie, for reading files only, until the session ends.
  await app.register(async (scope) => {
    scope.addHook('onRequest', async (request) => {
      const customerId = accounts.customerOfView((request.params as { key: string }).key);
      if (!customerId) throw new InputError('Not found.', 404);
      request.dataDir = accounts.dataDirOf(customerId);
    });
    addFileRoutes(scope);
    scope.get('/fonts/:name', (request, reply) => sendStored(reply, fontsDir, (request.params as { name: string }).name));
  }, { prefix: '/view/:key' });

  app.post('/api/login', async (request, reply) => {
    const { username, password } = loginSchema.parse(request.body);
    const visitor = visitorOf(request.ip);
    const name = `${visitor} ${username.trim().toLowerCase()}`;
    perName.check(name);
    perAddress.check(visitor);
    // Counted before checking, so many tries at once can't slip through.
    perName.failed(name);
    perAddress.failed(visitor);
    const session = await accounts.signIn(username, password);
    if (!session) throw new InputError('That username and password do not match.', 401);
    perName.succeeded(name);
    return reply.header('set-cookie', cookie(request, session.token, 30 * 24 * 60 * 60)).send({ username: session.user.username });
  });

  app.post('/api/logout', async (request, reply) => {
    accounts.signOut(sessionToken(request));
    return reply.header('set-cookie', cookie(request, '', 0)).send({ ok: true });
  });

  app.post('/api/password', async (request) => {
    const { current, next } = changePasswordSchema.parse(request.body);
    const user = accounts.session(sessionToken(request));
    if (!user) throw new InputError('Sign in first.', 401);
    const key = `password ${user.id}`;
    perName.check(key);
    perName.failed(key);
    if (!(await accounts.changeOwnPassword(sessionToken(request), current, next))) throw new InputError('The current password is not right.');
    perName.succeeded(key);
    return { ok: true };
  });

  /** Whoever is using this, once they have a password of their own. */
  const signedIn = (request: FastifyRequest): User => {
    const user = accounts.session(sessionToken(request));
    if (!user) throw new InputError('Sign in first.', 401);
    if (user.mustChange) throw new InputError('Choose a new password first.', 403);
    return user;
  };

  /** A customer's screens, and how they are doing. */
  const screensOf = async (customerId: string): Promise<Device[]> => {
    const active = (await readActive(accounts.dataDirOf(customerId)))?.revisionId ?? null;
    return accounts.devices(customerId).map(({ id, name, lastSeenAt, setupUntil, revisionId, playing, error }) => ({
      id,
      name,
      online: lastSeenAt !== null && Date.now() - lastSeenAt < ONLINE_MS,
      lastSeenAt: lastSeenAt === null ? null : new Date(lastSeenAt).toISOString(),
      setupUntil: setupUntil === null ? null : new Date(setupUntil).toISOString(),
      current: active === null || revisionId === active,
      playing: active === null || playing === active ? 'current' : playing ? 'other' : 'nothing',
      error,
    }));
  };

  const prepare = (folder: string) => prepareDataDir(folder, sampleDir);
  await app.register(async (scope) => addAdminRoutes(scope, { accounts, signedIn, screensOf, prepare }), { prefix: '/api/admin' });

  // Everything in here needs a customer's login, and only ever sees that customer's folder.
  await app.register(async (scope) => {
    scope.addHook('onRequest', async (request, reply) => {
      const user = signedIn(request);
      if (!user.customerId) throw new InputError('This login manages the service. It has no slides or screens.', 403);
      request.customerId = user.customerId;
      request.dataDir = accounts.dataDirOf(user.customerId);
      // Before anything is received, as that is what takes memory.
      if (request.method === 'POST' || request.method === 'PUT') {
        const finish = turns.take(user.customerId);
        let [answered, working] = [false, false];
        const check = () => void (answered && !working && finish());
        // Someone who hangs up must not get another turn while their file is still being checked.
        request.whileWorking = async (job) => {
          working = true;
          try {
            return await job();
          } finally {
            working = false;
            check();
          }
        };
        reply.raw.once('close', () => {
          answered = true;
          check();
        });
      }
    });
    scope.addHook('onRoute', (route) => {
      route.bodyLimit ??= MAX_JSON_BYTES;
    });
    // Runs around whatever stores files, so its space is held until it is done, however that ends.
    scope.addHook('onRoute', (route) => {
      if (route.method !== 'POST' || !STORES_FILES.has(route.url)) return;
      const store = route.handler as (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;
      // How much a presentation adds only shows once its files are known.
      const unknown = ['/api/publish', '/api/import'].includes(route.url);
      route.handler = (request, reply) => request.whileWorking!(async () => {
        const size = Buffer.isBuffer(request.body) ? request.body.length : Number(request.headers['content-length'] ?? route.bodyLimit);
        // The most it can add to the disk: an import unpacks, and publishing copies what is here already.
        const most = route.url === '/api/import' ? size + BUNDLE_LIMITS.bytes : route.url === '/api/publish' ? size + Math.min(BUNDLE_LIMITS.bytes, await usedBytes(request.dataDir)) : size;
        const { maxBytes } = accounts.customer(request.customerId);
        return disk.use(most, () => allowance.use(request.customerId, request.dataDir, maxBytes, unknown ? null : size, (room) => {
          request.room = room;
          return store(request, reply);
        }));
      });
    });
    // Receiving something can take a while, and the customer may have been paused meanwhile.
    scope.addHook('preHandler', async (request) => void signedIn(request));
    addPresentationRoutes(scope, fontsDir);
    scope.get('/api/active', async (request) => ({ manifest: await readActive(request.dataDir), filesBase: filesBase(request) }));

    scope.get('/api/devices', async (request): Promise<Screens> => ({ screens: await screensOf(request.customerId), codes: pairingCodes, installer }));
    const usageOf = async (request: FastifyRequest): Promise<Usage> => {
      const { plan, maxScreens, maxBytes } = accounts.customer(request.customerId);
      return { plan, maxScreens, maxBytes, screens: accounts.screenCount(request.customerId), bytes: await usedBytes(request.dataDir) };
    };
    scope.get('/api/usage', usageOf);
    scope.post('/api/cleanup', async (request) => {
      await removeUnused(request.dataDir);
      return usageOf(request);
    });
    scope.post('/api/devices/prepare', async (request) => ({ setupKey: accounts.prepareDevice(request.customerId, prepareDeviceSchema.parse(request.body).name) }));
    scope.post('/api/devices', async (request) => {
      const { code, name } = addDeviceSchema.parse(request.body);
      const key = `code ${request.customerId}`;
      perName.check(key);
      const screen = codes.claim(code);
      if (!screen) {
        perName.failed(key);
        throw new InputError('No screen is showing that code. Check it and try again.');
      }
      accounts.addDevice(request.customerId, name, screen);
      return { ok: true };
    });
    scope.delete('/api/devices/:id', async (request) => {
      accounts.removeDevice(request.customerId, z.uuid().parse((request.params as { id: string }).id));
      return { ok: true };
    });
  });

  // For screens, which have a key of their own instead of a login.
  app.post('/api/device/check-in', async (request): Promise<z.infer<typeof checkInReplySchema>> => {
    const token = deviceToken(request);
    const { revisionId, playing, error, setupKey } = checkInSchema.parse(request.body);
    let device = accounts.deviceByToken(token);
    if (!device) {
      const visitor = visitorOf(request.ip);
      unknownScreens.count(visitor);
      device = setupKey ? accounts.useSetupKey(setupKey, token) : null;
      if (!device) return { paired: false, code: pairingCodes ? codes.codeFor(token, visitor) : null };
    }
    accounts.checkedIn(device.id, revisionId, playing, error);
    // Nothing new while the customer is paused: the screen keeps playing what it has.
    if (!accounts.isActive(device.customerId)) return { paired: true, revisionId: null };
    return { paired: true, revisionId: (await readActive(accounts.dataDirOf(device.customerId)))?.revisionId ?? null };
  });

  app.get('/api/device/revisions/:id', async (request, reply) => {
    const device = accounts.deviceByToken(deviceToken(request));
    if (!device) throw new InputError('This screen has not been added.', 401);
    if (!accounts.isActive(device.customerId)) throw new InputError('This customer is not active.', 403);
    const folder = accounts.dataDirOf(device.customerId);
    const manifest = await readActive(folder);
    if (manifest?.revisionId !== (request.params as { id: string }).id) throw new InputError('That version is no longer published.', 404);
    return reply.type('application/zip').send(exportBundle(folder, manifest).stream);
  });

  return Object.assign(app, {
    accounts,
    createCustomer: (username: string, password: string) => accounts.createCustomer(username, password, prepare),
  });
}
