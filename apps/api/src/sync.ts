import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { checkInReplySchema, type Playback } from '@billboard/schema';
import { z } from 'zod';
import { installBundle } from './bundle.ts';
import { withUpload, writeAtomic } from './files.ts';
import { BUNDLE_LIMITS } from './limits.ts';
import { activate, deleteRevision, readActive } from './revisions.ts';

const CHECK_EVERY_MS = 10_000;
const MAX_WAIT_MS = 5 * 60_000;
/** The Player reports every 3 seconds; this allows for a few missed ones. */
const PLAYER_SILENT_MS = 15_000;
/** The one on screen and the two before it. */
const KEEP_DOWNLOADS = 3;

const stateSchema = z.object({
  server: z.string(),
  /** This screen's own secret. It is not a person's password, and can be revoked in Studio. */
  token: z.string(),
  paired: z.boolean(),
  /** Versions that came from the server, oldest first. Only these are ever cleaned up. */
  downloaded: z.array(z.uuid()),
});

/**
 * Keeps this screen showing what its account has published. It only makes outgoing requests, and
 * whatever goes wrong here, the screen keeps playing what it has.
 */
export class ScreenSync {
  /** Shown on screen while the server doesn't know this one. The code is null when the server has those turned off. */
  unlinked: { code: string | null } | null = null;
  readonly host: string;
  #dataDir: string;
  #setupKey: string | undefined;
  #state: z.infer<typeof stateSchema>;
  #error: string | null = null;
  #failures = 0;
  #player: (Playback & { at: number }) | null = null;
  /** The version whose files were checked after the Player had trouble with it, so that happens once. */
  #checked: string | null = null;
  #timer: NodeJS.Timeout | undefined;
  #stopping = new AbortController();

  private constructor(dataDir: string, state: z.infer<typeof stateSchema>, setupKey?: string) {
    this.#setupKey = setupKey;
    this.#dataDir = dataDir;
    this.#state = state;
    this.host = new URL(state.server).host;
  }

  static async open(dataDir: string, address: string, setupKey?: string): Promise<ScreenSync> {
    const url = new URL(address);
    const local = ['localhost', '127.0.0.1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw new Error('The central server address must start with https://');
    const file = path.join(dataDir, 'device.json');
    const saved = await readFile(file, 'utf8').then((text) => stateSchema.parse(JSON.parse(text)), () => null);
    // A key is only ever sent to the server it was made for.
    if (saved?.server === url.origin) return new ScreenSync(dataDir, saved, setupKey);
    const sync = new ScreenSync(dataDir, { server: url.origin, token: randomBytes(32).toString('base64url'), paired: false, downloaded: saved?.downloaded ?? [] }, setupKey);
    await sync.#save({});
    return sync;
  }

  get paired(): boolean {
    return this.#state.paired;
  }

  playerReported(playback: Playback): void {
    this.#player = { ...playback, at: Date.now() };
    if (!playback.problem) this.#checked = null;
  }

  /** What the Player last said, or null when it has gone quiet. */
  get #playback(): Playback | null {
    return this.#player && Date.now() - this.#player.at < PLAYER_SILENT_MS ? this.#player : null;
  }

  start(): void {
    const loop = async () => {
      await this.check();
      if (this.#stopping.signal.aborted) return;
      this.#timer = setTimeout(loop, Math.min(CHECK_EVERY_MS * 2 ** this.#failures, MAX_WAIT_MS));
    };
    void loop();
  }

  stop(): void {
    this.#stopping.abort();
    clearTimeout(this.#timer);
  }

  /** Checks in once, and fetches a new version if there is one. Never throws. */
  async check(): Promise<void> {
    try {
      const wanted = await this.#checkIn();
      // The Player may find that a version has gone missing or bad on this screen's disk.
      const repair = this.#playback?.problem?.revisionId === wanted && this.#checked !== wanted;
      if (wanted && (repair || wanted !== (await this.#localRevisionId()))) {
        try {
          await this.#show(wanted);
          if (repair) this.#checked = wanted;
          this.#error = null;
        } catch (error) {
          this.#error = (error as Error).message.slice(0, 300);
        }
        // Lets the account see the result straight away.
        await this.#checkIn();
        if (this.#error) throw new Error(this.#error);
      }
      this.#error = null;
      this.#failures = 0;
    } catch (error) {
      if (this.#stopping.signal.aborted) return;
      this.#failures += 1;
      console.warn(`Could not follow ${this.host}:`, (error as Error).message);
    }
  }

  /** The version this screen has selected on its disk, which is not proof that it is playing. */
  async #localRevisionId(): Promise<string | null> {
    // A damaged local version must not stop a good one from arriving.
    return readActive(this.#dataDir).then((manifest) => manifest?.revisionId ?? null, () => null);
  }

  async #request(route: string, timeoutMs: number, init: RequestInit = {}): Promise<Response> {
    const response = await fetch(this.#state.server + route, {
      ...init,
      headers: { ...init.headers, authorization: `Bearer ${this.#state.token}` },
      redirect: 'error',
      signal: AbortSignal.any([this.#stopping.signal, AbortSignal.timeout(timeoutMs)]),
    });
    if (!response.ok) throw new Error(`The server answered ${response.status}.`);
    return response;
  }

  /** Returns the version this screen should show, if any. */
  async #checkIn(): Promise<string | null> {
    const { playing = null, problem = null } = this.#playback ?? {};
    const error = this.#error ?? problem?.message ?? null;
    const body = JSON.stringify({ revisionId: await this.#localRevisionId(), playing, error, setupKey: this.#state.paired ? undefined : this.#setupKey });
    const response = await this.#request('/api/device/check-in', 20_000, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    const reply = checkInReplySchema.parse(await response.json());
    this.unlinked = reply.paired ? null : { code: reply.code };
    if (reply.paired !== this.#state.paired) await this.#save({ paired: reply.paired });
    return reply.paired ? reply.revisionId : null;
  }

  async #show(revisionId: string): Promise<void> {
    try {
      // Already here after going back to an earlier version.
      await activate(this.#dataDir, revisionId);
    } catch {
      const response = await this.#request(`/api/device/revisions/${revisionId}`, 30 * 60_000);
      const body = Readable.fromWeb(response.body! as import('node:stream/web').ReadableStream);
      await withUpload(this.#dataDir, body, BUNDLE_LIMITS.bytes, (file) => installBundle(this.#dataDir, file, revisionId));
      await activate(this.#dataDir, revisionId);
    }
    const downloaded = [...this.#state.downloaded.filter((id) => id !== revisionId), revisionId];
    for (const old of downloaded.splice(0, Math.max(0, downloaded.length - KEEP_DOWNLOADS))) await deleteRevision(this.#dataDir, old);
    await this.#save({ downloaded });
  }

  async #save(changes: Partial<z.infer<typeof stateSchema>>): Promise<void> {
    this.#state = { ...this.#state, ...changes };
    await writeAtomic(path.join(this.#dataDir, 'device.json'), JSON.stringify(this.#state, null, 2), 0o600);
  }
}
