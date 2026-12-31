// One gate with fixed spacing between requests. There is no burst allowance on purpose: the
// hosted API counts requests per minute for the whole account.

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Where the gate keeps its clock. The store shares it between the page and the command line. */
export interface Pace {
  /** Takes the next free slot and returns its time. */
  takeSlot(intervalMs: number): number;
  /** Nobody may send before this time. */
  pausedUntil(): number;
  pause(until: number): void;
}

export function memoryPace(): Pace {
  let next = 0;
  let pausedUntil = 0;
  return {
    takeSlot(intervalMs) {
      const slot = Math.max(Date.now(), next);
      next = slot + intervalMs;
      return slot;
    },
    pausedUntil: () => pausedUntil,
    pause(until) {
      pausedUntil = Math.max(pausedUntil, until);
    }
  };
}

export class Limiter {
  readonly intervalMs: number;
  readonly #pace: Pace;
  #chain: Promise<void> = Promise.resolve();

  constructor(rpm: number, pace: Pace = memoryPace()) {
    this.intervalMs = Math.ceil(60_000 / rpm);
    this.#pace = pace;
  }

  /** Resolves when the caller may send one request. Callers are served in order. */
  reserve(): Promise<void> {
    const turn = this.#chain.then(async () => {
      // A slot that falls into a pause is given up, so that the requests do not all start at its end.
      for (;;) {
        await this.#until(this.#pace.takeSlot(this.intervalMs));
        if (this.#pace.pausedUntil() <= Date.now()) return;
        await this.#until(this.#pace.pausedUntil());
      }
    });
    this.#chain = turn.catch(() => {});
    return turn;
  }

  /** Holds back every caller for at least this long, after the API said "too many requests". */
  backoff(ms: number): void {
    this.#pace.pause(Date.now() + ms);
  }

  async #until(time: number): Promise<void> {
    for (let wait = time - Date.now(); wait > 0; wait = time - Date.now()) await sleep(wait);
  }
}
