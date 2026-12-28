import { InputError } from './errors.ts';
import { usedBytes } from './files.ts';

/**
 * Keeps customers within the space they have, also when several files arrive at once: each one
 * holds its space from before it is received until it is stored.
 */
export class Allowance {
  #held = new Map<string, number>();
  /** Everything ever released. Shows what finished while the files were being counted. */
  #released = new Map<string, number>();

  /**
   * Holds `need` bytes while `job` runs, or all that is left when only the job can tell how much it
   * needs. The job gets how much it may add.
   */
  async use<T>(customerId: string, dataDir: string, maxBytes: number | null, need: number | null, job: (room: number) => Promise<T>): Promise<T> {
    if (maxBytes === null) return job(Infinity);
    const of = (map: Map<string, number>) => map.get(customerId) ?? 0;
    const before = of(this.#released);
    const left = Math.max(0, maxBytes - (await usedBytes(dataDir)));
    const others = of(this.#held) + of(this.#released) - before;
    // From here to where it is held nothing else can run, so two can't get the same space.
    checkRoom(need ?? 1, left);
    if (need === null ? others > 0 : need > left - others) throw new InputError('Something else is still being stored. Try again when it is done.', 409);
    const hold = need ?? left;
    this.#held.set(customerId, of(this.#held) + hold);
    try {
      return await job(hold);
    } finally {
      this.#held.set(customerId, of(this.#held) - hold);
      this.#released.set(customerId, of(this.#released) + hold);
    }
  }
}

const inMB = (bytes: number) => `${(Math.ceil((bytes / 1024 / 1024) * 10) / 10).toLocaleString('en')} MB`;

/** Refuses something that takes more space than there is left. */
export function checkRoom(bytes: number, room: number): void {
  if (bytes > room) throw new InputError(`There is not enough storage left: this needs ${inMB(bytes)}, and ${inMB(room)} is free. Free up space under File > Storage, or ask for a larger plan.`, 507);
}
