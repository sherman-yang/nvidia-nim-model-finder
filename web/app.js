// The page. All text from outside is inserted as text nodes, never as HTML.
const $ = (id) => document.getElementById(id);
const main = $("main");
const tip = $("tip");

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key in el && key !== "list" && !key.startsWith("aria")) el[key] = value;
    else el.setAttribute(key, value === true ? "" : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

function s(tag, props = {}, ...children) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(props)) el.setAttribute(key, value);
  el.append(...children);
  return el;
}

async function api(path, body) {
  const response = await fetch(`/api/${path}`, body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  } : {});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
  return data;
}

// ---------- Light and dark ----------

const themeButton = $("theme");
function setTheme(name) {
  document.documentElement.dataset.theme = name;
  localStorage.setItem("theme", name);
  themeButton.textContent = name === "light" ? "Dark" : "Light";
  themeButton.setAttribute("aria-pressed", String(name === "light"));
  themeButton.setAttribute("aria-label", name === "light" ? "Switch to dark" : "Switch to light");
}
setTheme(localStorage.getItem("theme") === "light" ? "light" : "dark");
themeButton.onclick = () => setTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light");

// ---------- Words and numbers ----------

const NONE = "–";
const DAY = 86_400_000;
const percent = (v) => {
  const shown = Math.floor(v * 1000) / 10;
  return `${Number.isInteger(shown) ? shown : shown.toFixed(1)}%`;
};
const tokens = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(2).replace(/\.?0+$/, "")}M` : v >= 1000 ? `${Math.floor(v / 1000)}K` : String(v));
const seconds = (ms) => (ms === null ? NONE : `${(ms / 1000).toFixed(2)} s`);
const when = (at) => new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const ago = (at) => {
  const minutes = Math.round((Date.now() - Date.parse(at)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  return minutes < 48 * 60 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} days ago`;
};

const VERDICTS = {
  recommended: ["good", "Recommended"],
  usable: ["limit", "Usable with limits"],
  avoid: ["bad", "Avoid"],
  "not-enough-data": ["unknown", "Not enough data"],
  "does-not-fit": ["mismatch", "Does not fit"]
};
const SIGNS = { good: "✓", limit: "!", bad: "×", unknown: "?", mismatch: "–" };
const OUTCOMES = {
  ok: "Correct", timeout: "Timed out", server_error: "Server error", broken_stream: "Answer cut off by the server", empty: "Empty answer",
  unavailable: "Not available", request_error: "Request refused", rate_limited: "Our rate limit", auth_error: "Key refused",
  network_error: "Our connection", truncated: "Our token limit", no_call: "No tool call", needless_call: "Needless tool call",
  wrong_tool: "Wrong tool", bad_arguments: "Wrong arguments", text_call: "Call written as text", wrong_answer: "Wrong answer", loop: "Endless tool calls",
  degraded: "Taken out of service"
};
/** How a model is called, and what we can therefore find out about it. */
const WHERE = {
  chat: ["Shared API", "called with messages at the shared address"],
  embed: ["Shared API", "called with a text to embed at the shared address"],
  address: ["Own address", "called at its own address, in its own format"],
  none: ["Download only", "NVIDIA offers no web address for it here"]
};
const RUNTIME = { ACTIVE: ["good", "Running"], DEPLOYING: ["limit", "Starting"], DEGRADING: ["limit", "Going out of service"], DEGRADED: ["bad", "Out of service"], INACTIVE: ["bad", "Stopped"], ERROR: ["bad", "Faulty"] };
const TASKS = { single_tool: "Call one tool", pick_tool: "Pick the right tool, exact arguments", no_tool: "No tool when none is needed", multi_step: "Two dependent lookups, then the answer" };
const CAPABILITY_NAMES = {
  tools: "Tool calling", structuredOutput: "JSON schema output", vision: "Reads images", reasoning: "Reasoning",
  parallelTools: "Several tools at once", requiredTool: "Obeys a required tool call"
};
const SOURCE_NAMES = {
  "nvidia-list": "NVIDIA model list", "nvidia-site": "NVIDIA model page", "nvidia-card": "NVIDIA catalogue", "nvidia-status": "NVIDIA service list",
  "models.dev": "models.dev", epoch: "Epoch AI", "artificial-analysis": "Artificial Analysis", test: "our test"
};
const SUITE_NAMES = { heartbeat: "Availability", quick: "Quick test", agent: "Tool calling", capability: "Capabilities", context: "Context window", address: "Address check" };
const FIELD_NAMES = { context: "Context window", contextAtLeast: "Context window, at least", outputLimit: "Output limit", maxOutput: "Output limit", freeEndpoint: "Free endpoint", endpoints: "Endpoints", deprecated: "Deprecated", ...CAPABILITY_NAMES };

const mark = (level) => h("span", { className: `mark ${level}`, "aria-hidden": "true" }, SIGNS[level]);
const verdict = (name) => h("span", { className: "verdict" }, mark(VERDICTS[name][0]), VERDICTS[name][1]);
const link = (m, text = m.id) => h("a", { href: `#/model/${m.id}` }, text);
const value = (v) => (v === true ? "yes" : v === false ? "no" : v === null ? "nothing" : typeof v === "number" ? v.toLocaleString("en-US") : Array.isArray(v) ? v.join(", ") : String(v));

function rateCell(rate) {
  return rate.rate === null ? h("td", { className: "num" }, NONE) : h("td", { className: "num" }, percent(rate.rate), h("small", {}, `${rate.ok} of ${rate.total}`));
}
function contextCell(m) {
  return m.context.value === null ? h("td", { className: "num" }, NONE) : h("td", { className: "num" }, tokens(m.context.value), h("small", {}, m.context.basis));
}
function scoreCell(m) {
  return h("td", { className: "num" }, m.intelligence ? m.intelligence.value.toFixed(1) : h("span", { className: "soft" }, "no score"));
}

// ---------- State and routing ----------

let status = null;
let rules = null;
/** Models NVIDIA has taken down, so that a search for one gets an answer. */
let retired = [];
let drawing = 0;
/** Set by a page that can show new results without being built again. */
let refreshPage = null;
let modelsHash = "#/models";
const compare = new Set(JSON.parse(sessionStorage.getItem("compare") ?? "[]"));
const saveCompare = () => sessionStorage.setItem("compare", JSON.stringify([...compare]));

function route() {
  const [path, query = ""] = location.hash.replace(/^#\/?/, "").split("?");
  const [page, ...rest] = path.split("/");
  return { page: page || "models", id: rest.join("/"), query: new URLSearchParams(query) };
}

const PAGES = { models: modelsPage, compare: comparePage, changes: changesPage, model: modelPage };
const TITLES = { models: "Models", compare: "Compare", changes: "Changes" };

async function draw({ focus = false } = {}) {
  const turn = ++drawing;
  const r = route();
  for (const a of document.querySelectorAll("nav a")) {
    if (a.hash.split("?")[0] === `#/${r.page}`) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  document.title = `${r.id || TITLES[r.page] || "Models"} · NIM Model Finder`;
  refreshPage = null;
  let content;
  try {
    rules ??= await api("rules");
    content = await (PAGES[r.page] ?? modelsPage)(r);
  } catch (error) {
    content = [h("h1", {}, "This could not be loaded"), h("p", {}, error.message)];
  }
  if (turn !== drawing) return;
  tip.hidden = true;
  main.replaceChildren(...[content].flat());
  if (focus) {
    main.focus({ preventScroll: true });
    scrollTo(0, 0);
  }
}

// ---------- Tests ----------

const isOpen = (job) => job.state === "waiting" || job.state === "running";
const jobsOf = (id) => (status?.jobs ?? []).filter((j) => j.modelId === id && isOpen(j));
/** Anything NVIDIA gives a web address for can be checked; only the shared API can be measured. */
const testable = (m) => m.callStyle !== "none";
const autoTestable = (m) => m.callStyle === "chat" || m.callStyle === "embed";
const OURS = new Set(["rate_limited", "auth_error", "network_error"]);
const NOW = { ok: "Answers", timeout: "No answer in time", unavailable: "Cannot be called", server_error: "Outage", broken_stream: "Answer cut off", empty: "Empty answer", request_error: "Request refused", degraded: "Out of service" };

/** Runs an action of the user and shows an error where the user is looking. */
async function act(action, message) {
  try {
    message.textContent = "";
    await action();
    await poll();
  } catch (error) {
    message.textContent = error.message;
  }
}

const clock = (since) => h("span", { className: "clock", "data-since": since }, elapsed(since));
const elapsed = (since) => `${Math.max(0, Math.round((Date.now() - Date.parse(since)) / 1000))} s`;

/** It answered, but so late that an automatic check would have given up. */
const isSlow = (m) => m.stats.now?.outcome === "ok" && m.stats.now.ttftMs > (status?.slowMs ?? 60_000);

function nowCell(m) {
  const open = jobsOf(m.id);
  const check = checkOf(m.id);
  if (check) return [h("b", {}, check.state === "waiting" ? "In line" : ["Testing, ", clock(check.startedAt)])];
  const { now } = m.stats;
  const longer = open.length > 0 && h("small", {}, `running: ${open.map((j) => SUITE_NAMES[j.suite].toLowerCase()).join(", ")}`);
  if (!now) {
    const said = m.runtimeStatus && RUNTIME[m.runtimeStatus];
    if (said) return [h("span", { className: "verdict", title: "From NVIDIA's own list of services, not from a test" }, mark(said[0]), said[1]), h("small", {}, "NVIDIA says so; not tested"), longer];
    return [h("span", { className: "soft" }, testable(m) ? "Not tested" : "No address to test"), longer];
  }
  const level = now.outcome === "ok" ? (!isSlow(m) && (now.tool === null || now.tool === "ok" || OURS.has(now.tool)) ? "good" : "limit") : OURS.has(now.outcome) ? "unknown" : "bad";
  const slow = isSlow(m);
  const answer = m.callStyle === "address" ? "Address works" : slow ? `Slow, ${Math.round(now.ttftMs / 1000)} s` : `Answers, ${seconds(now.ttftMs)}`;
  return [
    h("span", { className: "verdict", title: now.detail || null }, mark(level), now.outcome === "ok" ? answer : NOW[now.outcome] ?? `${OUTCOMES[now.outcome] ?? now.outcome}, try again`),
    h("small", {}, [now.tool === "ok" ? "tool call correct" : now.tool && `tool call: ${(OUTCOMES[now.tool] ?? now.tool).toLowerCase()}`, ago(now.at)].filter(Boolean).join(", ")),
    longer
  ];
}

/** The open check of a model, whoever started it. */
const checkOf = (id) => jobsOf(id).find((j) => ["quick", "heartbeat", "address"].includes(j.suite));

function testButton(m, message, label = "Test") {
  const button = h("button", {
    type: "button", className: "test", "data-key": `test:${m.id}`, "data-label": label, "aria-label": `Test ${m.id}`,
    title: status?.keySet ? null : "Set NVIDIA_API_KEY and start the app again",
    onclick: (e) => locked(e.currentTarget, () => act(() => api("test", { models: [m.id], suite: "check" }), message))
  });
  showState(button);
  return button;
}

/** A test button is locked and says so while its model is being checked. */
function showState(button) {
  const check = checkOf(button.dataset.key.slice("test:".length));
  button.disabled = !status?.keySet || Boolean(check);
  button.textContent = !check ? button.dataset.label : check.state === "waiting" ? "In line" : "Testing…";
}
const showStates = () => { for (const button of main.querySelectorAll("button.test")) showState(button); };

/** Locks a button at the click, before the server has answered. */
async function locked(button, action) {
  button.disabled = true;
  button.textContent = "In line";
  await action();
  showStates();
  await refreshPage?.(false);
}

// ---------- Models ----------

const least = (values, show) => [["", "Any"], ...values.map((v) => [String(v), show(v)])];
const share = (v) => `${Math.round(v * 100)}%`;
const SELECTS = [
  ["kind", "Kind", []], ["topic", "Topic", []],
  ["now", "Right now", [["", "Any"], ["ok", "Answers"], ["no", "Does not answer"], ["none", "Not tested"]]],
  ["verdict", "Verdict", [["", "Any"], ["recommended", "Recommended"], ["usable", "Usable or better"], ["not-enough-data", "Not enough data"], ["avoid", "Avoid"]]],
  ["score", "Intelligence, at least", least([100, 120, 130, 140, 145, 150, 155, 160], String)],
  ["context", "Context, at least", least([32000, 64000, 128000, 200000, 256000, 500000, 1000000], tokens)],
  ["uptime", "Uptime, at least", least([0.8, 0.85, 0.9, 0.95, 0.97, 0.99, 1], share)],
  ["tools", "Tool calls correct, at least", least([0.8, 0.9, 0.95, 1], share)],
  ["multi", "Multi-step done, at least", least([0.65, 0.8, 0.9, 1], share)],
  ["ttft", "First token within", least([500, 1000, 2000, 5000, 10000], (v) => `${v / 1000} s`)],
  ["tps", "Tokens per second, at least", least([20, 50, 100, 150], String)],
  ["released", "Released", [["", "Any time"], ["30", "Last 30 days"], ["90", "Last 90 days"], ["180", "Last 180 days"], ["365", "Last year"]]],
  ["where", "How to call", [["", "Any way"], ["api", "Shared API"], ["address", "Its own address"], ["none", "Download only"]]],
  ["runtime", "NVIDIA says", [["", "Anything"], ["ACTIVE", "Running"], ["DEGRADED", "Out of service"], ["INACTIVE", "Stopped"]]]
];
const SWITCHES = [
  ["free", "Labelled “Free Endpoint”"], ["partner", "Partner endpoint"], ["download", "Can be downloaded"],
  ["tested", "Only values we tested"], ["unknown", "Also show unknown values"], ["callable", "Hide models that cannot be called"]
];
const SORT_OF = { intelligence: "score", reliability: "uptime", speed: "ttft", context: "context", popularity: "calls" };
const RANKS = ["does-not-fit", "avoid", "not-enough-data", "usable", "recommended"];
const NOW_RANK = { server_error: -2, broken_stream: -2, empty: -2, request_error: -3, timeout: -4, unavailable: -5 };

const COLUMNS = [
  ["name", "Model", (r) => r.model.id],
  ["auto", "Auto", (r) => (autoTestable(r.model) ? Number(watched(r.model.id)) : null)],
  ["now", "Right now", ({ model: { stats: { now } } }) => (!now || OURS.has(now.outcome) ? null : now.outcome === "ok" ? 1 / (1 + (now.ttftMs ?? 0)) : NOW_RANK[now.outcome] ?? -3)],
  ["where", "How to call", (r) => ["chat", "embed", "address", "none"].indexOf(r.model.callStyle)],
  ["verdict", "Verdict", (r) => RANKS.indexOf(r.verdict)],
  ["score", "Intelligence", (r) => r.model.intelligence?.value ?? null],
  ["uptime", "Uptime", (r) => r.model.stats.uptime.rate],
  ["tools", "Tool calls", (r) => r.model.stats.tools.rate],
  ["multi", "Multi-step", (r) => r.model.stats.multiStep.rate],
  ["ttft", "First token", (r) => r.model.stats.ttftMs],
  ["tps", "Tokens/s", (r) => r.model.stats.tokensPerSecond],
  ["context", "Context", (r) => r.model.context.value],
  ["calls", "Calls last month", (r) => r.model.monthlyCalls],
  ["released", "Released", (r) => r.model.releaseDate],
  ["compare", "Compare", (r) => Number(compare.has(r.model.id))]
];
/** Columns where a small value or an early letter is the natural start. */
const UPWARD = new Set(["name", "ttft"]);
const TEXT = new Set(["name", "now", "where", "verdict"]);
const watched = (id) => status?.settings.watch.includes(id) ?? false;

function readFilters(query) {
  const f = { purpose: query.get("purpose") ?? "any", q: query.get("q") ?? "", publishers: query.getAll("publisher"), can: query.getAll("can") };
  for (const [key] of SELECTS) f[key] = query.get(key) ?? "";
  for (const [key] of SWITCHES) f[key] = query.get(key) === "1";
  f.sort = COLUMNS.some(([key]) => key === query.get("sort")) ? query.get("sort") : "score";
  f.up = query.has("up") ? query.get("up") === "1" : UPWARD.has(f.sort);
  return f;
}

function filtersToHash(f) {
  const q = new URLSearchParams();
  if (f.purpose !== "any") q.set("purpose", f.purpose);
  if (f.q) q.set("q", f.q);
  for (const p of f.publishers) q.append("publisher", p);
  for (const c of f.can) q.append("can", c);
  for (const [key] of SELECTS) if (f[key]) q.set(key, f[key]);
  for (const [key] of SWITCHES) if (f[key]) q.set(key, "1");
  if (f.sort !== "score") q.set("sort", f.sort);
  if (f.up !== UPWARD.has(f.sort)) q.set("up", f.up ? "1" : "0");
  return `#/models${q.size ? `?${q}` : ""}`;
}

const purposeFilters = (p) => ({
  ...readFilters(new URLSearchParams()), purpose: p?.id ?? "any",
  ...(p && {
    kind: p.kind, context: p.minContext ? String(p.minContext) : "", sort: SORT_OF[p.sort], up: UPWARD.has(SORT_OF[p.sort]),
    can: p.needs.filter((n) => n in CAPABILITY_NAMES)
  })
});

/** "yes", "no", or "unknown" when a value that a filter needs is missing. */
function fits({ model: m, verdict: v }, f) {
  const st = m.stats;
  let unknown = false;
  let no = false;
  const need = (value, test) => {
    if (value === null || value === undefined) unknown = true;
    else if (!test(value)) no = true;
  };
  const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.every((w) => m.id.toLowerCase().includes(w))) no = true;
  if (f.kind && m.kind !== f.kind) no = true;
  if (f.topic && !m.topics.includes(f.topic)) no = true;
  if (f.callable && st.now?.outcome === "unavailable") no = true;
  if (f.publishers.length && !f.publishers.includes(m.publisher)) no = true;
  if (f.free && m.freeEndpoint !== true) no = true;
  if (f.partner && !m.partnerEndpoint) no = true;
  if (f.download && !m.downloadable) no = true;
  if (f.where && (f.where === "api" ? !(m.callStyle === "chat" || m.callStyle === "embed") : m.callStyle !== f.where)) no = true;
  if (f.runtime && m.runtimeStatus !== f.runtime) no = true;
  if (f.now === "none" ? st.now : f.now && (!st.now || (st.now.outcome === "ok") !== (f.now === "ok"))) no = true;
  if (f.verdict && !(v === f.verdict || (f.verdict === "usable" && v === "recommended"))) no = true;
  if (f.score) need(m.intelligence?.value, (x) => x >= Number(f.score));
  if (f.context) need(f.tested && m.context.basis === "claimed" ? null : m.context.value, (x) => x >= Number(f.context));
  if (f.uptime) need(st.uptime.rate, (x) => x >= Number(f.uptime));
  if (f.tools) need(st.tools.rate, (x) => x >= Number(f.tools));
  if (f.multi) need(st.multiStep.rate, (x) => x >= Number(f.multi));
  if (f.ttft) need(st.ttftMs, (x) => x <= Number(f.ttft));
  if (f.tps) need(st.tokensPerSecond, (x) => x >= Number(f.tps));
  if (f.released) need(m.releaseDate, (x) => Date.now() - Date.parse(x) <= Number(f.released) * DAY);
  for (const name of f.can) {
    const c = m.capabilities[name];
    const said = c.claims.map((x) => x.value);
    const claimed = f.tested || said.length === 0 ? null : said.includes(true);
    need(c.measured ?? claimed, (x) => x !== false && x !== "not seen");
  }
  return no ? "no" : unknown ? "unknown" : "yes";
}

async function modelsPage({ query }) {
  let f = readFilters(query);
  let rows = await api(`table?purpose=${encodeURIComponent(f.purpose)}`);
  retired = await api("retired");
  const count = h("b", { role: "status" });
  const hidden = h("span", { className: "soft small" });
  const message = h("span", { className: "problem", role: "alert" });
  const gone = h("div", { role: "status" });
  const best = h("div");
  const figures = h("div", { className: "figures" });
  const progress = h("span", { className: "progress" });
  const testAll = h("button", { type: "button", className: "main", "data-key": "testAll" });
  const head = h("tr");
  const body = h("tbody");
  const controls = h("div");
  const auto = automaticPanel(() => shown.filter((r) => autoTestable(r.model)).map((r) => r.model.id));
  let shown = [];
  let batch = 0;

  const change = (next) => {
    f = { ...f, ...next };
    modelsHash = filtersToHash(f);
    history.replaceState(null, "", modelsHash);
    document.querySelector('nav a[href^="#/models"]').href = modelsHash;
    fill();
  };
  /** For changes that set several controls at once. */
  const reset = async (next) => {
    rows = await api(`table?purpose=${encodeURIComponent(next.purpose)}`);
    change(next);
    drawControls();
  };

  function drawControls() {
    const key = document.activeElement?.getAttribute("data-key");
    const counted = (first, values, least = 1) => {
      const n = new Map();
      for (const v of values) n.set(v, (n.get(v) ?? 0) + 1);
      return [["", first], ...[...n].filter(([v, c]) => c >= least || v === f.topic).sort(([a], [b]) => a.localeCompare(b)).map(([v, c]) => [v, `${v} (${c})`])];
    };
    const choices = { kind: counted("Every kind", rows.map((r) => r.model.kind)), topic: counted("Any topic", rows.flatMap((r) => r.model.topics), 2) };
    const publishers = [...new Set(rows.map((r) => r.model.publisher))].sort();
    const toggle = (list, item) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
    const chip = (key, text, on, press) => {
      const b = h("button", { type: "button", className: "chip", "data-key": key, "aria-pressed": String(on()), onclick: () => { press(); b.setAttribute("aria-pressed", String(on())); } }, text);
      return b;
    };
    const summary = h("summary", {});
    const name = () => { summary.textContent = f.publishers.length === 0 ? "Any" : f.publishers.length === 1 ? f.publishers[0] : `${f.publishers.length} selected`; };
    name();
    controls.replaceChildren(
      h("div", { className: "chips", role: "group", "aria-label": "Purpose" }, h("span", { className: "label" }, "What for"),
        [null, ...rules.presets].map((p) => h("button", {
          type: "button", className: "chip", "data-key": `purpose:${p?.id ?? "any"}`, title: p?.description ?? null, "aria-pressed": String(f.purpose === (p?.id ?? "any")), onclick: () => act(() => reset(purposeFilters(p)), message)
        }, p?.title ?? "Any purpose"))),
      h("div", { className: "filters" },
        h("label", {}, "Name", h("input", { type: "search", "data-key": "q", placeholder: "Search", value: f.q, oninput: (e) => change({ q: e.target.value }) })),
        h("div", { className: "field" }, "Publisher", h("details", { className: "pick" }, summary, h("div", {}, publishers.map((p) => h("label", {},
          h("input", { type: "checkbox", checked: f.publishers.includes(p), onchange: () => { change({ publishers: toggle(f.publishers, p) }); name(); } }), p))))),
        SELECTS.map(([key, label, options]) => h("label", {}, label, h("select", { "data-key": key, onchange: (e) => change({ [key]: e.target.value }) },
          (choices[key] ?? options).map(([v, text]) => h("option", { value: v, selected: v === f[key] }, text)))))),
      h("div", { className: "chips", role: "group", "aria-label": "Must be able to" }, h("span", { className: "label" }, "Must be able to"),
        Object.entries(CAPABILITY_NAMES).map(([key, text]) => chip(`can:${key}`, text, () => f.can.includes(key), () => change({ can: toggle(f.can, key) })))),
      h("div", { className: "chips", role: "group", "aria-label": "More" }, h("span", { className: "label" }, "More"),
        SWITCHES.map(([key, text]) => chip(key, text, () => f[key], () => change({ [key]: !f[key] }))),
        h("button", { type: "button", className: "plain", "data-key": "clear", onclick: () => act(() => reset({ ...purposeFilters(null), kind: "chat" }), message) }, "Clear all filters, show only chat model")));
    if (key) controls.querySelector(`[data-key="${key}"]`)?.focus();
  }

  function fill() {
    const key = document.activeElement?.getAttribute("data-key");
    const answers = rows.map((r) => [r, fits(r, f)]);
    const unknown = answers.filter(([, a]) => a === "unknown").length;
    const get = COLUMNS.find(([k]) => k === f.sort)[2];
    const matching = answers.filter(([, a]) => a === "yes" || (f.unknown && a === "unknown")).map(([r]) => r);
    shown = [...matching].sort((a, b) => {
      const [x, y] = [get(a), get(b)];
      if (x === y) return a.model.id.localeCompare(b.model.id);
      if (x === null) return 1;
      if (y === null) return -1;
      return (x < y ? -1 : 1) * (f.up ? 1 : -1);
    });

    count.textContent = `${shown.length} of ${rows.length} models`;
    const fixed = shown.filter((r) => !testable(r.model)).length;
    hidden.textContent = [
      unknown && !f.unknown && `${unknown} hidden because a filtered value is unknown.`,
      fixed && `${fixed} of these can only be downloaded, so there is nothing to test.`
    ].filter(Boolean).join(" ");
    gone.replaceChildren(...retiredLine(f.q));
    const all = shown.filter((r) => testable(r.model)).map((r) => r.model);
    const ids = all.filter((m) => !checkOf(m.id));
    const requests = ids.reduce((sum, m) => sum + (m.agentCandidate && m.callStyle === "chat" ? 2 : 1), 0);
    testAll.textContent = all.length > 0 && ids.length === 0 ? "Testing…" : `Test these ${ids.length}`;
    testAll.title = status?.keySet ? `One request each, plus a tool call where it applies: at most ${requests} requests` : "Set NVIDIA_API_KEY and start the app again";
    testAll.disabled = !status?.keySet || ids.length === 0;
    testAll.onclick = () => locked(testAll, () => act(() => api("test", { models: ids.map((m) => m.id), suite: "check" }), message));

    const left = (status?.jobs ?? []).filter((j) => j.manual && isOpen(j)).length;
    batch = left === 0 ? 0 : Math.max(batch, left);
    progress.replaceChildren(...(left === 0 ? [] : [
      h("progress", { max: batch, value: batch - left, "aria-label": "Tests done" }), ` ${batch - left} of ${batch} tests done `,
      h("button", { type: "button", "data-key": "stop", onclick: () => act(() => api("stop", {}), message) }, "Stop")
    ]));

    figures.replaceChildren(...keyFigures(rows, shown));
    best.replaceChildren(...bestPick(matching.length ? rows.filter((r) => matching.includes(r)) : []));
    head.replaceChildren(...COLUMNS.map(([k, title]) => h("th", {
      scope: "col", className: k === "name" ? "name" : TEXT.has(k) ? "" : "num", "aria-sort": k === f.sort ? (f.up ? "ascending" : "descending") : null
    }, h("button", { type: "button", "data-key": `sort:${k}`, onclick: () => change({ sort: k, up: f.sort === k ? !f.up : UPWARD.has(k) }) },
      title, h("span", { className: "arrow", "aria-hidden": "true" }, k === f.sort ? (f.up ? " ↑" : " ↓") : " ↕")))));
    body.replaceChildren(...(shown.length ? shown.map(tableRow) : [h("tr", {}, h("td", { colSpan: COLUMNS.length, className: "soft" },
      "No model fits these filters. Loosen one of them, or show unknown values.", lookupLine(f.q, message)))]));
    auto.update();
    if (key && !document.activeElement?.isConnected || document.activeElement === document.body) (document.querySelector(`[data-key="${CSS.escape(key ?? "")}"]`))?.focus({ preventScroll: true });
  }

  function tableRow(r) {
    const m = r.model;
    const st = m.stats;
    return h("tr", {},
      h("td", { className: "name" }, link(m), h("small", {},
        [h("span", { className: "pub" }, m.publisher), " · ", [m.kind !== "chat" && m.kind, m.freeEndpoint === true && "free", m.partnerEndpoint && "partner", m.deprecated && "deprecated"].filter(Boolean).join(", ")])),
      h("td", { className: "num" }, autoTestable(m) && h("input", {
        type: "checkbox", checked: watched(m.id), "data-key": `auto:${m.id}`, "aria-label": `Test ${m.id} automatically`,
        onchange: (e) => auto.watch(e.target.checked ? [...status.settings.watch, m.id] : status.settings.watch.filter((id) => id !== m.id))
      })),
      h("td", { className: "now" }, h("div", {}, h("div", {}, nowCell(m)), testable(m) && testButton(m, message))),
      h("td", {}, h("span", { className: "pill", title: WHERE[m.callStyle][1] }, WHERE[m.callStyle][0]),
        m.runtimeStatus && RUNTIME[m.runtimeStatus] && h("small", {}, RUNTIME[m.runtimeStatus][1])),
      h("td", { className: "why" }, m.callStyle === "chat"
        ? [verdict(r.verdict), limits(r)]
        : [h("span", { className: "soft" }, "Not rated"), h("small", {}, "ratings are for models called with messages")]),
      scoreCell(m), rateCell(st.uptime), rateCell(st.tools), rateCell(st.multiStep),
      h("td", { className: "num" }, seconds(st.ttftMs), st.ttftCount > 0 && h("small", {}, `${st.ttftCount} ${st.ttftCount === 1 ? "answer" : "answers"}`)),
      h("td", { className: "num" }, st.tokensPerSecond ?? NONE), contextCell(m),
      h("td", { className: "num" }, m.monthlyCalls?.toLocaleString("en-US") ?? NONE),
      h("td", { className: "num" }, m.releaseDate?.slice(0, 10) ?? NONE),
      h("td", { className: "num" }, h("input", {
        type: "checkbox", checked: compare.has(m.id), "data-key": `compare:${m.id}`, "aria-label": `Compare ${m.id}`, onchange: (e) => {
          if (e.target.checked && compare.size >= 4) {
            e.target.checked = false;
            message.textContent = "Four models are the most that can be compared at once.";
            return;
          }
          if (e.target.checked) compare.add(m.id);
          else compare.delete(m.id);
          saveCompare();
          showCompare();
        }
      })));
  }

  const compareLink = h("a", { href: "#/compare" });
  const showCompare = () => {
    compareLink.hidden = compare.size < 2;
    compareLink.textContent = `Compare ${compare.size} models`;
  };

  const refreshList = h("button", {
    type: "button", "data-key": "refresh", onclick: () => act(async () => {
      refreshList.disabled = true;
      refreshList.textContent = "Reading the list…";
      try {
        await api("refresh", {});
      } finally {
        refreshList.disabled = false;
        refreshList.textContent = "Refresh model list";
      }
    }, message)
  }, "Refresh model list");

  refreshPage = async (newResults) => {
    if (newResults) rows = await api(`table?purpose=${encodeURIComponent(f.purpose)}`);
    fill();
  };
  modelsHash = filtersToHash(f);
  drawControls();
  fill();
  showCompare();
  return [
    h("h1", { className: "unseen" }, "Models on NVIDIA NIM"),
    h("section", { className: "panel filterbox", "aria-label": "Filters" }, h("button", {
      type: "button", className: "opener", "aria-expanded": "false", onclick: (e) => {
        const open = e.currentTarget.parentElement.classList.toggle("open");
        e.currentTarget.setAttribute("aria-expanded", String(open));
      }
    }, "Filters"), controls),
    auto.element,
    best,
    figures,
    h("div", { className: "row bar" }, count, testAll, progress, h("span", { className: "gap" }), compareLink, refreshList),
    h("p", { className: "under" }, hidden, " ", message),
    gone,
    h("div", { className: "scroll tall" }, h("table", { className: "models" }, h("thead", {}, head), body)),
    howToRead(rules.thresholds)
  ];
}

/** The four numbers worth seeing before any filter is touched. */
function keyFigures(rows, shown) {
  const models = rows.map((r) => r.model);
  const answering = models.filter((m) => m.stats.now?.outcome === "ok");
  const withChat = answering.filter((m) => m.callStyle === "chat");
  const smartest = withChat.filter((m) => m.intelligence).sort((a, b) => b.intelligence.value - a.intelligence.value)[0];
  const fastest = withChat.filter((m) => m.stats.ttftMs !== null).sort((a, b) => a.stats.ttftMs - b.stats.ttftMs)[0];
  const card = (label, main, detail, big = true) =>
    h("div", { className: "figure" }, h("span", { className: "label" }, label), h("b", { className: big ? null : "name" }, main), detail && h("small", {}, detail));
  return [
    card("Shown", String(shown.length), `of ${rows.length} models in NVIDIA's catalogue`),
    card("Answering now", String(answering.length), `${models.filter((m) => m.stats.now).length} checked, the rest not tested`),
    smartest
      ? card("Smartest that answers", link(smartest, smartest.name), `${smartest.intelligence.value.toFixed(1)} on the Epoch index`, false)
      : card("Smartest that answers", NONE, "no scored model has answered yet", false),
    fastest
      ? card("Fastest answer", link(fastest, fastest.name), `first token in ${seconds(fastest.stats.ttftMs)}`, false)
      : card("Fastest answer", NONE, "no speed measured yet", false)
  ];
}

/** Taken-down models whose name fits the search. */
function retiredLine(query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length === 0 ? [] : retired.filter((r) => words.every((w) => r.name.toLowerCase().includes(w)));
  return found.length === 0 ? [] : [h("section", { className: "panel retired", "aria-label": "Taken down by NVIDIA" },
    h("b", {}, "Taken down by NVIDIA"), h("ul", {}, found.map((r) => h("li", {}, h("code", {}, r.name), ` ended ${r.endedOn}`))))];
}

/** A name that is not in the catalogue may be one NVIDIA has taken down. It will say so itself. */
function lookupLine(query, message) {
  const name = query.trim();
  if (!/^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.:-]*$/.test(name) || retired.some((r) => r.name === name)) return null;
  const answer = h("span");
  const button = h("button", {
    type: "button", disabled: !status?.keySet,
    title: status?.keySet ? null : "Set NVIDIA_API_KEY and start the app again",
    onclick: () => act(async () => {
      button.disabled = true;
      button.textContent = "Asking NVIDIA…";
      try {
        const r = await api("lookup", { name });
        answer.replaceChildren(r.state === "retired"
          ? `NVIDIA took ${r.name} down on ${r.endedOn}.`
          : r.state === "answers" ? `${r.name} still answers, although it is not in the catalogue.`
          : r.state === "unknown" ? `NVIDIA does not know ${r.name}.`
          : `NVIDIA answered: ${r.detail}`);
        button.remove();
      } finally {
        button.disabled = false;
        button.textContent = "Ask NVIDIA about this name";
      }
    }, message)
  }, "Ask NVIDIA about this name");
  return h("div", { className: "row", style: "margin-top:10px" }, button, answer);
}

/** The best model that fits, in one line. `fitting` is ordered best first. */
function bestPick(fitting) {
  const passed = fitting.filter((r) => r.verdict === "recommended" || r.verdict === "usable");
  const ready = fitting.filter((r) => r.verdict === "not-enough-data" && r.model.stats.now?.outcome === "ok" && !isSlow(r.model) && [null, "ok"].includes(r.model.stats.now.tool));
  const list = passed.length ? passed : ready;
  if (list.length === 0) return [];
  const [first, ...rest] = list;
  const backups = [...rest.filter((r) => r.model.publisher !== first.model.publisher), ...rest.filter((r) => r.model.publisher === first.model.publisher)].slice(0, 2);
  const m = first.model;
  return [h("section", { className: "best", "aria-label": "Best model for these filters" }, h("div", {},
    h("span", { className: "label" }, passed.length ? "Best for these filters" : "Early result"),
    h("strong", {}, link(m)),
    passed.length ? verdict(first.verdict) : h("span", { className: "soft small" }, `answered its latest check, ${m.stats.uptime.total} of ${rules.thresholds.minHeartbeats} automatic checks so far`),
    h("span", { className: "gap" }),
    backups.length > 0 && h("span", { className: "small" }, h("span", { className: "label" }, "If it fails "), backups.flatMap((b, i) => [i > 0 ? ", " : "", link(b.model, b.model.name)])),
    copyButton("Copy model ID", m.id)))];
}

const limits = (finding) => {
  const open = finding.reasons.filter((r) => r.level !== "good");
  const samples = open.filter((r) => r.samples).map((r) => r.samples);
  // Once a model is ruled out, missing samples no longer matter.
  const out = finding.verdict === "avoid" || finding.verdict === "does-not-fit";
  const text = [
    ...open.filter((r) => !r.samples && !(out && r.level === "unknown")).map((r) => r.text),
    samples.length && !out ? samples.join(", ") : ""
  ].filter(Boolean).join(". ");
  return text && h("span", { className: "sub" }, text);
};

// ---------- Automatic tests and stored data ----------

const every = (minutes) => (minutes === 0 ? "off" : minutes < 60 ? `every ${minutes} minutes` : minutes === 60 ? "every hour" : minutes < 1440 ? `every ${minutes / 60} hours`
  : { 1440: "daily", 10080: "weekly", 43200: "monthly" }[minutes]);
const days = (n) => (n === 1 ? "1 day" : `${n} days`);
const results = (n) => (n === 1 ? "1 stored value" : `${n.toLocaleString("en-US")} stored values`);

function automaticPanel(shownIds) {
  const message = h("span", { className: "problem", role: "alert" });
  const line = h("div", { className: "row" });
  const settings = h("div", { className: "settings" });
  const ask = h("div", { role: "alert" });
  const element = h("section", { className: "panel automatic", "aria-label": "Automatic tests" }, line, message, settings, ask);
  settings.hidden = true;
  const toggle = h("button", {
    type: "button", "data-key": "settings", "aria-expanded": "false", onclick: () => {
      settings.hidden = !settings.hidden;
      toggle.setAttribute("aria-expanded", String(!settings.hidden));
      if (settings.hidden) ask.replaceChildren();
    }
  }, "Intervals and stored data");
  let plan = null;
  let drawn = "";

  const load = async () => {
    plan = await api("plan");
    update(true);
  };
  const save = (change) => act(async () => {
    plan = await api("settings", change);
    status.settings = plan.settings;
    await refreshPage?.(change.keepDays !== undefined);
    update(true);
  }, message);

  /** Deleting cannot be undone, so it always takes a second click. */
  const confirm = (text, yes, action, cancel = () => {}) => {
    const done = () => ask.replaceChildren();
    ask.replaceChildren(h("div", { className: "row confirm" }, h("span", {}, text),
      h("button", { type: "button", className: "danger", onclick: () => { done(); void action(); } }, yes),
      h("button", { type: "button", onclick: () => { done(); cancel(); } }, "Cancel")));
    ask.querySelector("button:last-child").focus();
  };

  const keep = async (select) => {
    const next = Number(select.value);
    const { olderThanKeep } = await api(`plan?keepDays=${next}`);
    if (olderThanKeep === 0) return save({ keepDays: next });
    confirm(`Keeping ${days(next)} deletes ${results(olderThanKeep)}. This cannot be undone.`, "Delete and save", () => save({ keepDays: next }), () => update(true));
  };

  function warnings({ every: e, keepDays }) {
    const fit = e.availability ? Math.floor((keepDays * 1440) / e.availability) : 0;
    return [
      e.availability > 0 && fit < rules.thresholds.minHeartbeats && `Only ${fit} availability checks fit into ${days(keepDays)}, and a verdict needs ${rules.thresholds.minHeartbeats}.`,
      e.availability === 0 && "Without availability checks there is no uptime and no verdict.",
      e.tools > keepDays * 1440 && "Tool-calling results expire before the next test.",
      e.capabilities > keepDays * 1440 && "Measured capabilities and context windows expire before the next test."
    ].filter(Boolean);
  }

  function update(force = false) {
    if (!status) return;
    const { settings: now, automatic } = status;
    const state = JSON.stringify([now, automatic, status.keySet, shownIds(), plan?.stored, plan?.requestsPerDay]);
    if (!force && state === drawn) return;
    drawn = state;
    const picked = now.watch.length;
    const add = shownIds().filter((id) => !now.watch.includes(id));
    line.replaceChildren(...[
      h("b", {}, "Automatic tests"), h("span", { className: `state ${automatic ? "on" : ""}` }, automatic ? "Running" : "Off"),
      h("span", {}, picked === 0 ? "No model picked yet" : `${picked} ${picked === 1 ? "model" : "models"} picked`,
        picked > 0 && plan && h("span", { className: "soft" }, `, about ${plan.requestsPerDay.toLocaleString("en-US")} requests a day`)),
      h("span", { className: "gap" }), toggle,
      add.length > 0 && h("button", { type: "button", "data-key": "addShown", onclick: () => watch([...now.watch, ...add]) }, `Add these ${add.length}`),
      picked > 0 && h("button", { type: "button", "data-key": "removeAll", onclick: () => watch([]) }, "Remove all"),
      h("button", {
        type: "button", className: automatic ? "danger" : "main", "data-key": "startStop", disabled: !status.keySet || (!automatic && picked === 0),
        title: !status.keySet ? "Set NVIDIA_API_KEY and start the app again" : picked === 0 ? "Pick models in the Auto column first" : null,
        onclick: () => act(() => api("automatic", { on: !automatic }), message)
      }, automatic ? "Stop" : "Start")
    ].filter(Boolean));
    if (!plan) return;
    const focus = document.activeElement?.getAttribute("data-key");
    const choice = (key, label, values, current, show, onchange) => h("label", {}, label, h("select", { "data-key": key, onchange },
      values.map((v) => h("option", { value: v, selected: v === current }, show(v)))));
    settings.replaceChildren(
      h("div", { className: "filters" },
        choice("everyAvailability", "Availability", plan.intervals.availability, now.every.availability, every, (e) => save({ every: { availability: Number(e.target.value) } })),
        choice("everyTools", "Tool calling", plan.intervals.tools, now.every.tools, every, (e) => save({ every: { tools: Number(e.target.value) } })),
        choice("everyCapabilities", "Capabilities and context", plan.intervals.capabilities, now.every.capabilities, every, (e) => save({ every: { capabilities: Number(e.target.value) } })),
        choice("keepDays", "Keep results for", plan.keepChoices, now.keepDays, days, (e) => void keep(e.target))),
      ...warnings(now).map((text) => h("p", { className: "hint" }, text)),
      h("div", { className: "row" }, h("span", { className: "soft small" }, `${results(plan.stored)}. Older ones are deleted by themselves, and so are models a day after they leave NVIDIA's list.`),
        plan.stored > 0 && h("button", {
          type: "button", "data-key": "clearResults", onclick: () => confirm(`Delete all ${results(plan.stored)} of all models? This cannot be undone.`, "Delete all results", () => act(async () => {
            await api("clear", {});
            await load();
            await refreshPage?.(true);
          }, message))
        }, "Delete all results")));
    if (focus) settings.querySelector(`[data-key="${focus}"]`)?.focus({ preventScroll: true });
  }

  const watch = (ids) => save({ watch: ids });
  void load().catch((error) => { message.textContent = error.message; });
  return { element, update: () => update(), watch, reload: load };
}

function howToRead(t) {
  return h("details", {}, h("summary", {}, "How the verdict is made"),
    h("p", {}, `Recommended means every rule is passed: at least ${percent(t.uptime.good)} uptime, ${percent(t.tools.good)} correct tool calls and ${percent(t.multiStep.good)} finished multi-step tasks, as far as the purpose needs them. `,
      `Usable with limits starts at ${percent(t.uptime.usable)}, ${percent(t.tools.usable)} and ${percent(t.multiStep.usable)}. Below that a model is marked Avoid.`),
    h("p", {}, `A rate counts only from ${t.minHeartbeats} availability checks, ${t.minToolTasks} tool tasks and ${t.minMultiStep} multi-step tasks on. Requests that failed because of our own quota, key or connection are not counted. All limits are in `, h("code", {}, "rules/presets.json"), "."));
}

function copyButton(label, text, primary = false) {
  return h("button", {
    type: "button", className: primary ? "main" : "", onclick: async (e) => {
      const button = e.currentTarget;
      try {
        await navigator.clipboard.writeText(text);
        button.textContent = "Copied";
      } catch {
        button.textContent = "Copying is blocked";
      }
      setTimeout(() => { button.textContent = label; }, 1600);
    }
  }, label);
}

// ---------- Compare ----------

function capabilityText(c) {
  if (c.measured !== null) return [value(c.measured), h("small", {}, "measured")];
  if (c.claims.length === 0) return NONE;
  const said = new Set(c.claims.map((x) => String(x.value)));
  return said.size > 1 ? ["sources disagree"] : [value(c.claims[0].value), h("small", {}, "claimed, not tested")];
}

async function comparePage() {
  const all = await api("models");
  const models = [...compare].map((id) => all.find((m) => m.id === id)).filter(Boolean);
  if (models.length < 2) {
    return [h("h1", {}, "Compare"), h("p", {}, "Select two to four models in ", h("a", { href: modelsHash }, "Models"), " to see them side by side.")];
  }
  const rate = (r) => (r.rate === null ? NONE : [percent(r.rate), h("small", {}, `${r.ok} of ${r.total}`)]);
  const rows = [
    ["Intelligence (ECI)", (m) => (m.intelligence ? [m.intelligence.value.toFixed(1), h("small", {}, `range ${m.intelligence.low?.toFixed(1)}–${m.intelligence.high?.toFixed(1)}`)] : "no score")],
    models.some((m) => m.artificialAnalysis) && ["Artificial Analysis", (m) => m.artificialAnalysis?.value ?? "no score"],
    ["Right now", nowCell], ["Uptime", (m) => rate(m.stats.uptime)], ["Uptime, last 24 hours", (m) => rate(m.stats.uptime24h)],
    ["Tool-call success", (m) => rate(m.stats.tools)], ["Multi-step success", (m) => rate(m.stats.multiStep)],
    ["First token, typical", (m) => seconds(m.stats.ttftMs)], ["First token, slowest 5%", (m) => seconds(m.stats.ttftSlowMs)],
    ["Tokens per second", (m) => m.stats.tokensPerSecond ?? NONE],
    ["Context window", (m) => (m.context.value === null ? NONE : [m.context.value.toLocaleString("en-US"), h("small", {}, m.context.basis)])],
    ...Object.entries(CAPABILITY_NAMES).map(([key, name]) => [name, (m) => capabilityText(m.capabilities[key])]),
    ["Labelled “Free Endpoint”", (m) => (m.freeEndpoint === null ? NONE : value(m.freeEndpoint))],
    ["Calls last month", (m) => m.monthlyCalls?.toLocaleString("en-US") ?? NONE],
    ["Released", (m) => m.releaseDate ?? NONE]
  ].filter(Boolean);
  return [
    h("h1", {}, "Compare"),
    h("div", { className: "scroll" }, h("table", {},
      h("thead", {}, h("tr", {}, h("td"), models.map((m) => h("th", { scope: "col" }, link(m), h("br"), h("button", {
        type: "button", "aria-label": `Remove ${m.id}`, onclick: () => { compare.delete(m.id); saveCompare(); void draw(); }
      }, h("span", { className: "small" }, "Remove")))))),
      h("tbody", {}, rows.map(([name, show]) => h("tr", {}, h("th", { scope: "row" }, name), models.map((m) => h("td", {}, show(m))))))))
  ];
}

// ---------- Changes ----------

function changeText(c) {
  if (c.type === "added") return "New on the list";
  if (c.type === "removed") return "No longer offered";
  if (c.type === "returned") return "Offered again";
  return `${FIELD_NAMES[c.field] ?? c.field}: ${value(c.oldValue)} → ${value(c.newValue)} (${SOURCE_NAMES[c.source] ?? c.source})`;
}

const changeLog = (changes, withName) => h("ul", { className: "log" }, changes.map((c) => h("li", {},
  h("span", { className: "soft small" }, when(c.at)),
  h("span", {}, withName && [link({ id: c.modelId }), h("br")], changeText(c)))));

async function changesPage() {
  const changes = await api("changes");
  return [
    h("h1", {}, "Changes"),
    h("p", { className: "soft" }, "Models that came or went, and values that changed in a source or in our own tests."),
    changes.length ? changeLog(changes, true) : h("p", {}, "Nothing has changed since the first reading. That reading is the starting point.")
  ];
}

// ---------- One model ----------

async function modelPage({ id }) {
  const d = await api(`model?id=${encodeURIComponent(id)}`);
  const m = d.model;
  const st = m.stats;
  const fact = (name, main, detail) => h("div", {}, h("dt", {}, name), h("dd", {}, main, detail && h("small", {}, detail)));
  const rate = (name, r) => fact(name, r.rate === null ? NONE : percent(r.rate), r.rate === null ? "no samples" : `${r.ok} of ${r.total}`);
  const chat = m.callStyle === "chat" && m.kind === "chat";
  const suites = chat ? ["agent", "capability", "context"] : [];
  const kept = status?.settings.keepDays ?? 7;
  const said = m.runtimeStatus && RUNTIME[m.runtimeStatus];

  return [
    h("h1", {}, m.id),
    h("div", { className: "row" },
      copyButton("Copy model ID", m.id),
      h("a", { href: m.cardUrl, rel: "noreferrer" }, "Page at NVIDIA"),
      h("span", { className: "soft small" }, [
        m.listed ? null : `No longer offered, last seen ${when(m.lastSeen)}`,
        m.title !== m.name ? m.title : null, m.kind,
        m.freeEndpoint === true ? "labelled “Free Endpoint”" : m.partnerEndpoint ? "partner endpoint" : null,
        m.downloadable ? "can be downloaded" : null,
        m.license, m.releaseDate && `released ${m.releaseDate}`, m.deprecatedAt && `ends ${m.deprecatedAt}`
      ].filter(Boolean).join(" · "))),
    m.description && h("p", { className: "soft" }, m.description),
    h("dl", { className: "facts" },
      fact("How to call", WHERE[m.callStyle][0], m.endpoint ? m.endpoint.url.replace(/^https:\/\//, "") : WHERE[m.callStyle][1]),
      said && fact("NVIDIA says", said[1], "from its own list of services, not from a test"),
      fact("Intelligence (ECI)", m.intelligence?.value.toFixed(1) ?? NONE, m.intelligence ? `as “${m.intelligence.scoredName}”` : "no published score"),
      m.artificialAnalysis && fact("Artificial Analysis", m.artificialAnalysis.value, `as “${m.artificialAnalysis.scoredName}”`),
      rate("Uptime", st.uptime),
      chat && [rate("Tool-call success", st.tools), rate("Multi-step success", st.multiStep)],
      fact("First token", seconds(st.ttftMs), st.ttftSlowMs === null ? (st.ttftCount ? `typical of ${st.ttftCount}` : "no answers yet") : `typical, slowest 5% from ${seconds(st.ttftSlowMs)}`),
      chat && fact("Context window", m.context.value === null ? NONE : tokens(m.context.value), m.context.basis ?? "not known")),
    testable(m) && testPanel(m, suites),
    h("h2", {}, `${m.callStyle === "address" ? "Address checks" : "Uptime"}, last ${days(kept)}`), dayStrip(d.heartbeats, kept),
    m.callStyle !== "address" && [h("h2", {}, `Time to first token, last ${days(kept)}`), latencyChart(d.heartbeats, kept)],
    chat && [h("h2", {}, "Claimed and measured"), claimsTable(d)],
    Object.keys(d.tasks).length > 0 && [h("h2", {}, `Tool-calling tasks, last ${days(kept)}`), taskTable(d.tasks)],
    Object.keys(st.failures).length > 0 && [h("h2", {}, `Types of error, last ${days(kept)}`), failureChart(st.failures)],
    d.recentFailures.length > 0 && [h("h2", {}, "Latest problems"), h("div", { className: "scroll" }, h("table", {},
      h("thead", {}, h("tr", {}, ["When", "Test", "Result", "Detail"].map((t) => h("th", { scope: "col" }, t)))),
      h("tbody", {}, d.recentFailures.map((p) => h("tr", {}, h("td", {}, when(p.at)), h("td", {}, TASKS[p.task] ?? SUITE_NAMES[p.suite]),
        h("td", {}, OUTCOMES[p.outcome] ?? p.outcome), h("td", { className: "why" }, p.detail || NONE))))))],
    d.snippets.length > 0 && [h("h2", {}, "Use it"), codePanel(d.snippets)],
    d.changes.length > 0 && [h("h2", {}, "Changes"), changeLog(d.changes, false)]
  ].flat(Infinity).filter(Boolean);
}

function testPanel(m, suites) {
  const message = h("span", { className: "problem", role: "alert" });
  const open = jobsOf(m.id);
  const last = (status?.jobs ?? []).find((j) => j.modelId === m.id && j.finishedAt && j.suite !== "quick" && j.suite !== "heartbeat");
  const start = (suite) => act(() => api("test", { models: [m.id], suite }), message);
  const off = (suite) => !status?.keySet || open.some((j) => suite === "all" || j.suite === suite);
  const clear = h("span", { className: "row" });
  const askFirst = h("button", {
    type: "button", onclick: () => clear.replaceChildren("Delete all results of this model? This cannot be undone.",
      h("button", { type: "button", className: "danger", onclick: () => act(async () => { await api("clear", { model: m.id }); await draw(); }, message) }, "Delete"),
      h("button", { type: "button", onclick: () => clear.replaceChildren(askFirst) }, "Cancel"))
  }, "Delete results");
  clear.append(askFirst);
  return [
    h("div", { className: "row tests" }, h("div", { className: "nowbox" }, nowCell(m)),
      testable(m) && testButton(m, message, m.callStyle === "address" ? "Check the address" : "Test now"),
      suites.map((suite) => h("button", { type: "button", disabled: off(suite), onclick: () => start(suite) }, SUITE_NAMES[suite])),
      suites.length > 0 && h("button", { type: "button", disabled: off("all"), onclick: () => start("all") }, "Test everything"),
      open.some((j) => j.manual) && h("button", { type: "button", onclick: () => act(() => api("stop", {}), message) }, "Stop"), clear),
    h("p", { className: "under" }, !status?.keySet && "Set NVIDIA_API_KEY and start the app again to run tests. ",
      last && h("span", { className: "soft small" }, `${SUITE_NAMES[last.suite]}, ${ago(last.finishedAt)}: ${last.summary}`), " ", message)
  ];
}

function claimsTable({ model: m, measurements }) {
  const claimed = (claims) => (claims.length ? claims.map((c) => h("div", {}, `${value(c.value)} `, h("span", { className: "soft small" }, SOURCE_NAMES[c.source]))) : NONE);
  const row = (name, claims, found, detail, at) => h("tr", {}, h("th", { scope: "row" }, name), h("td", {}, claimed(claims)),
    h("td", {}, found, at && h("small", {}, ago(at))), h("td", { className: "why" }, detail || NONE));
  const output = measurements.find((x) => x.field === "outputLimit");
  const c = m.context;
  return h("div", { className: "scroll" }, h("table", {},
    h("thead", {}, h("tr", {}, ["", "Claimed", "Measured", "How it was measured"].map((t) => h("th", { scope: "col" }, t)))),
    h("tbody", {},
      row("Context window", c.claims, c.basis === "measured" ? value(c.value) : c.basis === "at least" ? `at least ${value(c.value)}` : "not yet", c.detail, c.measuredAt),
      output && row("Output limit", [], value(output.value), output.detail, output.measuredAt),
      Object.entries(CAPABILITY_NAMES).map(([key, name]) => {
        const x = m.capabilities[key];
        return row(name, x.claims, x.measured === null ? "not yet" : value(x.measured), x.detail, x.measuredAt);
      }))));
}

function taskTable(tasks) {
  return h("div", { className: "scroll" }, h("table", {},
    h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Task"), h("th", { scope: "col", className: "num" }, "Correct"), h("th", { scope: "col" }, "Everything else"))),
    h("tbody", {}, Object.entries(tasks).map(([task, outcomes]) => {
      const others = Object.entries(outcomes).filter(([o]) => o !== "ok");
      return h("tr", {}, h("th", { scope: "row" }, TASKS[task] ?? task), h("td", { className: "num" }, outcomes.ok ?? 0),
        h("td", {}, others.map(([o, n]) => `${OUTCOMES[o] ?? o}: ${n}`).join(", ") || NONE));
    }))));
}

/** How often each thing went wrong. The numbers stand next to the bars, so it is its own table. */
function failureChart(failures) {
  const rows = Object.entries(failures).sort((a, b) => b[1] - a[1]);
  const most = rows[0][1];
  return h("div", { className: "panel" }, h("table", { className: "bars" },
    h("thead", { className: "unseen" }, h("tr", {}, ["Error", "Times"].map((t) => h("th", { scope: "col" }, t)))),
    h("tbody", {}, rows.map(([name, n]) => {
      const bar = h("i");
      bar.style.width = `${(n / most) * 100}%`;
      return h("tr", {}, h("th", { scope: "row" }, OUTCOMES[name] ?? name), h("td", {}, h("div", {}, bar, h("span", {}, n))));
    }))));
}

function codePanel(items) {
  const code = h("code");
  const copy = h("span");
  const buttons = items.map((item) => h("button", { type: "button", onclick: () => show(item) }, item.title));
  const show = (item) => {
    code.textContent = item.code;
    copy.replaceChildren(copyButton("Copy", item.code));
    buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(items[i] === item)));
  };
  show(items[0]);
  return h("div", {}, h("div", { className: "tabs" }, buttons, copy), h("pre", { tabIndex: 0 }, code));
}

// ---------- Charts ----------

function showTip(event, title, text) {
  tip.replaceChildren(h("b", {}, title), text);
  tip.hidden = false;
  const box = tip.getBoundingClientRect();
  tip.style.left = `${Math.max(8, Math.min(innerWidth - box.width - 8, event.clientX + 14))}px`;
  tip.style.top = `${event.clientY + box.height + 24 > innerHeight ? event.clientY - box.height - 12 : event.clientY + 16}px`;
}
const hideTip = () => { tip.hidden = true; };

const dataTable = (title, columns, rows) => h("details", {}, h("summary", {}, title), h("div", { className: "scroll" }, h("table", {},
  h("thead", {}, h("tr", {}, columns.map((c) => h("th", { scope: "col" }, c)))),
  h("tbody", {}, rows.map((r) => h("tr", {}, r.map((c) => h("td", {}, c))))))));

function dayStrip(heartbeats, kept) {
  const key = (t) => new Date(t).toLocaleDateString("sv-SE");
  const perDay = new Map();
  for (let i = kept - 1; i >= 0; i -= 1) perDay.set(key(Date.now() - i * DAY), { ok: 0, total: 0 });
  for (const b of heartbeats) {
    const day = perDay.get(key(b.at));
    if (!day || b.ours) continue;
    day.total += 1;
    if (b.outcome === "ok") day.ok += 1;
  }
  const t = rules.thresholds.uptime;
  const level = (d) => (d.total === 0 ? "" : d.ok / d.total >= t.good ? "good" : d.ok / d.total >= t.usable ? "limit" : "bad");
  const text = (d) => (d.total === 0 ? "No test" : `${percent(d.ok / d.total)} (${d.ok} of ${d.total})`);
  const entries = [...perDay];
  const W = chartWidth();
  const cellWidth = Math.min(60, W / kept);
  const svg = s("svg", { viewBox: `0 0 ${W} 60`, role: "img", "aria-label": `Uptime per day. ${entries.filter(([, d]) => d.total).length} of ${kept} days have tests.` });
  entries.forEach(([name, d], i) => {
    const cell = s("rect", { class: `day ${level(d)}`, x: i * cellWidth + 1, y: 1, width: cellWidth - 2, height: 36, rx: Math.min(4, cellWidth / 4) });
    cell.addEventListener("pointermove", (e) => showTip(e, text(d), name));
    cell.addEventListener("pointerleave", hideTip);
    svg.append(cell);
  });
  const label = (x, anchor, name) => { const el = s("text", { x, y: 55, "text-anchor": anchor }); el.textContent = name; svg.append(el); };
  if (kept > 3) label(1, "start", entries[0][0]);
  label(kept * cellWidth - 1, "end", "today");
  const key2 = (color, name) => h("li", {}, (() => { const i = h("i"); i.style.background = color; return i; })(), name);
  return h("div", { className: "panel" }, svg,
    h("ul", { className: "legend" }, key2("var(--good)", `${percent(t.good)} or more`), key2("var(--warn)", `${percent(t.usable)} or more`), key2("var(--bad)", "less"), h("li", {}, "outline: no test")),
    dataTable("Show as a table", ["Day", "Uptime"], entries.filter(([, d]) => d.total).reverse().map(([name, d]) => [name, text(d)])));
}

/** Charts are drawn in the width they get, so that their text keeps its size. */
const chartWidth = () => Math.max(260, document.querySelector("main").clientWidth - 42);

function latencyChart(heartbeats, kept) {
  const from = Date.now() - kept * DAY;
  const points = heartbeats.filter((b) => !b.ours && Date.parse(b.at) >= from).map((b) => ({ ...b, t: Date.parse(b.at) }));
  const timed = points.filter((p) => p.outcome === "ok" && p.ttftMs !== null);
  if (points.length === 0) return h("p", { className: "soft" }, "No automatic checks in this period. Pick the model in the Auto column and start the automatic tests to see a history.");
  const [W, H, L, R, T, B] = [chartWidth(), 220, 48, 8, 10, 26];
  const top = Math.max(1000, ...timed.map((p) => p.ttftMs));
  const step = [250, 500, 1000, 2000, 5000, 10_000, 20_000, 50_000, 100_000].find((n) => top / n <= 5) ?? 200_000;
  const max = Math.ceil(top / step) * step;
  const x = (at) => L + ((at - from) / (kept * DAY)) * (W - L - R);
  const y = (ms) => H - B - (ms / max) * (H - T - B);
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Time to first token, ${timed.length} answers and ${points.length - timed.length} failed requests.` });
  const text = (px, py, anchor, words) => { const el = s("text", { x: px, y: py, "text-anchor": anchor }); el.textContent = words; svg.append(el); };
  for (let v = 0; v <= max; v += step) {
    svg.append(s("line", { class: "grid", x1: L, x2: W - R, y1: y(v), y2: y(v) }));
    text(L - 8, y(v) + 4, "end", `${v / 1000} s`);
  }
  const marks = W < 500 ? 3 : 6;
  for (let i = 0; i <= marks; i += 1) {
    const at = from + (i / marks) * kept * DAY;
    const name = kept === 1 ? new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : new Date(at).toLocaleDateString([], { month: "short", day: "numeric" });
    text(x(at), H - 6, i === 0 ? "start" : i === marks ? "end" : "middle", i === marks ? "now" : name);
  }
  // A line only joins neighbouring tests. A pause stays a gap.
  const pause = Math.max(3 * (status?.settings.every.availability || 30), 90) * 60_000;
  const runs = [];
  for (const p of points) {
    const run = runs.at(-1);
    if (p.outcome !== "ok" || p.ttftMs === null) runs.push([]);
    else if (run?.length && p.t - run.at(-1).t <= pause) run.push(p);
    else runs.push([p]);
  }
  for (const run of runs) {
    if (run.length === 1) svg.append(s("circle", { class: "lone", cx: x(run[0].t), cy: y(run[0].ttftMs), r: 4 }));
    if (run.length > 1) svg.append(s("path", { class: "trace", d: run.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)} ${y(p.ttftMs).toFixed(1)}`).join("") }));
  }
  for (const p of points.filter((q) => q.outcome !== "ok")) svg.append(s("path", { class: "fail", d: `M${x(p.t) - 5} ${H - B}h10l-5 -9z` }));
  const cross = s("line", { class: "cross", y1: T, y2: H - B, visibility: "hidden" });
  svg.append(cross);
  svg.addEventListener("pointermove", (e) => {
    const box = svg.getBoundingClientRect();
    const at = ((e.clientX - box.left) / box.width) * W;
    const p = points.reduce((best, q) => (Math.abs(x(q.t) - at) < Math.abs(x(best.t) - at) ? q : best));
    cross.setAttribute("x1", x(p.t));
    cross.setAttribute("x2", x(p.t));
    cross.setAttribute("visibility", "visible");
    showTip(e, p.outcome === "ok" ? seconds(p.ttftMs) : OUTCOMES[p.outcome] ?? p.outcome, when(p.at));
  });
  svg.addEventListener("pointerleave", () => { cross.setAttribute("visibility", "hidden"); hideTip(); });
  return h("div", { className: "panel" }, svg,
    points.length > timed.length && h("p", { className: "small soft" }, "Red triangles are failed requests."),
    dataTable("Show as a table", ["When", "First token", "Tokens per second", "Result"], [...points].reverse().map((p) => [when(p.at), seconds(p.ttftMs), p.tokensPerSecond ?? NONE, p.outcome === "ok" ? "Answered" : OUTCOMES[p.outcome] ?? p.outcome])));
}

// ---------- Status line and updates ----------

let seen = { state: "", outcome: "" };

async function poll() {
  try {
    status = await api("status");
  } catch {
    $("notice").replaceChildren(h("p", {}, "The local server does not answer. Start it again with ", h("code", {}, "npm start"), "."));
    return;
  }
  const failed = status.sources.filter((x) => !x.ok);
  const lines = [];
  if (!status.keySet) lines.push(h("p", {}, "Live tests are off, because ", h("code", {}, "NVIDIA_API_KEY"), " is not set. Set it in your shell and start the app again to measure uptime and tool calling."));
  else if (status.keyRefused) lines.push(h("p", {}, "NVIDIA refuses the API key. Create a new one at build.nvidia.com, set ", h("code", {}, "NVIDIA_API_KEY"), " and start the app again."));
  if (status.refreshing && status.listed === 0) lines.push(h("p", {}, "Reading the model list, cards and scores for the first time…"));
  if (failed.length) {
    lines.push(h("p", {}, `Could not read ${failed.map((x) => `${SOURCE_NAMES[x.source] ?? x.source}${x.lastOkAt ? ` (showing data from ${when(x.lastOkAt)})` : ""}`).join(", ")}: ${failed[0].detail}`));
  }
  $("notice").replaceChildren(...lines);
  const read = status.sources.find((x) => x.source === "nvidia-list")?.lastOkAt;
  $("freshness").textContent = [
    read && `${status.listed} models, list read ${ago(read)}.`,
    status.lastTestAt ? `Last test ${ago(status.lastTestAt)}.` : "No tests yet.",
    status.automatic ? "Automatic tests are running." : "Automatic tests are off."
  ].filter(Boolean).join(" ");

  const outcome = JSON.stringify([status.lastTestAt, status.jobs.map((j) => [j.id, j.finishedAt]), status.sources.map((x) => x.at)]);
  const state = outcome + JSON.stringify([status.jobs.map((j) => j.state), status.automatic, status.settings]);
  if (state !== seen.state) {
    const first = seen.state === "";
    const newResults = outcome !== seen.outcome;
    seen = { state, outcome };
    if (first) return;
    if (refreshPage) await refreshPage(newResults);
    // Never redraw under the hands of somebody who has opened something.
    else if (!main.querySelector("details[open]")) await draw();
    else showStates();
  }
}

addEventListener("hashchange", () => void draw({ focus: true }));
addEventListener("click", (e) => {
  for (const d of document.querySelectorAll("details.pick[open]")) if (!d.contains(e.target)) d.open = false;
});
addEventListener("keydown", (e) => {
  if (e.key === "Escape") for (const d of document.querySelectorAll("details.pick[open]")) d.open = false;
});

await poll();
await draw();
setInterval(() => { for (const el of document.querySelectorAll(".clock")) el.textContent = elapsed(el.dataset.since); }, 1000);
/** Every second while a test runs, also in the background. Otherwise every five seconds while the page is visible. */
let beat = 0;
setInterval(() => {
  beat += 1;
  if (status?.jobs.some(isOpen) || (!document.hidden && beat % 5 === 0)) void poll();
}, 1000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) void poll(); });
