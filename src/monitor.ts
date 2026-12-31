// Decides which test is due and runs tests as jobs. All jobs share the one rate limiter.
import type { Config } from "./config.ts";
import type { Store } from "./db.ts";
import { shorten } from "./errors.ts";
import type { NimClient } from "./nim.ts";
import { agentSuite, capabilitySuite, contextSuite, embeddingHeartbeat, heartbeat } from "./probes.ts";
import { refresh } from "./sources.ts";
import type { RefreshResult } from "./sources.ts";
import { allViews, DAY } from "./view.ts";
import type { ModelView } from "./view.ts";

export const SUITES = ["heartbeat", "agent", "capability", "context"] as const;
export type Suite = (typeof SUITES)[number];

export interface Job {
  id: number;
  modelId: string;
  suite: Suite;
  /** Asked for by a person, not by the schedule. */
  manual: boolean;
  state: "waiting" | "running" | "done" | "failed";
  startedAt: string | null;
  finishedAt: string | null;
  summary: string;
}

const PARALLEL = 4;
const OTHER_MODELS_HOURS = 6;
const TICK_MS = 60_000;

export class Monitor {
  readonly #store: Store;
  readonly #client: NimClient;
  readonly #config: Config;
  #jobs: Job[] = [];
  #nextId = 1;
  #running = 0;
  #timer: NodeJS.Timeout | null = null;
  #refreshing: Promise<RefreshResult[]> | null = null;
  #idle: Array<() => void> = [];

  constructor(store: Store, client: NimClient, config: Config) {
    this.#store = store;
    this.#client = client;
    this.#config = config;
  }

  get active(): boolean {
    return this.#timer !== null;
  }

  get refreshing(): boolean {
    return this.#refreshing !== null;
  }

  /** Newest first; finished jobs are kept for a while so that a page can show the result. */
  jobs(): Job[] {
    return [...this.#jobs].reverse();
  }

  refresh(): Promise<RefreshResult[]> {
    this.#refreshing ??= refresh(this.#store, this.#config).finally(() => {
      this.#refreshing = null;
    });
    return this.#refreshing;
  }

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.#safeTick(), TICK_MS);
    void this.#safeTick();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    this.#jobs = this.#jobs.filter((j) => j.state !== "waiting");
  }

  add(modelId: string, suite: Suite, manual = false): Job {
    const open = this.#jobs.find((j) => j.modelId === modelId && j.suite === suite && (j.state === "waiting" || j.state === "running"));
    if (open) return open;
    const job: Job = { id: this.#nextId++, modelId, suite, manual, state: "waiting", startedAt: null, finishedAt: null, summary: "" };
    this.#jobs.push(job);
    this.#jobs = [...this.#jobs.filter((j) => j.finishedAt).slice(-100), ...this.#jobs.filter((j) => !j.finishedAt)];
    this.#pump();
    return job;
  }

  /** Resolves when no job is waiting or running. */
  whenIdle(): Promise<void> {
    if (this.#running === 0 && !this.#jobs.some((j) => j.state === "waiting")) return Promise.resolve();
    return new Promise((resolve) => this.#idle.push(resolve));
  }

  async #safeTick(): Promise<void> {
    try {
      await this.tick();
    } catch (error) {
      console.error(`Monitor: ${(error as Error).message}`);
    }
  }

  /** Reads the sources when they are old and queues every test that is due. */
  async tick(now = Date.now()): Promise<void> {
    const older = (at: string | null | undefined, ms: number) => !at || now - Date.parse(at) >= ms;
    const list = this.#store.sourceRuns().find((s) => s.source === "nvidia-list");
    // After a failure try again every 15 minutes, not every minute.
    if (older(list?.at, list?.ok === false ? 15 * 60_000 : this.#config.refreshHours * 3_600_000)) await this.refresh();
    if (!this.#client.hasKey) return;

    for (const m of allViews(this.#store, now)) {
      if (!m.listed || (m.kind !== "chat" && m.kind !== "embedding")) continue;
      const last = m.stats.lastHeartbeat;
      // A little early is fine: otherwise a 30-minute rhythm slips to 31 minutes.
      const every = m.agentCandidate ? this.#config.heartbeatMinutes * 60_000 : OTHER_MODELS_HOURS * 3_600_000;
      if (older(last?.at, every - TICK_MS / 2)) this.add(m.id, "heartbeat");
      if (!m.agentCandidate || last?.outcome !== "ok") continue;
      if (older(this.#store.lastProbeAt(m.id, "agent"), this.#config.agentTestHours * 3_600_000)) this.add(m.id, "agent");
      if (older(this.#store.lastProbeAt(m.id, "capability"), this.#config.capabilityTestDays * DAY)) this.add(m.id, "capability");
      if (older(this.#store.lastProbeAt(m.id, "context"), this.#config.capabilityTestDays * DAY)) this.add(m.id, "context");
    }
  }

  #pump(): void {
    while (this.#running < PARALLEL) {
      // Heartbeats go first, so that a long test does not leave a gap in the uptime history.
      const waiting = this.#jobs.filter((j) => j.state === "waiting");
      const job = waiting.find((j) => j.suite === "heartbeat") ?? waiting[0];
      if (!job) break;
      this.#running += 1;
      job.state = "running";
      job.startedAt = new Date().toISOString();
      void this.#run(job).finally(() => {
        this.#running -= 1;
        this.#pump();
      });
    }
    if (this.#running === 0) for (const done of this.#idle.splice(0)) done();
  }

  async #run(job: Job): Promise<void> {
    try {
      const model = allViews(this.#store).find((m) => m.id === job.modelId);
      if (!model) throw new Error("unknown model");
      job.summary = await this.#test(model, job.suite, job.manual);
      job.state = "done";
    } catch (error) {
      job.summary = shorten((error as Error).message);
      job.state = "failed";
    }
    job.finishedAt = new Date().toISOString();
  }

  #test(model: ModelView, suite: Suite, manual: boolean): Promise<string> {
    const tester = { client: this.#client, store: this.#store };
    if (suite === "heartbeat") return model.kind === "embedding" ? embeddingHeartbeat(tester, model.id) : heartbeat(tester, model.id);
    if (model.kind !== "chat") throw new Error("this test needs a chat model");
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
      sendLongInput: manual || model.context.basis === "claimed" || model.context.basis === null
    });
  }
}
