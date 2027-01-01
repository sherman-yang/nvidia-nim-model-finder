// SQLite history. Claimed values ("facts") and measured values are kept in separate tables,
// and every value carries its source and its time.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MAX_PAUSE_MS } from "./limiter.ts";
import type { Pace } from "./limiter.ts";

export type Kind =
  | "chat" | "embedding" | "rerank" | "safety" | "translation" | "decision" | "extraction" | "detection"
  | "code-completion" | "image" | "video" | "speech" | "biology" | "science";
/** How a model can be called: through the shared API, at its own address, or not over the web at all. */
export type Access = "api" | "endpoint" | "none" | "unknown";
export type Source = "nvidia-list" | "nvidia-site" | "nvidia-card" | "nvidia-status" | "models.dev" | "epoch" | "artificial-analysis";

export interface ModelRecord {
  id: string;
  publisher: string;
  name: string;
  kind: Kind;
  access: Access;
  listed: boolean;
  firstSeen: string;
  lastSeen: string;
}

export interface Fact {
  modelId: string;
  source: Source;
  field: string;
  value: unknown;
  fetchedAt: string;
}

export interface Measurement {
  modelId: string;
  field: string;
  value: unknown;
  detail: string;
  measuredAt: string;
}

export interface Probe {
  modelId: string;
  /** "heartbeat" is the automatic availability check. "quick" was started by a person and never counts as uptime. */
  suite: "heartbeat" | "quick" | "agent" | "capability" | "context" | "address";
  task: string;
  at: string;
  outcome: string;
  httpStatus: number | null;
  ttftMs: number | null;
  totalMs: number;
  tokensPerSecond: number | null;
  detail: string;
}

export interface Change {
  at: string;
  modelId: string;
  type: "added" | "removed" | "returned" | "claim" | "measured";
  field: string;
  source: string;
  oldValue: unknown;
  newValue: unknown;
}

export interface SourceRun {
  source: string;
  at: string;
  ok: boolean;
  count: number;
  detail: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS models (
  id TEXT PRIMARY KEY, publisher TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL,
  access TEXT NOT NULL DEFAULT 'unknown',
  listed INTEGER NOT NULL, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, gone_at TEXT
) STRICT;
CREATE TABLE IF NOT EXISTS facts (
  model_id TEXT NOT NULL, source TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL, fetched_at TEXT NOT NULL,
  PRIMARY KEY (model_id, source, field)
) STRICT;
CREATE TABLE IF NOT EXISTS measurements (
  model_id TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL, detail TEXT NOT NULL, measured_at TEXT NOT NULL,
  PRIMARY KEY (model_id, field)
) STRICT;
CREATE TABLE IF NOT EXISTS probes (
  id INTEGER PRIMARY KEY, model_id TEXT NOT NULL, suite TEXT NOT NULL, task TEXT NOT NULL, at TEXT NOT NULL,
  outcome TEXT NOT NULL, http_status INTEGER, ttft_ms INTEGER, total_ms INTEGER NOT NULL,
  tokens_per_second REAL, detail TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS probes_by_model ON probes (model_id, suite, at);
CREATE INDEX IF NOT EXISTS probes_by_time ON probes (at);
CREATE TABLE IF NOT EXISTS changes (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL, model_id TEXT NOT NULL, type TEXT NOT NULL, field TEXT NOT NULL,
  source TEXT NOT NULL, old_value TEXT NOT NULL, new_value TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS source_runs (
  source TEXT PRIMARY KEY, at TEXT NOT NULL, ok INTEGER NOT NULL, count INTEGER NOT NULL, detail TEXT NOT NULL,
  last_ok_at TEXT
) STRICT;
CREATE TABLE IF NOT EXISTS runs (model_id TEXT NOT NULL, suite TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (model_id, suite)) STRICT;
CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS pace (one INTEGER PRIMARY KEY CHECK (one = 1), next_at INTEGER NOT NULL, paused_until INTEGER NOT NULL) STRICT;
INSERT OR IGNORE INTO pace VALUES (1, 0, 0);
`;

const SCHEMA_VERSION = 3;
type Row = Record<string, any>;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export class Store implements Pace {
  readonly #db: DatabaseSync;

  constructor(file: string) {
    if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
    this.#db = new DatabaseSync(file);
    this.#db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
    const version = Number((this.#db.prepare("PRAGMA user_version").get() as Row).user_version);
    if (version > SCHEMA_VERSION) {
      throw new Error(`${file} was written by a newer version of this app (data format ${version}).`);
    }
    if (version === 1) this.#db.exec("ALTER TABLE models ADD COLUMN gone_at TEXT");
    if (version > 0 && version < 3) this.#db.exec("ALTER TABLE models ADD COLUMN access TEXT NOT NULL DEFAULT 'unknown'");
    this.#db.exec(SCHEMA);
    this.#db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    // The computer's clock may have been set back since the pause was stored.
    this.#db.prepare("UPDATE pace SET paused_until = MIN(paused_until, ?)").run(Date.now() + MAX_PAUSE_MS);
  }

  close(): void {
    this.#db.close();
  }

  transaction<T>(work: () => T): T {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.#db.exec("COMMIT");
      return result;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  models(): ModelRecord[] {
    return (this.#db.prepare("SELECT * FROM models ORDER BY id").all() as Row[]).map((r) => ({
      id: r.id, publisher: r.publisher, name: r.name, kind: r.kind, access: r.access, listed: r.listed === 1,
      firstSeen: r.first_seen, lastSeen: r.last_seen
    }));
  }

  /**
   * Replaces the list of offered models and notes what came and went. `news` names the models
   * whose arrival is worth a note; without it, every one after the very first list is.
   */
  syncModels(list: Array<{ id: string; publisher: string; name: string }>, at: string, news?: ReadonlySet<string>): void {
    this.transaction(() => {
      const known = new Map(this.models().map((m) => [m.id, m]));
      const first = known.size === 0;
      const insert = this.#db.prepare("INSERT INTO models (id, publisher, name, kind, access, listed, first_seen, last_seen) VALUES (?, ?, ?, 'chat', 'unknown', 1, ?, ?)");
      const seen = this.#db.prepare("UPDATE models SET listed = 1, last_seen = ?, gone_at = NULL WHERE id = ?");
      const gone = this.#db.prepare("UPDATE models SET listed = 0, gone_at = ? WHERE id = ?");
      const now = new Set<string>();
      for (const m of list) {
        if (now.has(m.id)) continue;
        now.add(m.id);
        const old = known.get(m.id);
        if (!old) {
          insert.run(m.id, m.publisher, m.name, at, at);
          if (news ? news.has(m.id) : !first) this.#change({ at, modelId: m.id, type: "added", field: "", source: "nvidia-list", oldValue: null, newValue: null });
        } else {
          seen.run(at, m.id);
          if (!old.listed) this.#change({ at, modelId: m.id, type: "returned", field: "", source: "nvidia-list", oldValue: null, newValue: null });
        }
      }
      for (const old of known.values()) {
        if (!old.listed || now.has(old.id)) continue;
        gone.run(at, old.id);
        this.#change({ at, modelId: old.id, type: "removed", field: "", source: "nvidia-list", oldValue: null, newValue: null });
      }
    });
  }

  /** What the model is and how it can be called. Both are read from NVIDIA's catalogue. */
  setShape(id: string, kind: Kind, access: Access): void {
    this.#db.prepare("UPDATE models SET kind = ?, access = ? WHERE id = ?").run(kind, access, id);
  }

  facts(modelId?: string): Fact[] {
    const rows = modelId
      ? this.#db.prepare("SELECT * FROM facts WHERE model_id = ? ORDER BY field, source").all(modelId)
      : this.#db.prepare("SELECT * FROM facts ORDER BY model_id, field, source").all();
    return (rows as Row[]).map((r) => ({
      modelId: r.model_id, source: r.source, field: r.field, value: JSON.parse(r.value), fetchedAt: r.fetched_at
    }));
  }

  /**
   * Replaces everything one source says. Call it only after the source answered completely:
   * a value that is missing now is really gone. `watch` names the fields whose changes are news.
   * A field that the source does not mention at all, not even as null, is no news either.
   */
  syncFacts(source: Source, values: Map<string, Record<string, unknown>>, at: string, watch: ReadonlySet<string>): void {
    this.transaction(() => {
      const old = new Map<string, Map<string, unknown>>();
      for (const f of this.facts()) {
        if (f.source !== source) continue;
        if (!old.has(f.modelId)) old.set(f.modelId, new Map());
        old.get(f.modelId)!.set(f.field, f.value);
      }
      this.#db.prepare("DELETE FROM facts WHERE source = ?").run(source);
      const insert = this.#db.prepare("INSERT INTO facts VALUES (?, ?, ?, ?, ?)");
      for (const [modelId, fields] of values) {
        const before = old.get(modelId);
        for (const [field, value] of Object.entries(fields)) {
          if (value !== null && value !== undefined) insert.run(modelId, source, field, JSON.stringify(value), at);
        }
        if (!before) continue;
        for (const field of watch) {
          if (!(field in fields)) continue;
          const a = before.get(field) ?? null;
          const b = fields[field] ?? null;
          if (!same(a, b)) this.#change({ at, modelId, type: "claim", field, source, oldValue: a, newValue: b });
        }
      }
    });
  }

  measurements(modelId?: string): Measurement[] {
    const rows = modelId
      ? this.#db.prepare("SELECT * FROM measurements WHERE model_id = ? ORDER BY field").all(modelId)
      : this.#db.prepare("SELECT * FROM measurements ORDER BY model_id, field").all();
    return (rows as Row[]).map((r) => ({
      modelId: r.model_id, field: r.field, value: JSON.parse(r.value), detail: r.detail, measuredAt: r.measured_at
    }));
  }

  /** Stores a new measured value. An inconclusive test must not call this. */
  measure(m: Measurement): void {
    this.transaction(() => {
      const row = this.#db.prepare("SELECT value FROM measurements WHERE model_id = ? AND field = ?").get(m.modelId, m.field) as Row | undefined;
      this.#db.prepare("INSERT OR REPLACE INTO measurements VALUES (?, ?, ?, ?, ?)")
        .run(m.modelId, m.field, JSON.stringify(m.value), m.detail, m.measuredAt);
      if (!row) return;
      const before = JSON.parse(row.value);
      if (!same(before, m.value)) {
        this.#change({ at: m.measuredAt, modelId: m.modelId, type: "measured", field: m.field, source: "test", oldValue: before, newValue: m.value });
      }
    });
  }

  /** Drops a value that a newer test has disproved. */
  forget(modelId: string, field: string): void {
    this.#db.prepare("DELETE FROM measurements WHERE model_id = ? AND field = ?").run(modelId, field);
  }

  takeSlot(intervalMs: number): number {
    return this.transaction(() => {
      const slot = Math.max(Date.now(), Number((this.#db.prepare("SELECT next_at FROM pace").get() as Row).next_at));
      this.#db.prepare("UPDATE pace SET next_at = ?").run(slot + intervalMs);
      return slot;
    });
  }

  pausedUntil(): number {
    return Number((this.#db.prepare("SELECT paused_until FROM pace").get() as Row).paused_until);
  }

  pause(until: number): void {
    this.#db.prepare("UPDATE pace SET paused_until = MAX(paused_until, ?)").run(Math.round(until));
  }

  addProbe(p: Probe): void {
    this.#db
      .prepare("INSERT INTO probes (model_id, suite, task, at, outcome, http_status, ttft_ms, total_ms, tokens_per_second, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(p.modelId, p.suite, p.task, p.at, p.outcome, p.httpStatus, p.ttftMs, p.totalMs, p.tokensPerSecond, p.detail);
  }

  /** Oldest first. */
  probes({ modelId, suite, since }: { modelId?: string; suite?: Probe["suite"]; since?: string } = {}): Probe[] {
    const where: string[] = [];
    const args: string[] = [];
    if (modelId) { where.push("model_id = ?"); args.push(modelId); }
    if (suite) { where.push("suite = ?"); args.push(suite); }
    if (since) { where.push("at >= ?"); args.push(since); }
    const rows = this.#db.prepare(`SELECT * FROM probes ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY at, id`).all(...args) as Row[];
    return rows.map((r) => ({
      modelId: r.model_id, suite: r.suite, task: r.task, at: r.at, outcome: r.outcome, httpStatus: r.http_status,
      ttftMs: r.ttft_ms, totalMs: r.total_ms, tokensPerSecond: r.tokens_per_second, detail: r.detail
    }));
  }

  /** Kept apart from the results, so that deleting old results does not make a test due again. */
  noteRun(modelId: string, suite: Probe["suite"], at: string): void {
    this.#db.prepare("INSERT OR REPLACE INTO runs VALUES (?, ?, ?)").run(modelId, suite, at);
  }

  lastRunAt(modelId: string, suite: Probe["suite"]): string | null {
    const row = this.#db.prepare("SELECT at FROM runs WHERE model_id = ? AND suite = ?").get(modelId, suite) as Row | undefined;
    return row?.at ?? null;
  }

  /** Newest first. */
  latestProbes(limit: number): Array<{ at: string; outcome: string }> {
    return this.#db.prepare("SELECT at, outcome FROM probes ORDER BY at DESC, id DESC LIMIT ?").all(limit) as Array<{ at: string; outcome: string }>;
  }

  setting(name: string): unknown {
    const row = this.#db.prepare("SELECT value FROM settings WHERE name = ?").get(name) as Row | undefined;
    return row ? JSON.parse(row.value) : null;
  }

  saveSetting(name: string, value: unknown): void {
    this.#db.prepare("INSERT OR REPLACE INTO settings VALUES (?, ?)").run(name, JSON.stringify(value));
  }

  /** How many results and measured values are older than this. */
  countBefore(cutoff: string): number {
    return Number((this.#db.prepare("SELECT (SELECT COUNT(*) FROM probes WHERE at < ?) + (SELECT COUNT(*) FROM measurements WHERE measured_at < ?) AS n").get(cutoff, cutoff) as Row).n);
  }

  /**
   * Deletes results, measured values and change notes from before `cutoff`, and everything about models
   * that left the list before `goneBefore`. The note that a model was removed stays until it is old itself.
   */
  cleanUp(cutoff: string, goneBefore: string): { results: number; models: string[] } {
    return this.transaction(() => {
      let results = 0;
      for (const [table, column] of [["probes", "at"], ["measurements", "measured_at"]]) {
        results += Number(this.#db.prepare(`DELETE FROM ${table} WHERE ${column} < ?`).run(cutoff).changes);
      }
      this.#db.prepare("DELETE FROM changes WHERE at < ?").run(cutoff);
      const gone = (this.#db.prepare("SELECT id FROM models WHERE listed = 0 AND gone_at < ?").all(goneBefore) as Row[]).map((r) => r.id as string);
      for (const id of gone) {
        for (const table of ["probes", "measurements", "facts", "runs"]) this.#db.prepare(`DELETE FROM ${table} WHERE model_id = ?`).run(id);
        this.#db.prepare("DELETE FROM models WHERE id = ?").run(id);
      }
      return { results, models: gone };
    });
  }

  /** Deletes what was tested, for one model or for all. Published data stays. */
  clearResults(modelId?: string): number {
    return this.transaction(() => {
      let deleted = 0;
      for (const table of ["probes", "measurements", "runs"]) {
        const done = modelId
          ? this.#db.prepare(`DELETE FROM ${table} WHERE model_id = ?`).run(modelId)
          : this.#db.prepare(`DELETE FROM ${table}`).run();
        if (table !== "runs") deleted += Number(done.changes);
      }
      return deleted;
    });
  }

  changes(limit = 200): Change[] {
    return (this.#db.prepare("SELECT * FROM changes ORDER BY at DESC, id DESC LIMIT ?").all(limit) as Row[]).map((r) => ({
      at: r.at, modelId: r.model_id, type: r.type, field: r.field, source: r.source,
      oldValue: JSON.parse(r.old_value), newValue: JSON.parse(r.new_value)
    }));
  }

  sourceRuns(): Array<SourceRun & { lastOkAt: string | null }> {
    return (this.#db.prepare("SELECT * FROM source_runs ORDER BY source").all() as Row[]).map((r) => ({
      source: r.source, at: r.at, ok: r.ok === 1, count: r.count, detail: r.detail, lastOkAt: r.last_ok_at
    }));
  }

  /** Drops everything a source has said, once it can no longer be read. */
  forgetSource(source: Source): void {
    this.transaction(() => {
      this.#db.prepare("DELETE FROM facts WHERE source = ?").run(source);
      this.#db.prepare("DELETE FROM source_runs WHERE source = ?").run(source);
    });
  }

  noteSourceRun(run: SourceRun): void {
    this.#db
      .prepare(`INSERT INTO source_runs VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (source) DO UPDATE SET at = excluded.at, ok = excluded.ok, count = excluded.count,
        detail = excluded.detail, last_ok_at = COALESCE(excluded.last_ok_at, last_ok_at)`)
      .run(run.source, run.at, run.ok ? 1 : 0, run.count, run.detail, run.ok ? run.at : null);
  }

  #change(c: Change): void {
    this.#db
      .prepare("INSERT INTO changes (at, model_id, type, field, source, old_value, new_value) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(c.at, c.modelId, c.type, c.field, c.source, JSON.stringify(c.oldValue ?? null), JSON.stringify(c.newValue ?? null));
  }
}
