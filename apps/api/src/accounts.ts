import { createHash, randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { chmodSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { InputError } from './errors.ts';

const MAX_DEVICES = 200;
const SETUP_MS = 90 * 24 * 60 * 60_000;
const SESSION_MS = 30 * 24 * 60 * 60_000;
const COST: ScryptOptions = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const MIN_PASSWORD = 10;

/** Which tables the database has. Older ones are brought up to date when it is opened. */
const VERSION = 3;

/** Someone who signs in: an administrator of the service, or a customer's own login. */
export interface User { id: string; username: string; admin: boolean; customerId: string | null }
/** Whoever the slides, files and screens belong to. The ID is also the name of its folder. */
export interface Customer { id: string; name: string }
export interface LogEntry { at: number; actor: string; action: string; username: string }
type UserRow = Omit<User, 'admin'> & { admin: number };
const USER = 'u.id, u.username, u.admin, u.customer AS customerId';
const toUser = (row: UserRow): User => ({ ...row, admin: row.admin === 1 });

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
      this.#db.exec(`PRAGMA user_version = ${VERSION}`);
    });
  }

  #version(): number {
    return (this.#db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  }

  /** Before changing the tables of a database in use, so the previous version can still be put back. */
  #keepCopy(): void {
    const version = this.#version();
    if (version >= VERSION || !this.#db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'accounts'").get()) return;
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

  customers(): Customer[] {
    return this.#db.prepare('SELECT id, name FROM customers ORDER BY name').all() as unknown as Customer[];
  }

  /** Who did what to whose login, newest first. */
  log(): LogEntry[] {
    return this.#db.prepare('SELECT at, actor, action, username FROM log ORDER BY rowid DESC LIMIT 100').all() as unknown as LogEntry[];
  }

  #record(action: string, username: string): void {
    this.#db.prepare('INSERT INTO log (at, actor, action, username) VALUES (?, ?, ?, ?)').run(Date.now(), 'command line', action, username);
  }

  /** Checks the name and password, and hashes the password. */
  async #newLogin(name: string, password: string): Promise<{ id: string; username: string; hash: string }> {
    const username = name.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._@+-]{1,79}$/.test(username)) throw new InputError('Use 2 to 80 letters, digits or . _ @ + - for the username.');
    return { id: randomUUID(), username, hash: await hashPassword(password) };
  }

  #insertUser({ id, username, hash }: { id: string; username: string; hash: string }, customerId: string | null): User {
    if (this.#db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) throw new InputError(`"${username}" already exists.`);
    const admin = customerId === null;
    this.#db.prepare('INSERT INTO users (id, username, password, admin, customer) VALUES (?, ?, ?, ?, ?)').run(id, username, hash, Number(admin), customerId);
    this.#record(admin ? 'added administrator' : 'added customer', username);
    return { id, username, admin, customerId };
  }

  /**
   * Adds a customer with one login. `prepare` fills the folder first, so a customer never exists
   * without its files, and a failed try can be repeated.
   */
  async createCustomer(name: string, password: string, prepare: (dataDir: string) => Promise<void>): Promise<User & { customerId: string }> {
    const login = await this.#newLogin(name, password);
    const customerId = randomUUID();
    const folder = this.dataDirOf(customerId);
    try {
      await prepare(folder);
      return this.#transaction(() => {
        this.#db.prepare('INSERT INTO customers (id, name) VALUES (?, ?)').run(customerId, login.username);
        return { ...this.#insertUser(login, customerId), customerId };
      });
    } catch (error) {
      await rm(folder, { recursive: true, force: true });
      throw error;
    }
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
      this.#record('removed administrator', username);
    });
  }

  /** Also signs that person out everywhere. */
  async setPassword(name: string, password: string): Promise<void> {
    const username = name.trim().toLowerCase();
    const hash = await hashPassword(password);
    this.#transaction(() => {
      const row = this.#db.prepare('UPDATE users SET password = ? WHERE username = ? RETURNING id').get(hash, username);
      if (!row) throw new InputError(`There is no login called "${username}".`);
      this.#db.prepare('DELETE FROM sessions WHERE user = ?').run(row.id as string);
      this.#record('changed password', username);
    });
  }

  /** Returns a new session's token, or null when the name or password is wrong. */
  async signIn(username: string, password: string): Promise<{ user: User; token: string } | null> {
    const row = this.#db.prepare(`SELECT ${USER}, password FROM users u WHERE username = ?`).get(username.trim().toLowerCase()) as (UserRow & { password: string }) | undefined;
    const [salt, key] = (row?.password ?? (await this.#decoy)).split('.').map((part) => Buffer.from(part, 'base64'));
    if (!timingSafeEqual(await this.#passwords.run(() => derive(password, salt!)), key!) || !row) return null;
    const token = randomBytes(32).toString('base64url');
    this.#db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
    // Checking takes a moment. If the password was changed meanwhile, the old one no longer counts.
    const { changes } = this.#db
      .prepare('INSERT INTO sessions (token, view, user, expires) SELECT ?, ?, id, ? FROM users WHERE id = ? AND password = ?')
      .run(hashToken(token), hashToken(viewKey(token)), Date.now() + SESSION_MS, row.id, row.password);
    if (!changes) return null;
    const { password: _, ...user } = row;
    return { user: toUser(user), token };
  }

  session(token: string): User | null {
    const row = this.#db
      .prepare(`SELECT ${USER} FROM sessions s JOIN users u ON u.id = s.user WHERE s.token = ? AND s.expires > ?`)
      .get(hashToken(token), Date.now()) as unknown as UserRow | undefined;
    return row ? toUser(row) : null;
  }

  /** The customer whose files a view key may read. The key ends with its session. */
  customerOfView(key: string): string | null {
    const row = this.#db.prepare('SELECT u.customer FROM sessions s JOIN users u ON u.id = s.user WHERE s.view = ? AND s.expires > ?').get(hashToken(key), Date.now());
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
    if (this.devices(customerId).length >= MAX_DEVICES) throw new InputError(`You can have up to ${MAX_DEVICES} screens.`);
  }

  /** Adds a screen before it exists. Returns the key that links it, which is shown once and works once. */
  prepareDevice(customerId: string, name: string): string {
    this.#checkRoom(customerId);
    const setupKey = randomBytes(24).toString('base64url');
    this.#db.prepare('INSERT INTO devices (id, customer, name, setup, setup_until) VALUES (?, ?, ?, ?, ?)').run(randomUUID(), customerId, name, hashToken(setupKey), Date.now() + SETUP_MS);
    return setupKey;
  }

  /** Links a screen to the customer that prepared it. One statement, so a key can't be used twice. */
  useSetupKey(setupKey: string, token: string): { id: string; customerId: string } | null {
    const row = this.#db
      .prepare('UPDATE devices SET token = ?, setup = NULL, setup_until = NULL WHERE setup = ? AND setup_until > ? RETURNING id, customer AS customerId')
      .get(hashToken(token), hashToken(setupKey), Date.now());
    return (row as unknown as { id: string; customerId: string } | undefined) ?? null;
  }

  addDevice(customerId: string, name: string, tokenHash: string): void {
    this.#checkRoom(customerId);
    this.#db.prepare('INSERT INTO devices (id, customer, name, token) VALUES (?, ?, ?, ?)').run(randomUUID(), customerId, name, tokenHash);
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
    const letters = Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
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
