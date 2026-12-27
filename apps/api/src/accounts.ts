import { createHash, randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { InputError } from './errors.ts';

const SESSION_MS = 30 * 24 * 60 * 60_000;
const COST: ScryptOptions = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const MIN_PASSWORD = 10;

export interface Account { id: string; username: string }
export interface DeviceRow {
  id: string;
  accountId: string;
  name: string;
  lastSeenAt: number | null;
  revisionId: string | null;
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

/** Accounts, sign-ins and screens of the central service. Presentations are files, one folder per account. */
export class Accounts {
  #db: DatabaseSync;
  #dataDir: string;
  /** Compared against for unknown names, so they take as long as known ones. */
  #decoy = hashPassword(randomBytes(16).toString('hex'));

  constructor(dataDir: string) {
    this.#dataDir = dataDir;
    mkdirSync(dataDir, { recursive: true });
    this.#db = new DatabaseSync(path.join(dataDir, 'central.db'), { timeout: 5000 });
    this.#db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY, view TEXT NOT NULL UNIQUE, account TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE, expires INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE, name TEXT NOT NULL,
        token TEXT NOT NULL UNIQUE, last_seen INTEGER, revision TEXT, error TEXT) STRICT;
    `);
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

  async create(name: string, password: string): Promise<Account> {
    const account = { id: randomUUID(), username: name.trim().toLowerCase() };
    if (!/^[a-z0-9][a-z0-9._@+-]{1,79}$/.test(account.username)) throw new InputError('Use 2 to 80 letters, digits or . _ @ + - for the username.');
    const hash = await hashPassword(password);
    if (this.list().some(({ username }) => username === account.username)) throw new InputError(`"${account.username}" already exists.`);
    this.#db.prepare('INSERT INTO accounts (id, username, password) VALUES (?, ?, ?)').run(account.id, account.username, hash);
    return account;
  }

  /** Also signs the account out everywhere. */
  async setPassword(username: string, password: string): Promise<void> {
    const hash = await hashPassword(password);
    const row = this.#db.prepare('UPDATE accounts SET password = ? WHERE username = ? RETURNING id').get(hash, username.trim().toLowerCase());
    if (!row) throw new InputError(`There is no account called "${username}".`);
    this.#db.prepare('DELETE FROM sessions WHERE account = ?').run(row.id as string);
  }

  /** Returns a new session's token, or null when the name or password is wrong. */
  async signIn(username: string, password: string): Promise<{ account: Account; token: string } | null> {
    const row = this.#db.prepare('SELECT id, username, password FROM accounts WHERE username = ?').get(username.trim().toLowerCase()) as (Account & { password: string }) | undefined;
    const [salt, key] = (row?.password ?? (await this.#decoy)).split('.').map((part) => Buffer.from(part, 'base64'));
    if (!timingSafeEqual(await derive(password, salt!), key!) || !row) return null;
    const token = randomBytes(32).toString('base64url');
    this.#db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
    this.#db.prepare('INSERT INTO sessions (token, view, account, expires) VALUES (?, ?, ?, ?)').run(hashToken(token), hashToken(viewKey(token)), row.id, Date.now() + SESSION_MS);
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
      .prepare('SELECT id, account AS accountId, name, last_seen AS lastSeenAt, revision AS revisionId, error FROM devices WHERE account = ? ORDER BY name')
      .all(accountId) as unknown as DeviceRow[];
  }

  deviceByToken(token: string): { id: string; accountId: string } | null {
    const row = this.#db.prepare('SELECT id, account AS accountId FROM devices WHERE token = ?').get(hashToken(token));
    return (row as unknown as { id: string; accountId: string } | undefined) ?? null;
  }

  addDevice(accountId: string, name: string, tokenHash: string): void {
    this.#db.prepare('INSERT INTO devices (id, account, name, token) VALUES (?, ?, ?, ?)').run(randomUUID(), accountId, name, tokenHash);
  }

  /** Its key stops working at once. */
  removeDevice(accountId: string, id: string): void {
    this.#db.prepare('DELETE FROM devices WHERE id = ? AND account = ?').run(id, accountId);
  }

  checkedIn(id: string, revisionId: string | null, error: string | null): void {
    this.#db.prepare('UPDATE devices SET last_seen = ?, revision = ?, error = ? WHERE id = ?').run(Date.now(), revisionId, error, id);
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
