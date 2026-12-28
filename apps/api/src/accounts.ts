import { createHash, randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { InputError } from './errors.ts';

const MAX_DEVICES = 200;
const SETUP_MS = 90 * 24 * 60 * 60_000;
const SESSION_MS = 30 * 24 * 60 * 60_000;
const COST: ScryptOptions = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const MIN_PASSWORD = 10;

export interface Account { id: string; username: string }
export interface DeviceRow {
  id: string;
  accountId: string;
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
    // In one transaction, as a command may open a new database at the same time as the service.
    this.#transaction(() => {
      this.#db.exec(`
        CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS sessions (
          token TEXT PRIMARY KEY, view TEXT NOT NULL UNIQUE, account TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE, expires INTEGER NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS devices (
          id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE, name TEXT NOT NULL,
          token TEXT NOT NULL UNIQUE, last_seen INTEGER, revision TEXT, error TEXT) STRICT;
      `);
      // Later changes to the tables, each applied once. A prepared screen has a setup key and no token yet.
      const { user_version: version } = this.#db.prepare('PRAGMA user_version').get() as { user_version: number };
      if (version < 1) {
        this.#db.exec(`
          CREATE TABLE devices_new (
            id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE, name TEXT NOT NULL,
            token TEXT UNIQUE, setup TEXT UNIQUE, setup_until INTEGER, last_seen INTEGER, revision TEXT, error TEXT) STRICT;
          INSERT INTO devices_new (id, account, name, token, last_seen, revision, error)
            SELECT id, account, name, token, last_seen, revision, error FROM devices;
          DROP TABLE devices;
          ALTER TABLE devices_new RENAME TO devices;
          PRAGMA user_version = 1;
        `);
      }
      // What the screen's Player says it is showing, next to what the screen has downloaded.
      if (version < 2) this.#db.exec('ALTER TABLE devices ADD COLUMN playing TEXT; PRAGMA user_version = 2;');
    });
  }

  /** Everything `job` changes happens, or none of it. */
  #transaction(job: () => void): void {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      job();
      this.#db.exec('COMMIT');
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  close(): void {
    this.#db.close();
  }

  dataDirOf(accountId: string): string {
    return path.join(this.#dataDir, 'accounts', accountId);
  }

  list(): Account[] {
    return this.#db.prepare('SELECT id, username FROM accounts ORDER BY username').all() as unknown as Account[];
  }

  async #newAccount(name: string, password: string): Promise<{ account: Account; hash: string }> {
    const account = { id: randomUUID(), username: name.trim().toLowerCase() };
    if (!/^[a-z0-9][a-z0-9._@+-]{1,79}$/.test(account.username)) throw new InputError('Use 2 to 80 letters, digits or . _ @ + - for the username.');
    return { account, hash: await hashPassword(password) };
  }

  /**
   * Creates an account only if there are none at all, and returns null otherwise. `prepare` fills
   * its folder first, so an account never exists without its files, and a failed try can be repeated.
   */
  async createFirst(name: string, password: string, prepare: (dataDir: string) => Promise<void>): Promise<Account | null> {
    if (this.list().length) return null;
    const { account, hash } = await this.#newAccount(name, password);
    const folder = this.dataDirOf(account.id);
    let created = false;
    try {
      await prepare(folder);
      // One statement, so two tries at once can't both find an empty table.
      const { changes } = this.#db.prepare('INSERT INTO accounts (id, username, password) SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM accounts)').run(account.id, account.username, hash);
      created = changes === 1;
    } finally {
      if (!created) await rm(folder, { recursive: true, force: true });
    }
    return created ? account : null;
  }

  async create(name: string, password: string): Promise<Account> {
    const { account, hash } = await this.#newAccount(name, password);
    if (this.list().some(({ username }) => username === account.username)) throw new InputError(`"${account.username}" already exists.`);
    this.#db.prepare('INSERT INTO accounts (id, username, password) VALUES (?, ?, ?)').run(account.id, account.username, hash);
    return account;
  }

  /** Also signs the account out everywhere. */
  async setPassword(username: string, password: string): Promise<void> {
    const hash = await hashPassword(password);
    this.#transaction(() => {
      const row = this.#db.prepare('UPDATE accounts SET password = ? WHERE username = ? RETURNING id').get(hash, username.trim().toLowerCase());
      if (!row) throw new InputError(`There is no account called "${username}".`);
      this.#db.prepare('DELETE FROM sessions WHERE account = ?').run(row.id as string);
    });
  }

  /** Returns a new session's token, or null when the name or password is wrong. */
  async signIn(username: string, password: string): Promise<{ account: Account; token: string } | null> {
    const row = this.#db.prepare('SELECT id, username, password FROM accounts WHERE username = ?').get(username.trim().toLowerCase()) as (Account & { password: string }) | undefined;
    const [salt, key] = (row?.password ?? (await this.#decoy)).split('.').map((part) => Buffer.from(part, 'base64'));
    if (!timingSafeEqual(await this.#passwords.run(() => derive(password, salt!)), key!) || !row) return null;
    const token = randomBytes(32).toString('base64url');
    this.#db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
    // Checking takes a moment. If the password was changed meanwhile, the old one no longer counts.
    const { changes } = this.#db
      .prepare('INSERT INTO sessions (token, view, account, expires) SELECT ?, ?, id, ? FROM accounts WHERE id = ? AND password = ?')
      .run(hashToken(token), hashToken(viewKey(token)), Date.now() + SESSION_MS, row.id, row.password);
    if (!changes) return null;
    return { account: { id: row.id, username: row.username }, token };
  }

  session(token: string): Account | null {
    const row = this.#db
      .prepare('SELECT a.id, a.username FROM sessions s JOIN accounts a ON a.id = s.account WHERE s.token = ? AND s.expires > ?')
      .get(hashToken(token), Date.now());
    return (row as unknown as Account | undefined) ?? null;
  }

  /** The account whose files a view key may read. The key ends with its session. */
  accountOfView(key: string): string | null {
    const row = this.#db.prepare('SELECT account FROM sessions WHERE view = ? AND expires > ?').get(hashToken(key), Date.now());
    return (row?.account as string | undefined) ?? null;
  }

  signOut(token: string): void {
    this.#db.prepare('DELETE FROM sessions WHERE token = ?').run(hashToken(token));
  }

  devices(accountId: string): DeviceRow[] {
    return this.#db
      .prepare('SELECT id, account AS accountId, name, last_seen AS lastSeenAt, setup_until AS setupUntil, revision AS revisionId, playing, error FROM devices WHERE account = ? ORDER BY name')
      .all(accountId) as unknown as DeviceRow[];
  }

  deviceByToken(token: string): { id: string; accountId: string } | null {
    const row = this.#db.prepare('SELECT id, account AS accountId FROM devices WHERE token = ?').get(hashToken(token));
    return (row as unknown as { id: string; accountId: string } | undefined) ?? null;
  }

  #checkRoom(accountId: string): void {
    if (this.devices(accountId).length >= MAX_DEVICES) throw new InputError(`An account can have up to ${MAX_DEVICES} screens.`);
  }

  /** Adds a screen before it exists. Returns the key that links it, which is shown once and works once. */
  prepareDevice(accountId: string, name: string): string {
    this.#checkRoom(accountId);
    const setupKey = randomBytes(24).toString('base64url');
    this.#db.prepare('INSERT INTO devices (id, account, name, setup, setup_until) VALUES (?, ?, ?, ?, ?)').run(randomUUID(), accountId, name, hashToken(setupKey), Date.now() + SETUP_MS);
    return setupKey;
  }

  /** Links a screen to the account that prepared it. One statement, so a key can't be used twice. */
  useSetupKey(setupKey: string, token: string): { id: string; accountId: string } | null {
    const row = this.#db
      .prepare('UPDATE devices SET token = ?, setup = NULL, setup_until = NULL WHERE setup = ? AND setup_until > ? RETURNING id, account AS accountId')
      .get(hashToken(token), hashToken(setupKey), Date.now());
    return (row as unknown as { id: string; accountId: string } | undefined) ?? null;
  }

  addDevice(accountId: string, name: string, tokenHash: string): void {
    this.#checkRoom(accountId);
    this.#db.prepare('INSERT INTO devices (id, account, name, token) VALUES (?, ?, ?, ?)').run(randomUUID(), accountId, name, tokenHash);
  }

  /** Its key stops working at once. */
  removeDevice(accountId: string, id: string): void {
    this.#db.prepare('DELETE FROM devices WHERE id = ? AND account = ?').run(id, accountId);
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
