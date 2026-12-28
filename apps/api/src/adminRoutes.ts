import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { customerPlanSchema, customerStatusSchema, type Customer, type CustomerDetails, type Device, type NewLogin } from '@billboard/schema';
import type { Accounts, CustomerRow, User } from './accounts.ts';
import { InputError } from './errors.ts';
import { usedBytes } from './files.ts';

const SIZE_FOR_MS = 60_000;

const nameSchema = z.string().trim().min(1).max(80);
const newCustomerSchema = z.object({ name: nameSchema, username: z.string().max(200) });
const changesSchema = customerPlanSchema.partial().extend({ name: nameSchema.optional(), status: customerStatusSchema.optional(), notes: z.string().trim().max(2000).optional() });
const resetSchema = z.object({ username: z.string().max(200) });

const iso = (time: number | null) => (time === null ? null : new Date(time).toISOString());

interface Options {
  accounts: Accounts;
  signedIn(request: FastifyRequest): User;
  screensOf(customerId: string): Promise<Device[]>;
  prepare(dataDir: string): Promise<void>;
}

/** Managing customers. Nothing here reads slides or files, or hands out a way to: only sizes and states. */
export function addAdminRoutes(app: FastifyInstance, { accounts, signedIn, screensOf, prepare }: Options): void {
  const sizes = new Map<string, { bytes: number; at: number }>();
  /** Counting many files takes a moment, so it is done at most once a minute. */
  async function bytesOf(id: string): Promise<number> {
    const known = sizes.get(id);
    if (known && Date.now() - known.at < SIZE_FOR_MS) return known.bytes;
    const bytes = await usedBytes(accounts.dataDirOf(id));
    sizes.set(id, { bytes, at: Date.now() });
    return bytes;
  }

  const usersOf = (id: string) => accounts.list().filter(({ customerId }) => customerId === id);
  async function describe({ id, name, status, plan, maxScreens, maxBytes, renewsOn }: CustomerRow, screens: Device[]): Promise<Customer> {
    const times = usersOf(id).map(({ lastSignInAt }) => lastSignInAt ?? 0);
    return { id, name, status, plan, maxScreens, maxBytes, renewsOn, screens: screens.length, online: screens.filter(({ online }) => online).length, bytes: await bytesOf(id), lastSignInAt: iso(Math.max(0, ...times) || null) };
  }
  const find = (request: FastifyRequest) => accounts.customer((request.params as { id: string }).id);

  app.addHook('onRequest', async (request) => {
    if (!signedIn(request).admin) throw new InputError('This is for administrators only.', 403);
  });

  app.get('/customers', async (): Promise<Customer[]> => Promise.all(accounts.customers().map(async (customer) => describe(customer, await screensOf(customer.id)))));

  app.get('/customers/:id', async (request): Promise<CustomerDetails> => {
    const customer = find(request);
    const screens = await screensOf(customer.id);
    return {
      ...(await describe(customer, screens)),
      notes: customer.notes,
      devices: screens,
      users: usersOf(customer.id).map(({ username, lastSignInAt, mustChange }) => ({ username, lastSignInAt: iso(lastSignInAt), mustChange })),
      log: accounts.log(customer.id).map(({ at, actor, action, username }) => ({ at: iso(at)!, actor, action, username })),
    };
  });

  app.post('/customers', async (request): Promise<NewLogin> => {
    const { name, username } = newCustomerSchema.parse(request.body);
    return accounts.addCustomer(name, username, prepare, signedIn(request).username);
  });

  app.put('/customers/:id', async (request) => {
    accounts.changeCustomer(find(request).id, changesSchema.parse(request.body), signedIn(request).username);
    return { ok: true };
  });

  app.post('/customers/:id/password', async (request): Promise<NewLogin> => {
    const { username } = resetSchema.parse(request.body);
    // Never an administrator's, or someone else's than the customer being looked at.
    if (!usersOf(find(request).id).some((user) => user.username === username)) throw new InputError('This customer has no such login.', 404);
    return accounts.resetPassword(username, signedIn(request).username);
  });
}
