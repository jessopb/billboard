import path from 'node:path';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { checkInReplySchema, checkInSchema, type Device, type Screens, type Session } from '@billboard/schema';
import { type Account, Accounts, PairingCodes, RateLimit, TryLimit, viewKey, visitorOf } from './accounts.ts';
import { addFileRoutes, addPresentationRoutes, buildBase, prepareDataDir, sendStored, type WebOptions } from './app.ts';
import { exportBundle } from './bundle.ts';
import { InputError } from './errors.ts';
import { readActive } from './revisions.ts';

/** Screens check in every 10 seconds; this allows for a few missed ones. */
const ONLINE_MS = 45_000;
const COOKIE = 'billboard_session';

const loginSchema = z.object({ username: z.string().max(200), password: z.string().max(200) });
const prepareDeviceSchema = z.object({ name: z.string().trim().min(1).max(60) });
const addDeviceSchema = z.object({ code: z.string().max(20), name: z.string().trim().min(1).max(60) });

declare module 'fastify' {
  interface FastifyRequest {
    account: Account | null;
  }
}

export interface CentralOptions {
  dataDir: string;
  sampleDir: string;
  fontsDir: string;
  web?: WebOptions;
  /** Turn off when every screen is prepared with a setup key. Unknown devices then get nothing. */
  pairingCodes?: boolean;
}

const sessionToken = (request: FastifyRequest) => new RegExp(`(?:^|; *)${COOKIE}=([\\w-]+)`).exec(request.headers.cookie ?? '')?.[1] ?? '';
const deviceToken = (request: FastifyRequest) => {
  const token = /^Bearer ([\w-]{43})$/.exec(request.headers.authorization ?? '')?.[1];
  if (!token) throw new InputError('This is for screens only.', 401);
  return token;
};

/** The central service: the same Studio for several accounts, plus the screens that follow them. */
export async function buildCentralApp({ dataDir, sampleDir, fontsDir, web, pairingCodes = true }: CentralOptions) {
  const accounts = new Accounts(dataDir);
  for (const { id } of accounts.list()) await prepareDataDir(accounts.dataDirOf(id), sampleDir);
  const codes = new PairingCodes();
  // Enough for a store's worth of new screens behind one address.
  const unknownScreens = new RateLimit(120);
  const [perName, perAddress] = [new TryLimit(10), new TryLimit(100)];

  // Behind a reverse proxy on the same machine or private network, use the visitor's real address.
  const app = await buildBase({ fontsDir, web, trustProxy: 'loopback, linklocal, uniquelocal' });
  app.addHook('onClose', () => accounts.close());
  app.decorateRequest('account', null);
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
    const username = accounts.session(sessionToken(request))?.username ?? null;
    return { mode: 'central', username, filesBase: username && filesBase(request) };
  });

  // Slides are locked down, so browsers don't send the login cookie for their pictures and fonts.
  // This address works instead of the cookie, for reading files only, until the session ends.
  await app.register(async (scope) => {
    scope.addHook('onRequest', async (request) => {
      const account = accounts.accountOfView((request.params as { key: string }).key);
      if (!account) throw new InputError('Not found.', 404);
      request.dataDir = accounts.dataDirOf(account);
    });
    addFileRoutes(scope);
    scope.get('/fonts/:name', (request, reply) => sendStored(reply, fontsDir, (request.params as { name: string }).name));
  }, { prefix: '/view/:key' });

  app.post('/api/login', { bodyLimit: 10_000 }, async (request, reply) => {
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
    return reply.header('set-cookie', cookie(request, session.token, 30 * 24 * 60 * 60)).send({ username: session.account.username });
  });

  app.post('/api/logout', async (request, reply) => {
    accounts.signOut(sessionToken(request));
    return reply.header('set-cookie', cookie(request, '', 0)).send({ ok: true });
  });

  // Everything in here needs an account, and only ever sees that account's folder.
  await app.register(async (scope) => {
    scope.addHook('onRequest', async (request) => {
      request.account = accounts.session(sessionToken(request));
      if (!request.account) throw new InputError('Sign in first.', 401);
      request.dataDir = accounts.dataDirOf(request.account.id);
    });
    addPresentationRoutes(scope, fontsDir);
    scope.get('/api/active', async (request) => ({ manifest: await readActive(request.dataDir), filesBase: filesBase(request) }));

    scope.get('/api/devices', async (request): Promise<Screens> => {
      const active = (await readActive(request.dataDir))?.revisionId ?? null;
      const screens = accounts.devices(request.account!.id).map(({ id, name, lastSeenAt, setupUntil, revisionId, playing, error }): Device => ({
        id,
        name,
        online: lastSeenAt !== null && Date.now() - lastSeenAt < ONLINE_MS,
        lastSeenAt: lastSeenAt === null ? null : new Date(lastSeenAt).toISOString(),
        setupUntil: setupUntil === null ? null : new Date(setupUntil).toISOString(),
        current: active === null || revisionId === active,
        playing: active === null || playing === active ? 'current' : playing ? 'other' : 'nothing',
        error,
      }));
      return { screens, codes: pairingCodes };
    });
    scope.post('/api/devices/prepare', async (request) => ({ setupKey: accounts.prepareDevice(request.account!.id, prepareDeviceSchema.parse(request.body).name) }));
    scope.post('/api/devices', async (request) => {
      const { code, name } = addDeviceSchema.parse(request.body);
      const key = `code ${request.account!.id}`;
      perName.check(key);
      const screen = codes.claim(code);
      if (!screen) {
        perName.failed(key);
        throw new InputError('No screen is showing that code. Check it and try again.');
      }
      accounts.addDevice(request.account!.id, name, screen);
      return { ok: true };
    });
    scope.delete('/api/devices/:id', async (request) => {
      accounts.removeDevice(request.account!.id, z.uuid().parse((request.params as { id: string }).id));
      return { ok: true };
    });
  });

  // For screens, which have a key of their own instead of a login.
  app.post('/api/device/check-in', { bodyLimit: 10_000 }, async (request): Promise<z.infer<typeof checkInReplySchema>> => {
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
    return { paired: true, revisionId: (await readActive(accounts.dataDirOf(device.accountId)))?.revisionId ?? null };
  });

  app.get('/api/device/revisions/:id', async (request, reply) => {
    const device = accounts.deviceByToken(deviceToken(request));
    if (!device) throw new InputError('This screen is not part of an account.', 401);
    const folder = accounts.dataDirOf(device.accountId);
    const manifest = await readActive(folder);
    if (manifest?.revisionId !== (request.params as { id: string }).id) throw new InputError('That version is no longer published.', 404);
    return reply.type('application/zip').send(exportBundle(folder, manifest).stream);
  });

  return Object.assign(app, {
    accounts,
    async createAccount(username: string, password: string) {
      const account = await accounts.create(username, password);
      await prepareDataDir(accounts.dataDirOf(account.id), path.resolve(sampleDir));
      return account;
    },
  });
}
