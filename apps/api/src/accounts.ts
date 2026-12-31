import { createHash, randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { chmodSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { CustomerPlan, CustomerStatus, NewLogin } from '@billboard/schema';
import { InputError } from './errors.ts';

const MAX_DEVICES = 200;
const SETUP_MS = 90 * 24 * 60 * 60_000;
const SESSION_MS = 30 * 24 * 60 * 60_000;
const COST: ScryptOptions = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const MIN_PASSWORD = 10;

/** Which tables the database has. Older ones are brought up to date when it is opened. */
const VERSION = 5;

/** Someone who signs in: an administrator of the service, or a customer's own login. */
export interface User {
  id: string;
  username: string;
  admin: boolean;
  customerId: string | null;
  /** Got a password from an administrator, and has to choose their own before anything else. */
  mustChange: boolean;
  lastSignInAt: number | null;
}
/** Whoever the slides, files and screens belong to. The ID is also the name of its folder. */
export interface CustomerRow extends CustomerPlan { id: string; name: string; status: CustomerStatus; notes: string }
/** `username` is the login it was about, or the customer's name. */
export interface LogEntry { at: number; actor: string; action: string; username: string }
type UserRow = Omit<User, 'admin' | 'mustChange'> & { admin: number; mustChange: number };
const USER = 'u.id, u.username, u.admin, u.customer AS customerId, u.must_change AS mustChange, u.last_sign_in AS lastSignInAt';
const toUser = (row: UserRow): User => ({ ...row, admin: row.admin === 1, mustChange: row.mustChange === 1 });
const describePlan = ({ plan, maxScreens, maxBytes, renewsOn }: CustomerPlan) =>
  [plan || 'no name', `screens: ${maxScreens ?? 'no limit'}`, `storage: ${maxBytes === null ? 'no limit' : `${maxBytes / 1024 / 1024} MB`}`, `renews: ${renewsOn ?? 'not set'}`].join(', ');
const COMMAND_LINE = 'command line';
const PAUSED = 'This account is not active. Contact the person who runs this service.';
/** For SQL about a user `u`: administrators, and customers whose service is not paused. */
const MAY_SIGN_IN = "(u.customer IS NULL OR EXISTS (SELECT 1 FROM customers c WHERE c.id = u.customer AND c.status = 'active'))";

export interface DeviceRow {
  id: string;
  customerId: string;
  name: string;
  lastSeenAt: number | null;
  setupUntil: number | null;
  revisionId: string | null;
  playing: string | null;
  error: string | null;
}

/** Secrets that are already random only need a fast hash. */
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Lets slides read files without being able to work out the session it belongs to. */
export const viewKey = (token: string) => createHash('sha256').update(`view ${token}`).digest('base64url');

const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) => scrypt(password.normalize('NFKC'), salt, 32, COST, (error, key) => (error ? reject(error) : resolve(key))));

async function hashPassword(password: string): Promise<string> {
  if (password.length < MIN_PASSWORD || password.length > 200) throw new InputError(`Use a password of ${MIN_PASSWORD} to 200 characters.`);
  const salt = randomBytes(16);
  return `${salt.toString('base64')}.${(await derive(password, salt)).toString('base64')}`;
}

/**
 * Runs a few slow jobs at once, lets some wait, and turns the rest away. Checking passwords is slow
 * on purpose, so without this a flood of sign-ins would hold up everything else.
 */
export class Queue {
  #running = 0;
  #waiting: (() => void)[] = [];
  #atOnce: number;
  #maxWaiting: number;
  constructor(atOnce: number, maxWaiting: number) {
    this.#atOnce = atOnce;
    this.#maxWaiting = maxWaiting;
  }

  async run<T>(job: () => Promise<T>): Promise<T> {
    if (this.#running >= this.#atOnce) {
      if (this.#waiting.length >= this.#maxWaiting) throw new InputError('Too many people are signing in right now. Try again in a moment.', 429);
      // The job that finishes hands its place over.
      await new Promise<void>((resolve) => this.#waiting.push(resolve));
    } else this.#running += 1;
    try {
      return await job();
    } finally {
      const next = this.#waiting.shift();
      if (next) next();
      else this.#running -= 1;
    }
  }
}

/** Accounts, sign-ins and screens of the central service. Presentations are files, one folder per account. */
export class Accounts {
  #db: DatabaseSync;
  #dataDir: string;
  /** Compared against for unknown names, so they take as long as known ones. */
  #passwords = new Queue(2, 20);
  #decoy = hashPassword(randomBytes(16).toString('hex'));

  constructor(dataDir: string) {
    this.#dataDir = dataDir;
    mkdirSync(dataDir, { recursive: true });
    this.#db = new DatabaseSync(path.join(dataDir, 'central.db'), { timeout: 5000 });
    // It holds password hashes. The files SQLite puts next to it get the same permissions.
    chmodSync(path.join(dataDir, 'central.db'), 0o600);
    this.#db.exec('PRAGMA journal_mode = WAL');
    this.#keepCopy();
    // In one transaction, as a command may open a new database at the same time as the service.
    this.#transaction(() => {
      const version = this.#version();
      if (version > VERSION) throw new Error('This data was saved by a newer version of Billboard. Install that version, or restore a backup from before it.');
      // Later changes to the tables, each applied once. A prepared screen has a setup key and no token yet.
      if (version < 1) {
        this.#db.exec(`
          CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL) STRICT;
          CREATE TABLE IF NOT EXISTS sessions (
            token TEXT PRIMARY KEY, view TEXT NOT NULL UNIQUE, account TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE, expires INTEGER NOT NULL) STRICT;
          CREATE TABLE IF NOT EXISTS devices (
            id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE, name TEXT NOT NULL,
            token TEXT NOT NULL UNIQUE, last_seen INTEGER, revision TEXT, error TEXT) STRICT;
          CREATE TABLE devices_new (
            id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE, name TEXT NOT NULL,
            token TEXT UNIQUE, setup TEXT UNIQUE, setup_until INTEGER, last_seen INTEGER, revision TEXT, error TEXT) STRICT;
          INSERT INTO devices_new (id, account, name, token, last_seen, revision, error)
            SELECT id, account, name, token, last_seen, revision, error FROM devices;
          DROP TABLE devices;
          ALTER TABLE devices_new RENAME TO devices;
        `);
      }
      // What the screen's Player says it is showing, next to what the screen has downloaded.
      if (version < 2) this.#db.exec('ALTER TABLE devices ADD COLUMN playing TEXT');
      // An account becomes a customer, who owns the slides and screens, and a user, who signs in.
      // The customer keeps the account's ID, so its folder stays where it is. Nobody becomes an
      // administrator. `accounts` goes last, as dropping it removes whatever still refers to it.
      if (version < 3) {
        this.#db.exec(`
          CREATE TABLE customers (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
          CREATE TABLE users (
            id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL,
            admin INTEGER NOT NULL, customer TEXT REFERENCES customers ON DELETE CASCADE,
            CHECK (admin = (customer IS NULL))) STRICT;
          CREATE TABLE user_sessions (
            token TEXT PRIMARY KEY, view TEXT NOT NULL UNIQUE, user TEXT NOT NULL REFERENCES users ON DELETE CASCADE, expires INTEGER NOT NULL) STRICT;
          CREATE TABLE customer_devices (
            id TEXT PRIMARY KEY, customer TEXT NOT NULL REFERENCES customers ON DELETE CASCADE, name TEXT NOT NULL,
            token TEXT UNIQUE, setup TEXT UNIQUE, setup_until INTEGER, last_seen INTEGER, revision TEXT, error TEXT, playing TEXT) STRICT;
          CREATE TABLE log (at INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, username TEXT NOT NULL) STRICT;
          INSERT INTO customers SELECT id, username FROM accounts;
          INSERT INTO users SELECT id, username, password, 0, id FROM accounts;
          INSERT INTO user_sessions SELECT token, view, account, expires FROM sessions;
          INSERT INTO customer_devices (id, customer, name, token, setup, setup_until, last_seen, revision, error, playing)
            SELECT id, account, name, token, setup, setup_until, last_seen, revision, error, playing FROM devices;
          DROP TABLE sessions;
          DROP TABLE devices;
          DROP TABLE accounts;
          ALTER TABLE user_sessions RENAME TO sessions;
          ALTER TABLE customer_devices RENAME TO devices;
        `);
      }
      if (version < 4) {
        this.#db.exec(`
          ALTER TABLE customers ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'cancelled'));
          ALTER TABLE users ADD COLUMN must_change INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE users ADD COLUMN last_sign_in INTEGER;
          ALTER TABLE log ADD COLUMN customer TEXT REFERENCES customers ON DELETE SET NULL;
        `);
      }
      // Without a number there is no limit, as before.
      if (version < 5) {
        this.#db.exec(`
          ALTER TABLE customers ADD COLUMN plan TEXT NOT NULL DEFAULT '';
          ALTER TABLE customers ADD COLUMN max_screens INTEGER;
          ALTER TABLE customers ADD COLUMN max_bytes INTEGER;
          ALTER TABLE customers ADD COLUMN renews_on TEXT;
          ALTER TABLE customers ADD COLUMN notes TEXT NOT NULL DEFAULT '';
        `);
      }
      this.#db.exec(`PRAGMA user_version = ${VERSION}`);
    });
  }

  #version(): number {
    return (this.#db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  }

  /** Before changing the tables of a database in use, so the previous version can still be put back. */
  #keepCopy(): void {
    const version = this.#version();
    if (version >= VERSION || !this.#db.prepare("SELECT 1 FROM sqlite_schema WHERE name IN ('accounts', 'users')").get()) return;
    const copy = path.join(this.#dataDir, `central-before-v${VERSION}.db`);
    const temporary = `${copy}.${randomUUID()}.tmp`;
    try {
      this.#db.prepare('VACUUM INTO ?').run(temporary);
      chmodSync(temporary, 0o600);
      // Another process may have changed the tables just now, and then made the right copy itself.
      const made = new DatabaseSync(temporary, { readOnly: true });
      const { user_version: copied } = made.prepare('PRAGMA user_version').get() as { user_version: number };
      made.close();
      if (copied === version) renameSync(temporary, copy);
    } finally {
      rmSync(temporary, { force: true });
    }
  }

  /** Everything `job` changes happens, or none of it. */
  #transaction<T>(job: () => T): T {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const result = job();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  close(): void {
    this.#db.close();
  }

  dataDirOf(customerId: string): string {
    return path.join(this.#dataDir, 'accounts', customerId);
  }

  list(): User[] {
    return (this.#db.prepare(`SELECT ${USER} FROM users u ORDER BY username`).all() as unknown as UserRow[]).map(toUser);
  }

  customers(): CustomerRow[] {
    return this.#db.prepare('SELECT id, name, status, plan, max_screens AS maxScreens, max_bytes AS maxBytes, renews_on AS renewsOn, notes FROM customers ORDER BY name COLLATE NOCASE').all() as unknown as CustomerRow[];
  }

  customer(id: string): CustomerRow {
    const customer = this.customers().find((row) => row.id === id);
    if (!customer) throw new InputError('There is no such customer.', 404);
    return customer;
  }

  /** Who did what to whom, newest first. Of everyone, or of one customer. */
  log(customerId: string | null = null): LogEntry[] {
    return this.#db.prepare('SELECT at, actor, action, username FROM log WHERE ?1 IS NULL OR customer = ?1 ORDER BY rowid DESC LIMIT 100').all(customerId) as unknown as LogEntry[];
  }

  #record(actor: string, action: string, username: string, customerId: string | null): void {
    this.#db.prepare('INSERT INTO log (at, actor, action, username, customer) VALUES (?, ?, ?, ?, ?)').run(Date.now(), actor, action, username, customerId);
  }

  /** Checks the name and password, and hashes the password. */
  async #newLogin(name: string, password: string): Promise<{ id: string; username: string; hash: string }> {
    const username = name.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._@+-]{1,79}$/.test(username)) throw new InputError('Use 2 to 80 letters, digits or . _ @ + - for the username.');
    return { id: randomUUID(), username, hash: await hashPassword(password) };
  }

  #insertUser({ id, username, hash }: { id: string; username: string; hash: string }, customerId: string | null, actor = COMMAND_LINE, mustChange = false): User {
    if (this.#db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) throw new InputError(`"${username}" already exists.`);
    const admin = customerId === null;
    this.#db.prepare('INSERT INTO users (id, username, password, admin, customer, must_change) VALUES (?, ?, ?, ?, ?, ?)').run(id, username, hash, Number(admin), customerId, Number(mustChange));
    this.#record(actor, admin ? 'added administrator' : 'added customer', username, customerId);
    return { id, username, admin, customerId, mustChange, lastSignInAt: null };
  }

  /**
   * Adds a customer with one login. `prepare` fills the folder first, so a customer never exists
   * without its files, and a failed try can be repeated.
   */
  async createCustomer(name: string, password: string, prepare: (dataDir: string) => Promise<void>, byAdmin?: { customerName: string; actor: string }): Promise<User & { customerId: string }> {
    const login = await this.#newLogin(name, password);
    const customerId = randomUUID();
    const folder = this.dataDirOf(customerId);
    try {
      await prepare(folder);
      return this.#transaction(() => {
        this.#db.prepare('INSERT INTO customers (id, name) VALUES (?, ?)').run(customerId, byAdmin?.customerName ?? login.username);
        return { ...this.#insertUser(login, customerId, byAdmin?.actor, Boolean(byAdmin)), customerId };
      });
    } catch (error) {
      await rm(folder, { recursive: true, force: true });
      throw error;
    }
  }

  /** Adds a customer with a password made up here, which only works for choosing another one. */
  async addCustomer(customerName: string, username: string, prepare: (dataDir: string) => Promise<void>, actor: string): Promise<NewLogin> {
    const password = temporaryPassword();
    const user = await this.createCustomer(username, password, prepare, { customerName, actor });
    return { username: user.username, password };
  }

  /** Pausing a customer signs everyone there out. Their files and screens stay as they are. */
  changeCustomer(id: string, { name, status, notes, ...plan }: Partial<Omit<CustomerRow, 'id'>>, actor: string): void {
    this.#transaction(() => {
      const before = this.customer(id);
      if (name !== undefined && name !== before.name) {
        this.#db.prepare('UPDATE customers SET name = ? WHERE id = ?').run(name, id);
        this.#record(actor, `renamed customer to ${name}`, before.name, id);
      }
      if (status !== undefined && status !== before.status) {
        this.#db.prepare('UPDATE customers SET status = ? WHERE id = ?').run(status, id);
        if (status !== 'active') this.#db.prepare('DELETE FROM sessions WHERE user IN (SELECT id FROM users WHERE customer = ?)').run(id);
        this.#record(actor, { active: 'reinstated customer', suspended: 'suspended customer', cancelled: 'cancelled customer' }[status], name ?? before.name, id);
      }
      const after: CustomerPlan = { plan: before.plan, maxScreens: before.maxScreens, maxBytes: before.maxBytes, renewsOn: before.renewsOn, ...plan };
      if (describePlan(after) !== describePlan(before)) {
        this.#db.prepare('UPDATE customers SET plan = ?, max_screens = ?, max_bytes = ?, renews_on = ? WHERE id = ?').run(after.plan, after.maxScreens, after.maxBytes, after.renewsOn, id);
        this.#record(actor, `changed plan to ${describePlan(after)}`, name ?? before.name, id);
      }
      if (notes !== undefined && notes !== before.notes) {
        this.#db.prepare('UPDATE customers SET notes = ? WHERE id = ?').run(notes, id);
        this.#record(actor, 'changed notes', name ?? before.name, id);
      }
    });
  }

  isActive(customerId: string): boolean {
    return Boolean(this.#db.prepare("SELECT 1 FROM customers WHERE id = ? AND status = 'active'").get(customerId));
  }

  /** Administrators manage the service. They have no slides or screens, and can't open anyone's. */
  async createAdmin(name: string, password: string): Promise<User> {
    const login = await this.#newLogin(name, password);
    return this.#transaction(() => this.#insertUser(login, null));
  }

  /** For installing: creates an administrator only if nobody has a login yet, and returns null otherwise. */
  async createFirstAdmin(name: string, password: string): Promise<User | null> {
    const empty = () => !this.#db.prepare('SELECT 1 FROM users').get();
    if (!empty()) return null;
    const login = await this.#newLogin(name, password);
    // Looked at again inside the transaction, so two tries at once can't both succeed.
    return this.#transaction(() => (empty() ? this.#insertUser(login, null) : null));
  }

  removeAdmin(name: string): void {
    const username = name.trim().toLowerCase();
    this.#transaction(() => {
      const admins = this.list().filter(({ admin }) => admin);
      if (!admins.some((user) => user.username === username)) throw new InputError(`There is no administrator called "${username}".`);
      if (admins.length === 1) throw new InputError(`"${username}" is the only administrator. Add another one first.`);
      this.#db.prepare('DELETE FROM users WHERE username = ?').run(username);
      this.#record(COMMAND_LINE, 'removed administrator', username, null);
    });
  }

  /** Also signs that person out everywhere. */
  async setPassword(name: string, password: string, actor = COMMAND_LINE, mustChange = false): Promise<void> {
    const username = name.trim().toLowerCase();
    const hash = await hashPassword(password);
    this.#transaction(() => {
      const row = this.#db.prepare('UPDATE users SET password = ?, must_change = ? WHERE username = ? RETURNING id, customer').get(hash, Number(mustChange), username);
      if (!row) throw new InputError(`There is no login called "${username}".`);
      this.#db.prepare('DELETE FROM sessions WHERE user = ?').run(row.id as string);
      this.#record(actor, mustChange ? 'reset password' : 'changed password', username, row.customer as string | null);
    });
  }

  /** Returns a password made up here, which only works for choosing another one. */
  async resetPassword(username: string, actor: string): Promise<NewLogin> {
    const password = temporaryPassword();
    await this.setPassword(username, password, actor, true);
    return { username, password };
  }

  /** Someone changing their own password. Signs them out everywhere else. Returns false when `current` is wrong. */
  async changeOwnPassword(token: string, current: string, next: string): Promise<boolean> {
    const user = this.session(token);
    const row = user && this.#db.prepare('SELECT password FROM users WHERE id = ?').get(user.id);
    if (!row || !(await this.#matches(current, row.password as string))) return false;
    if (current === next) throw new InputError('Choose a password that is different from the current one.');
    const hash = await this.#passwords.run(() => hashPassword(next));
    return this.#transaction(() => {
      // Someone may have reset it, or signed this person out, while it was being checked.
      const { changes } = this.#db.prepare('UPDATE users SET password = ?, must_change = 0 WHERE id = ? AND password = ? AND EXISTS (SELECT 1 FROM sessions WHERE token = ? AND user = users.id)').run(hash, user.id, row.password!, hashToken(token));
      if (!changes) return false;
      this.#db.prepare('DELETE FROM sessions WHERE user = ? AND token <> ?').run(user.id, hashToken(token));
      this.#record(user.username, 'changed own password', user.username, user.customerId);
      return true;
    });
  }

  async #matches(password: string, stored: string): Promise<boolean> {
    const [salt, key] = stored.split('.').map((part) => Buffer.from(part, 'base64'));
    return timingSafeEqual(await this.#passwords.run(() => derive(password, salt!)), key!);
  }

  /** Returns a new session's token, or null when the name or password is wrong. */
  async signIn(username: string, password: string): Promise<{ user: User; token: string } | null> {
    const row = this.#db.prepare(`SELECT ${USER}, password FROM users u WHERE username = ?`).get(username.trim().toLowerCase()) as (UserRow & { password: string }) | undefined;
    if (!(await this.#matches(password, row?.password ?? (await this.#decoy))) || !row) return null;
    // Only said to someone who knows the password.
    if (row.customerId && !this.isActive(row.customerId)) throw new InputError(PAUSED, 403);
    const token = randomBytes(32).toString('base64url');
    this.#db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
    // Checking takes a moment. If the password was changed meanwhile, or the customer paused, it no longer counts.
    const { changes } = this.#db
      .prepare('INSERT INTO sessions (token, view, user, expires) SELECT ?, ?, u.id, ? FROM users u WHERE u.id = ? AND u.password = ? AND ' + MAY_SIGN_IN)
      .run(hashToken(token), hashToken(viewKey(token)), Date.now() + SESSION_MS, row.id, row.password);
    if (!changes) return null;
    this.#db.prepare('UPDATE users SET last_sign_in = ? WHERE id = ?').run(Date.now(), row.id);
    const { password: _, ...user } = row;
    return { user: toUser(user), token };
  }

  session(token: string): User | null {
    const row = this.#db
      .prepare(`SELECT ${USER} FROM sessions s JOIN users u ON u.id = s.user WHERE s.token = ? AND s.expires > ? AND ${MAY_SIGN_IN}`)
      .get(hashToken(token), Date.now()) as unknown as UserRow | undefined;
    return row ? toUser(row) : null;
  }

  /** The customer whose files a view key may read. The key ends with its session. */
  customerOfView(key: string): string | null {
    const row = this.#db.prepare(`SELECT u.customer FROM sessions s JOIN users u ON u.id = s.user WHERE s.view = ? AND s.expires > ? AND u.must_change = 0 AND ${MAY_SIGN_IN}`).get(hashToken(key), Date.now());
    return (row?.customer as string | null | undefined) ?? null;
  }

  signOut(token: string): void {
    this.#db.prepare('DELETE FROM sessions WHERE token = ?').run(hashToken(token));
  }

  devices(customerId: string): DeviceRow[] {
    return this.#db
      .prepare('SELECT id, customer AS customerId, name, last_seen AS lastSeenAt, setup_until AS setupUntil, revision AS revisionId, playing, error FROM devices WHERE customer = ? ORDER BY name')
      .all(customerId) as unknown as DeviceRow[];
  }

  deviceByToken(token: string): { id: string; customerId: string } | null {
    const row = this.#db.prepare('SELECT id, customer AS customerId FROM devices WHERE token = ?').get(hashToken(token));
    return (row as unknown as { id: string; customerId: string } | undefined) ?? null;
  }

  #checkRoom(customerId: string): void {
    if (!this.isActive(customerId)) throw new InputError(PAUSED, 403);
    if (this.devices(customerId).length >= MAX_DEVICES) throw new InputError(`You can have up to ${MAX_DEVICES} screens.`);
    const { maxScreens } = this.customer(customerId);
    if (maxScreens !== null && this.screenCount(customerId) >= maxScreens) throw new InputError(`Your plan has room for ${maxScreens} ${maxScreens === 1 ? 'screen' : 'screens'}. Remove one first, or ask for a larger plan.`);
  }

  /** Prepared screens count too, until their setup key runs out. */
  screenCount(customerId: string): number {
    return this.devices(customerId).filter(({ setupUntil }) => setupUntil === null || setupUntil > Date.now()).length;
  }

  /** Adds a screen before it exists. Returns the key that links it, which is shown once and works once. */
  prepareDevice(customerId: string, name: string): string {
    const setupKey = randomBytes(24).toString('base64url');
    this.#transaction(() => {
      this.#checkRoom(customerId);
      this.#db.prepare('INSERT INTO devices (id, customer, name, setup, setup_until) VALUES (?, ?, ?, ?, ?)').run(randomUUID(), customerId, name, hashToken(setupKey), Date.now() + SETUP_MS);
    });
    return setupKey;
  }

  /** Links a screen to the customer that prepared it. One statement, so a key can't be used twice. */
  useSetupKey(setupKey: string, token: string): { id: string; customerId: string } | null {
    const row = this.#db
      .prepare("UPDATE devices SET token = ?, setup = NULL, setup_until = NULL WHERE setup = ? AND setup_until > ? AND customer IN (SELECT id FROM customers WHERE status = 'active') RETURNING id, customer AS customerId")
      .get(hashToken(token), hashToken(setupKey), Date.now());
    return (row as unknown as { id: string; customerId: string } | undefined) ?? null;
  }

  addDevice(customerId: string, name: string, tokenHash: string): void {
    this.#transaction(() => {
      this.#checkRoom(customerId);
      this.#db.prepare('INSERT INTO devices (id, customer, name, token) VALUES (?, ?, ?, ?)').run(randomUUID(), customerId, name, tokenHash);
    });
  }

  /** Its key stops working at once. */
  removeDevice(customerId: string, id: string): void {
    this.#db.prepare('DELETE FROM devices WHERE id = ? AND customer = ?').run(id, customerId);
  }

  checkedIn(id: string, revisionId: string | null, playing: string | null, error: string | null): void {
    this.#db.prepare('UPDATE devices SET last_seen = ?, revision = ?, playing = ?, error = ? WHERE id = ?').run(Date.now(), revisionId, playing, error, id);
  }
}

const CODE_MS = 15 * 60_000;
/** No look-alikes such as 0 and O. */
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const randomLetters = (count: number) => Array.from({ length: count }, () => LETTERS[randomInt(LETTERS.length)]).join('');
/** Easy to read out or type over. */
const temporaryPassword = () => Array.from({ length: 4 }, () => randomLetters(4)).join('-').toLowerCase();

/** Screens waiting to be added. Kept in memory: after a restart they simply get new codes. */
export class PairingCodes {
  #waiting = new Map<string, { code: string; from: string; expires: number }>();

  /** The same screen keeps its code until the code runs out. */
  codeFor(token: string, from: string): string {
    const now = Date.now();
    for (const [key, entry] of this.#waiting) if (entry.expires < now) this.#waiting.delete(key);
    const key = hashToken(token);
    const known = this.#waiting.get(key);
    if (known) return known.code;
    // Anyone can ask for a code, so one address can't use up all the memory.
    if (this.#waiting.size >= 2000 || [...this.#waiting.values()].filter((entry) => entry.from === from).length >= 50) {
      throw new InputError('Too many screens are waiting to be added. Try again later.', 429);
    }
    const letters = randomLetters(8);
    const code = `${letters.slice(0, 4)}-${letters.slice(4)}`;
    this.#waiting.set(key, { code, from, expires: now + CODE_MS });
    return code;
  }

  /** Returns the hash of the waiting screen's key. Each code works once. */
  claim(typed: string): string | null {
    const wanted = typed.toUpperCase().replace(/[^A-Z0-9]/g, '');
    for (const [key, entry] of this.#waiting) {
      if (entry.code.replace('-', '') !== wanted || entry.expires < Date.now()) continue;
      this.#waiting.delete(key);
      return key;
    }
    return null;
  }
}

/**
 * Who to count a visitor as. One connection has a whole IPv6 network (the first four groups) to
 * itself, so its addresses count as one.
 */
export function visitorOf(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped) return mapped;
  if (!ip.includes(':')) return ip;
  const [start = '', end] = ip.toLowerCase().split('%')[0]!.split('::');
  const [left, right] = [start, end ?? ''].map((part) => (part ? part.split(':') : []));
  const groups = end === undefined ? left! : [...left!, ...Array<string>(Math.max(0, 8 - left!.length - right!.length)).fill('0'), ...right!];
  return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

/** Allows so many requests per minute for each visitor. */
export class RateLimit {
  #counts = new Map<string, number>();
  #minute = 0;
  #max: number;
  constructor(max: number) {
    this.#max = max;
  }

  count(visitor: string): void {
    const minute = Math.floor(Date.now() / 60_000);
    if (minute !== this.#minute) {
      this.#minute = minute;
      this.#counts.clear();
    }
    const count = (this.#counts.get(visitor) ?? 0) + 1;
    this.#counts.set(visitor, count);
    if (count > this.#max) throw new InputError('Too many requests. Wait a minute and try again.', 429);
  }
}

/** Slows down guessing: a few tries per quarter of an hour, then a wait. */
export class TryLimit {
  #tries = new Map<string, { count: number; until: number }>();
  #max: number;
  constructor(max: number) {
    this.#max = max;
  }

  check(key: string): void {
    const now = Date.now();
    if (this.#tries.size > 10_000) for (const [name, entry] of this.#tries) if (entry.until < now) this.#tries.delete(name);
    const entry = this.#tries.get(key);
    if (entry && entry.until > now && entry.count >= this.#max) throw new InputError('Too many tries. Wait 15 minutes and try again.', 429);
  }
  failed(key: string): void {
    const entry = this.#tries.get(key);
    if (entry && entry.until > Date.now()) entry.count += 1;
    else this.#tries.set(key, { count: 1, until: Date.now() + 15 * 60_000 });
  }
  succeeded(key: string): void {
    this.#tries.delete(key);
  }
}
