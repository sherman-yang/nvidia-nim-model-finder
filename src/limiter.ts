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

/** The longest pause, whatever the API asks for. After it the next request shows whether the API answers again. */
export const MAX_PAUSE_MS = 10 * 60_000;

/** A request may leave this much later than its slot. Beyond that it takes a new one. */
const LATE_MS = 500;
/** How often a waiting request looks whether its test was stopped. */
const STOP_CHECK_MS = 250;

export class Limiter {
  readonly intervalMs: number;
  readonly #pace: Pace;
  #chain: Promise<void> = Promise.resolve();

  constructor(rpm: number, pace: Pace = memoryPace()) {
    // Spread over 61 seconds, so that a late start never puts one request too many into a minute.
    this.intervalMs = Math.ceil(61_000 / rpm);
    this.#pace = pace;
  }

  /**
   * Resolves when the caller may send one request. Callers are served in order. It also resolves
   * soon after `stopped` says true, so the caller has to ask again before it sends.
   */
  reserve(stopped?: () => boolean): Promise<void> {
    const turn = this.#chain.then(async () => {
      if (stopped?.()) return;
      // A slot that falls into a pause is given up, so that the requests do not all start at its end.
      for (;;) {
        const slot = this.#pace.takeSlot(this.intervalMs);
        await this.#until(slot);
        if (Date.now() - slot > LATE_MS) continue;
        if (this.#pace.pausedUntil() <= Date.now()) return;
        await this.#until(this.#pace.pausedUntil());
      }
    });
    this.#chain = turn.catch(() => {});
    if (!stopped) return turn;
    let watch: NodeJS.Timeout | undefined;
    const given = new Promise<void>((resolve) => { watch = setInterval(() => { if (stopped()) resolve(); }, STOP_CHECK_MS); });
    return Promise.race([turn, given]).finally(() => clearInterval(watch));
  }

  /** Holds back every caller for this long, after the API said "too many requests". */
  backoff(ms: number): void {
    this.#pace.pause(Date.now() + Math.min(ms, MAX_PAUSE_MS));
  }

  /** The end of the pause, or null when there is none. */
  pausedUntil(): number | null {
    const until = this.#pace.pausedUntil();
    return until > Date.now() ? until : null;
  }

  async #until(time: number): Promise<void> {
    for (let wait = time - Date.now(); wait > 0; wait = time - Date.now()) await sleep(wait);
  }
}
