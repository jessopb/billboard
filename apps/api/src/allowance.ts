import { InputError } from './errors.ts';
import { freeBytes, MB, usedBytes } from './files.ts';

/**
 * Hands out space that is measured on the disk, also when several files arrive at once: each one
 * holds its space from before it is received until it is stored.
 */
class Holds {
  #held = new Map<string, number>();
  /** Everything ever released. Shows what finished while the space was being measured. */
  #released = new Map<string, number>();

  /** Holds `need` bytes while `job` runs, or all that is left when that is null. */
  async use<T>(key: string, measure: () => Promise<number>, need: number | null, refuse: (left: number) => void, job: (held: number) => Promise<T>): Promise<T> {
    const of = (map: Map<string, number>) => map.get(key) ?? 0;
    const before = of(this.#released);
    const left = Math.max(0, await measure());
    const others = of(this.#held) + of(this.#released) - before;
    // From here to where it is held nothing else can run, so two can't get the same space.
    if ((need ?? 1) > left) refuse(left);
    if (need === null ? others > 0 : need > left - others) throw new InputError('Something else is still being stored. Try again when it is done.', 409);
    const hold = need ?? left;
    this.#held.set(key, of(this.#held) + hold);
    try {
      return await job(hold);
    } finally {
      this.#held.set(key, of(this.#held) - hold);
      this.#released.set(key, of(this.#released) + hold);
    }
  }
}

/** Keeps customers within the space they have. */
export class Allowance {
  #holds = new Holds();

  /** `need` is null when only the job can tell how much it needs. The job gets how much it may add. */
  async use<T>(customerId: string, dataDir: string, maxBytes: number | null, need: number | null, job: (room: number) => Promise<T>): Promise<T> {
    if (maxBytes === null) return job(Infinity);
    return this.#holds.use(customerId, async () => maxBytes - (await usedBytes(dataDir)), need, (left) => checkRoom(need ?? 1, left), job);
  }
}

/** Keeps some of the disk free, whoever is storing files, so the service itself can always go on. */
export class DiskSpace {
  #holds = new Holds();
  #folder: string;
  #reserve: number;
  constructor(folder: string, reserve: number) {
    this.#folder = folder;
    this.#reserve = reserve;
  }

  async use<T>(need: number, job: () => Promise<T>): Promise<T> {
    const refuse = () => {
      console.warn(`Refused to store files: the server needs ${Math.round((need + this.#reserve) / MB)} MB of free space for this.`);
      throw new InputError('The server is almost out of space, so this was not stored. Tell the person who runs it.', 507);
    };
    return this.#holds.use('disk', async () => (await freeBytes(this.#folder)) - this.#reserve, need, refuse, job);
  }
}

/** Lets each customer send only so many things at once, as each one takes memory until it is dealt with. */
export class Turns {
  #busy = new Map<string, number>();
  #max: number;
  constructor(max: number) {
    this.#max = max;
  }

  /** Returns what to call when it is done. Calling that again does nothing. */
  take(key: string): () => void {
    const busy = this.#busy.get(key) ?? 0;
    if (busy >= this.#max) throw new InputError('Too much is being sent at once. Wait for it to finish and try again.', 429);
    this.#busy.set(key, busy + 1);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const left = this.#busy.get(key)! - 1;
      if (left) this.#busy.set(key, left);
      else this.#busy.delete(key);
    };
  }
}

const inMB = (bytes: number) => `${(Math.ceil((bytes / MB) * 10) / 10).toLocaleString('en')} MB`;

/** Refuses something that takes more space than there is left. */
export function checkRoom(bytes: number, room: number): void {
  if (bytes > room) throw new InputError(`There is not enough storage left: this needs ${inMB(bytes)}, and ${inMB(room)} is free. Free up space under File > Storage, or ask for a larger plan.`, 507);
}
