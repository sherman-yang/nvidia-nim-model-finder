// Runs tests as jobs. All jobs share the one rate limiter. Nothing is tested until somebody asks:
// automatic tests are off after every start and only cover the models the user picked.
import type { Config } from "./config.ts";
import type { Probe, Store } from "./db.ts";
import { shorten } from "./errors.ts";
import { Stopped } from "./nim.ts";
import type { NimClient } from "./nim.ts";
import { addressTest, agentSuite, capabilitySuite, contextSuite, embeddingHeartbeat, heartbeat, INCONCLUSIVE, quickTest, TOOL_TASKS } from "./probes.ts";
import { loadRules } from "./rules.ts";
import type { Rules } from "./rules.ts";
import { changeSettings, readSettings } from "./settings.ts";
import { refresh } from "./sources.ts";
import type { RefreshResult } from "./sources.ts";
import { allViews, DAY, isCheck, MULTI_STEP_TASKS, taskRate } from "./view.ts";
import type { ModelView } from "./view.ts";

export type Suite = Probe["suite"];
/** What a person can start. The automatic availability check is not among them, because it makes up the uptime. */
export const MANUAL_SUITES = ["quick", "agent", "capability", "context"] as const satisfies readonly Suite[];
/** Everything a person can ask for by name, including the check for a model with its own address. */
export const BY_NAME = [...MANUAL_SUITES, "address"] as const satisfies readonly Suite[];

/** What a person can start for one model, from the route NVIDIA documents for it. */
export function suitesFor(model: Pick<ModelView, "callStyle" | "kind">): readonly Suite[] {
  if (model.callStyle === "chat") return model.kind === "chat" ? MANUAL_SUITES : ["quick"];
  if (model.callStyle === "embed") return ["quick"];
  return model.callStyle === "address" ? ["address"] : [];
}

/** Models that automatic tests can cover: those that are really called, not only asked for. */
export const canRunAutomatically = (model: Pick<ModelView, "callStyle">): boolean => model.callStyle === "chat" || model.callStyle === "embed";

export interface Job {
  id: number;
  modelId: string;
  suite: Suite;
  /** Started by a person. Such jobs go first. */
  manual: boolean;
  state: "waiting" | "running" | "done" | "failed" | "stopped";
  startedAt: string | null;
  finishedAt: string | null;
  summary: string;
  /** Whether the model did what the test asks for. False until the test has ended. */
  passed: boolean;
}

/** One press of "Test these": it may cover more jobs than the list of finished ones keeps. */
export interface Run {
  total: number;
  open: number;
  /** Models that passed every test of the run. */
  passed: string[];
}

/** A silent model blocks its place for a minute, so tests that a person waits for have places of their own. */
const PLACES = { manual: 8, automatic: 4 };
const TICK_MS = 60_000;
const MINUTE = 60_000;
/** Protects against a list that was incomplete for a moment. */
const KEEP_REMOVED_MS = DAY;

const isOpen = (j: Job) => j.state === "waiting" || j.state === "running";

export class Monitor {
  readonly #store: Store;
  readonly #client: NimClient;
  readonly #config: Config;
  readonly #rules: Rules;
  #jobs: Job[] = [];
  #lastRun: Job[] = [];
  #nextId = 1;
  #timer: NodeJS.Timeout | null = null;
  #automatic = false;
  #cleanedAt = 0;
  #refreshing: Promise<RefreshResult[]> | null = null;
  #idle: Array<() => void> = [];

  constructor(store: Store, client: NimClient, config: Config, rules = loadRules()) {
    this.#store = store;
    this.#client = client;
    this.#config = config;
    this.#rules = rules;
  }

  /** True while automatic tests are switched on. */
  get automatic(): boolean {
    return this.#automatic;
  }

  get refreshing(): boolean {
    return this.#refreshing !== null;
  }

  /** When the next availability check is due, or null while none is planned. */
  nextCheckAt(): string | null {
    const { watch, every } = readSettings(this.#store);
    if (!this.#automatic || every.availability === 0) return null;
    const due = watch.map((id) => this.#store.lastRunAt(id, "heartbeat")).filter((at) => at !== null).map((at) => Date.parse(at) + every.availability * MINUTE);
    return due.length ? new Date(Math.min(...due)).toISOString() : null;
  }

  /** Newest first; finished jobs are kept for a while so that a page can show the result. */
  jobs(): Job[] {
    return [...this.#jobs].reverse();
  }

  refresh(): Promise<RefreshResult[]> {
    this.#refreshing ??= refresh(this.#store, this.#config, () => this.#client.reserve()).finally(() => {
      this.#refreshing = null;
    });
    return this.#refreshing;
  }

  /** Starts the housekeeping: reading the sources and deleting old data. It tests nothing. */
  open(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.#safeTick(), TICK_MS);
    void this.#safeTick();
  }

  close(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    this.setAutomatic(false);
    this.stop(true);
  }

  setAutomatic(on: boolean): void {
    this.#automatic = on;
    if (on) this.#queueDue(Date.now());
    else this.stop(false);
  }

  /** Drops waiting jobs and ends running ones before their next request. */
  stop(manual: boolean): void {
    for (const j of this.#jobs) {
      if (j.manual !== manual || !isOpen(j)) continue;
      if (j.state === "waiting") j.finishedAt = new Date().toISOString();
      j.state = "stopped";
      j.summary = "stopped";
    }
    this.#wakeWaiters();
  }

  add(modelId: string, suite: Suite, manual = false): Job {
    const open = this.#jobs.find((j) => j.modelId === modelId && j.suite === suite && isOpen(j));
    if (open) {
      open.manual ||= manual;
      this.#pump();
      return open;
    }
    const job: Job = { id: this.#nextId++, modelId, suite, manual, state: "waiting", startedAt: null, finishedAt: null, summary: "", passed: false };
    this.#jobs.push(job);
    this.#jobs = [...this.#jobs.filter((j) => j.finishedAt).slice(-200), ...this.#jobs.filter((j) => !j.finishedAt)];
    this.#pump();
    return job;
  }

  /** Starts tests that belong together. What is started while they still run joins them. */
  addRun(tests: Array<{ modelId: string; suite: Suite }>): Job[] {
    const jobs = tests.map(({ modelId, suite }) => this.add(modelId, suite, true));
    const earlier = this.#lastRun.some((j) => !j.finishedAt) ? this.#lastRun : [];
    this.#lastRun = [...new Set([...earlier, ...jobs])];
    return jobs;
  }

  /** The newest run since the start of the app. */
  run(): Run | null {
    if (this.#lastRun.length === 0) return null;
    const failed = new Set(this.#lastRun.filter((j) => !j.passed).map((j) => j.modelId));
    return {
      total: this.#lastRun.length,
      open: this.#lastRun.filter((j) => !j.finishedAt).length,
      passed: [...new Set(this.#lastRun.map((j) => j.modelId))].filter((id) => !failed.has(id))
    };
  }

  /** Resolves when no job is waiting or running. */
  whenIdle(): Promise<void> {
    if (!this.#jobs.some((j) => !j.finishedAt)) return Promise.resolve();
    return new Promise((resolve) => this.#idle.push(resolve));
  }

  async #safeTick(): Promise<void> {
    try {
      await this.tick();
    } catch (error) {
      console.error(`Monitor: ${(error as Error).message}`);
    }
  }

  #lists() {
    return this.#store.sourceRuns().filter((s) => s.source === "nvidia-list" || s.source === "nvidia-site");
  }

  /** True when the sources should be read again. */
  refreshDue(now = Date.now()): boolean {
    // Both name models, so a failure of either is worth an early second try, but not every minute.
    const lists = this.#lists();
    const wait = lists.some((s) => !s.ok) ? 15 * MINUTE : this.#config.refreshHours * 60 * MINUTE;
    return lists.length < 2 || lists.some((s) => now - Date.parse(s.at) >= wait);
  }

  /** When the model list was last read, if that is longer ago than it should be. Otherwise null. */
  oldListFrom(now = Date.now()): string | null {
    const read = this.#lists().map((s) => s.lastOkAt).filter((at) => at !== null).sort().at(-1);
    return read && now - Date.parse(read) >= this.#config.refreshHours * 60 * MINUTE ? read : null;
  }

  async tick(now = Date.now()): Promise<void> {
    if (this.refreshDue(now)) await this.refresh();
    if (now - this.#cleanedAt >= 60 * MINUTE) this.cleanUp(now);
    if (this.#automatic) this.#queueDue(now);
  }

  /** Deletes what is older than the user wants, and models that left the list a day ago. */
  cleanUp(now = Date.now()): { results: number; models: string[] } {
    this.#cleanedAt = now;
    const before = (ms: number) => new Date(now - ms).toISOString();
    const { keepDays, compare } = readSettings(this.#store);
    const done = this.#store.cleanUp(before(keepDays * DAY), before(KEEP_REMOVED_MS));
    const left = new Set(this.#store.models().map((m) => m.id));
    if (compare.some((id) => !left.has(id))) changeSettings(this.#store, { compare: compare.filter((id) => left.has(id)) }, left);
    return done;
  }

  #queueDue(now: number): void {
    if (!this.#client.hasKey) return;
    const { watch, every } = readSettings(this.#store);
    const views = allViews(this.#store, now);
    const models = views.filter((m) => m.listed && canRunAutomatically(m) && watch.includes(m.id));
    if (models.length < watch.length) changeSettings(this.#store, { watch: models.map((m) => m.id) }, new Set(models.map((m) => m.id)));

    for (const j of this.#jobs) {
      if (!j.manual && j.state === "waiting" && !watch.includes(j.modelId)) Object.assign(j, { state: "stopped", summary: "stopped", finishedAt: new Date(now).toISOString() });
    }

    for (const m of models) {
      const due = (suite: Suite, minutes: number) => {
        if (minutes === 0) return false;
        const last = this.#store.lastRunAt(m.id, suite);
        // A little early is fine. Otherwise a rhythm slips by a minute each time, and a weekly value expires before it is renewed.
        const early = minutes >= 1440 ? 60 * MINUTE : TICK_MS / 2;
        return !last || now - Date.parse(last) >= minutes * MINUTE - early;
      };
      if (due("heartbeat", every.availability)) this.add(m.id, "heartbeat");
      // Longer tests are wasted on a model that does not answer.
      if (m.kind !== "chat" || m.callStyle !== "chat" || m.stats.now?.outcome !== "ok") continue;
      if (m.agentCandidate && due("agent", every.tools)) this.add(m.id, "agent");
      if (due("capability", every.capabilities)) this.add(m.id, "capability");
      if (due("context", every.capabilities)) this.add(m.id, "context");
    }
  }

  #pump(): void {
    for (const [group, places] of Object.entries(PLACES)) {
      const jobs = this.#jobs.filter((j) => j.manual === (group === "manual"));
      let free = places - jobs.filter((j) => j.startedAt && !j.finishedAt).length;
      // Availability checks go before long tests, so that those leave no gap in the uptime.
      const waiting = jobs.filter((j) => j.state === "waiting").sort((a, b) => Number(b.suite === "heartbeat") - Number(a.suite === "heartbeat"));
      for (const job of waiting) {
        if (free <= 0) break;
        free -= 1;
        void this.#run(job).finally(() => this.#pump());
      }
    }
    this.#wakeWaiters();
  }

  #wakeWaiters(): void {
    if (!this.#jobs.some((j) => !j.finishedAt)) for (const done of this.#idle.splice(0)) done();
  }

  async #run(job: Job): Promise<void> {
    job.state = "running";
    job.startedAt = new Date().toISOString();
    try {
      const model = allViews(this.#store).find((m) => m.id === job.modelId);
      if (!model) throw new Error("unknown model");
      const summary = await this.#test(model, job);
      if (isOpen(job)) Object.assign(job, { state: "done", summary, passed: this.#passed(job, summary) });
    } catch (error) {
      if (!(error instanceof Stopped) && isOpen(job)) Object.assign(job, { state: "failed", summary: shorten((error as Error).message) });
    }
    try {
      // A stopped test was not finished, so it stays due.
      if ((job.state as Job["state"]) !== "stopped") this.#store.noteRun(job.modelId, job.suite, job.startedAt);
    } catch (error) {
      // Nobody waits for this promise, so an error that got out would end the whole app.
      console.error(`Monitor: ${(error as Error).message}`);
      Object.assign(job, { state: "failed", passed: false, summary: shorten((error as Error).message) });
    }
    job.finishedAt = new Date().toISOString();
  }

  /** Judges only what this job has stored. */
  #passed({ modelId, suite, startedAt }: Job, summary: string): boolean {
    const since = startedAt!;
    const probes = this.#store.probes({ modelId, suite, since });
    const limit = this.#rules.thresholds;
    switch (suite) {
      case "agent": return (taskRate(probes, TOOL_TASKS).rate ?? 0) >= limit.tools.usable && (taskRate(probes, MULTI_STEP_TASKS).rate ?? 0) >= limit.multiStep.usable;
      case "capability": return summary !== INCONCLUSIVE;
      case "context": return this.#store.measurements(modelId).some((m) => (m.field === "context" || m.field === "contextAtLeast") && m.measuredAt >= since);
      default: return probes.filter(isCheck).at(-1)?.outcome === "ok";
    }
  }

  #test(model: ModelView, { suite, ...job }: Job): Promise<string> {
    // A check somebody started waits longer: a model that needs two minutes is slow, not dead.
    const waiting = suite === "quick" || suite === "address";
    const client = this.#client.forJob(
      () => this.#jobs.find((j) => j.id === job.id)?.state === "stopped",
      waiting ? { idleTimeoutMs: this.#config.slowTimeoutMs } : {}
    );
    const tester = { client, store: this.#store };
    const embedding = model.callStyle === "embed";
    if (suite === "address") {
      if (!model.endpoint) throw new Error("this model has no address to check");
      return addressTest(tester, model.id, model.endpoint);
    }
    if (model.callStyle === "none") throw new Error("NVIDIA offers no web address for this model");
    if (suite === "heartbeat") return (embedding ? embeddingHeartbeat : heartbeat)(tester, model.id);
    if (suite === "quick") return quickTest(tester, model.id, { embedding, tools: model.agentCandidate });
    if (model.kind !== "chat" || model.callStyle !== "chat") throw new Error("this test needs a chat model");
    if (suite === "agent") return agentSuite(tester, model.id);
    if (suite === "capability") {
      return capabilitySuite(tester, model.id, {
        images: model.capabilities.vision.claims.some((c) => c.value === true),
        tools: model.capabilities.tools.measured !== false
      });
    }
    const claimed = model.context.claims.map((c) => c.value).filter((v): v is number => typeof v === "number");
    return contextSuite(tester, model.id, {
      claimed: claimed.length ? Math.max(...claimed) : null,
      // The long input is several megabytes: only while the window is unknown, or when somebody asks.
      sendLongInput: job.manual || model.context.basis === "claimed" || model.context.basis === null
    });
  }
}
