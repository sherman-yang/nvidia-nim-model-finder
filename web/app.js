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
const SORT_NAMES = { intelligence: "intelligence", reliability: "reliability", speed: "speed", context: "context window", popularity: "popularity" };
const OUTCOMES = {
  ok: "Correct", timeout: "Timed out", server_error: "Server error", broken_stream: "Answer cut off by the server", empty: "Empty answer",
  unavailable: "Not available", request_error: "Request refused", rate_limited: "Our rate limit", auth_error: "Key refused",
  network_error: "Our connection", truncated: "Our token limit", no_call: "No tool call", needless_call: "Needless tool call",
  wrong_tool: "Wrong tool", bad_arguments: "Wrong arguments", text_call: "Call written as text", wrong_answer: "Wrong answer", loop: "Endless tool calls"
};
const TASKS = { single_tool: "Call one tool", pick_tool: "Pick the right tool, exact arguments", no_tool: "No tool when none is needed", multi_step: "Two dependent lookups, then the answer" };
const CAPABILITY_NAMES = {
  tools: "Tool calling", structuredOutput: "JSON schema output", vision: "Reads images", reasoning: "Reasoning",
  parallelTools: "Several tools at once", requiredTool: "Obeys a required tool call"
};
const SOURCE_NAMES = { "nvidia-list": "NVIDIA model list", "nvidia-card": "NVIDIA model card", "models.dev": "models.dev", epoch: "Epoch AI", "artificial-analysis": "Artificial Analysis", test: "our test" };
const SUITE_NAMES = { heartbeat: "Availability and speed", agent: "Tool calling", capability: "Capabilities", context: "Context window" };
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
let drawing = 0;
const compare = new Set(JSON.parse(sessionStorage.getItem("compare") ?? "[]"));
const saveCompare = () => sessionStorage.setItem("compare", JSON.stringify([...compare]));

function route() {
  const [path, query = ""] = location.hash.replace(/^#\/?/, "").split("?");
  const [page, ...rest] = path.split("/");
  return { page: page || "find", id: rest.join("/"), query: new URLSearchParams(query) };
}

const PAGES = { find: findPage, models: modelsPage, compare: comparePage, changes: changesPage, model: modelPage };
const TITLES = { find: "Find", models: "All models", compare: "Compare", changes: "Changes" };

async function draw({ focus = false } = {}) {
  const turn = ++drawing;
  const r = route();
  for (const a of document.querySelectorAll("nav a")) {
    if (a.hash === `#/${r.page}`) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  document.title = `${r.id || TITLES[r.page] || "Find"} · NIM Model Finder`;
  let content;
  try {
    rules ??= await api("rules");
    content = await (PAGES[r.page] ?? findPage)(r);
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

// ---------- Find ----------

async function findPage({ query }) {
  const preset = rules.presets.find((p) => p.id === query.get("preset")) ?? rules.presets[0];
  const now = {
    preset: preset.id,
    minContext: query.get("minContext") ?? String(preset.minContext),
    sort: query.get("sort") ?? preset.sort,
    vision: query.get("vision") === "1",
    free: query.get("free") === "1"
  };
  const ask = new URLSearchParams({ preset: now.preset, minContext: now.minContext, sort: now.sort });
  if (now.vision) ask.set("vision", "1");
  if (now.free) ask.set("free", "1");
  const result = await api(`find?${ask}`);

  const go = (change) => {
    // Another purpose brings its own context size and order.
    const next = "preset" in change ? { preset: change.preset, vision: now.vision, free: now.free } : { ...now, ...change };
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(next)) if (v !== false) q.set(k, v === true ? "1" : v);
    location.hash = `#/find?${q}`;
  };
  const select = (name, label, options) => h("select", { "aria-label": label, "data-key": name, onchange: (e) => go({ [name]: e.target.value }) },
    options.map(([v, text]) => h("option", { value: v, selected: v === now[name] }, text)));
  const sizes = [...new Set([0, 32000, 64000, 128000, 200000, 500000, 1000000, Number(now.minContext)])].sort((a, b) => a - b);
  const article = preset.id.endsWith("-agent") ? "I’m building a " : "I need a model for ";
  const isText = preset.kind === "chat";

  return [
    h("h1", { className: "unseen" }, "Find a good model on NVIDIA NIM"),
    h("p", { className: "sentence" }, article,
      select("preset", "Purpose", rules.presets.map((p) => [p.id, p.title.toLowerCase()])),
      isText && [". It needs ", select("minContext", "Smallest context window", sizes.map((n) => [String(n), n === 0 ? "any context size" : `at least ${tokens(n)} context`]))],
      ". Put the best ",
      select("sort", "Order", Object.entries(SORT_NAMES)),
      " first."),
    h("div", { className: "checks" },
      isText && h("label", {}, h("input", { type: "checkbox", checked: now.vision, "data-key": "vision", onchange: (e) => go({ vision: e.target.checked }) }), "Must read images"),
      h("label", {}, h("input", { type: "checkbox", checked: now.free, "data-key": "free", onchange: (e) => go({ free: e.target.checked }) }), "Only models labelled “Free Endpoint”")),
    answer(result),
    h("h2", {}, "All candidates"),
    h("div", { className: "scroll" }, h("table", { className: "models" },
      h("thead", {}, h("tr", {}, ["Model", "Verdict"].map((t) => h("th", { scope: "col" }, t)),
        ["Intelligence", "Uptime 7 d", "Tool calls", "Multi-step", "First token", "Context"].map((t) => h("th", { scope: "col", className: "num" }, t)))),
      h("tbody", {}, result.results.map((finding) => { const m = finding.model; return h("tr", {},
        h("td", { className: "name" }, link(m), m.freeEndpoint === false && h("small", {}, "not labelled as free")),
        h("td", { className: "why" }, verdict(finding.verdict), limits(finding)), scoreCell(m), rateCell(m.stats.uptime7d), rateCell(m.stats.tools), rateCell(m.stats.multiStep),
        h("td", { className: "num" }, seconds(m.stats.ttftMs)), contextCell(m)); })))),
    howToRead(result.thresholds)
  ];
}

function answer({ picks, results }) {
  if (picks.length === 0) {
    const tested = results.some((r) => r.model.stats.uptime7d.total > 0);
    return h("section", { className: "nothing" },
      h("h2", {}, "No recommendation yet"),
      h("p", {}, !status?.keySet
        ? "None of these models has been tested on this computer. The list below is ordered by published data only."
        : tested
          ? "The tests are running, but no model has passed every rule with enough samples. The table shows what is still missing."
          : "The first tests have not finished. Until then the list below is ordered by published data only."));
  }
  const [first, ...backups] = picks;
  const m = first.model;
  return h("section", { className: "answer" },
    h("div", {},
      h("h2", {}, link(m)),
      verdict(first.verdict),
      reasonList(first.reasons),
      h("div", { className: "row" }, copyButton("Copy model ID", m.id, true), h("a", { href: `#/model/${m.id}` }, "Evidence and code"))),
    h("div", { className: "backups" },
      h("h3", {}, backups.length ? "If it fails, use" : "No alternative has passed yet"),
      h("ol", {}, backups.map((b) => h("li", {}, link(b.model), h("br"), verdict(b.verdict), limits(b))))));
}

const reasonList = (reasons) => h("ul", { className: "reasons" }, reasons.map((r) => h("li", {}, mark(r.level), h("span", {}, r.text))));
const limits = (finding) => {
  const open = finding.reasons.filter((r) => r.level !== "good");
  const samples = open.filter((r) => r.samples).map((r) => r.samples);
  // Once a model is ruled out, missing samples no longer matter.
  const out = finding.verdict === "avoid" || finding.verdict === "does-not-fit";
  const text = [
    ...open.filter((r) => !r.samples && !(out && r.level === "unknown")).map((r) => r.text),
    samples.length && !out ? `Tests so far: ${samples.join(", ")}` : ""
  ].filter(Boolean).join(". ");
  return text && h("span", { className: "sub" }, text);
};

function howToRead(t) {
  return h("details", {}, h("summary", {}, "How the verdict is made"),
    h("p", {}, `Recommended means every rule is passed: at least ${percent(t.uptime.good)} uptime over 7 days, ${percent(t.tools.good)} correct tool calls and ${percent(t.multiStep.good)} finished multi-step tasks, as far as the purpose needs them. `,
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

// ---------- All models ----------

const list = { kind: "chat", search: "", sort: "score", down: true };
const COLUMNS = [
  ["name", "Model", (m) => m.id], ["score", "Intelligence", (m) => m.intelligence?.value ?? null],
  ["uptime", "Uptime 7 d", (m) => m.stats.uptime7d.rate], ["tools", "Tool calls", (m) => m.stats.tools.rate],
  ["multi", "Multi-step", (m) => m.stats.multiStep.rate], ["ttft", "First token", (m) => m.stats.ttftMs],
  ["tps", "Tokens/s", (m) => m.stats.tokensPerSecond], ["context", "Context", (m) => m.context.value],
  ["calls", "Calls last month", (m) => m.monthlyCalls]
];

async function modelsPage() {
  const all = (await api("models")).filter((m) => m.listed);
  const kinds = [...new Set(all.map((m) => m.kind))].sort();
  const body = h("tbody");
  const head = h("tr");
  const count = h("p", { className: "soft small", role: "status" });
  const compareLink = h("a", { href: "#/compare" });
  const showCompare = () => {
    compareLink.hidden = compare.size < 2;
    compareLink.textContent = `Compare ${compare.size} models`;
  };

  const fill = () => {
    const get = COLUMNS.find(([key]) => key === list.sort)[2];
    const rows = all
      .filter((m) => (list.kind === "all" || m.kind === list.kind) && m.id.toLowerCase().includes(list.search.toLowerCase()))
      .sort((a, b) => {
        const [x, y] = [get(a), get(b)];
        if (x === y) return a.id.localeCompare(b.id);
        if (x === null) return 1;
        if (y === null) return -1;
        return (x < y ? -1 : 1) * (list.down ? -1 : 1);
      });
    count.textContent = `${rows.length} of ${all.length} models offered now`;
    head.replaceChildren(h("th", { scope: "col", className: "pickbox" }, h("span", { title: "Select for comparison" }, "⇄")), ...COLUMNS.map(([key, title]) => h("th", {
      scope: "col", className: key === "name" ? "" : "num", "aria-sort": key === list.sort ? (list.down ? "descending" : "ascending") : null
    }, h("button", {
      type: "button", onclick: () => {
        list.down = list.sort === key ? !list.down : !["name", "ttft"].includes(key);
        list.sort = key;
        fill();
        head.querySelector("[aria-sort] button").focus();
      }
    }, title, key === list.sort ? (list.down ? " ↓" : " ↑") : ""))));
    body.replaceChildren(...rows.map((m) => h("tr", {},
      h("td", { className: "pickbox" }, h("input", {
        type: "checkbox", checked: compare.has(m.id), "aria-label": `Compare ${m.id}`, onchange: (e) => {
          if (e.target.checked && compare.size >= 4) {
            e.target.checked = false;
            count.textContent = "Four models are the most that can be compared at once.";
            return;
          }
          if (e.target.checked) compare.add(m.id);
          else compare.delete(m.id);
          saveCompare();
          showCompare();
        }
      })),
      h("td", { className: "name" }, link(m), h("small", {}, [m.kind !== "chat" && m.kind, m.freeEndpoint === false && "not labelled as free"].filter(Boolean).join(", "))),
      scoreCell(m), rateCell(m.stats.uptime7d), rateCell(m.stats.tools), rateCell(m.stats.multiStep),
      h("td", { className: "num" }, seconds(m.stats.ttftMs)), h("td", { className: "num" }, m.stats.tokensPerSecond ?? NONE), contextCell(m),
      h("td", { className: "num" }, m.monthlyCalls?.toLocaleString("en-US") ?? NONE))));
  };
  fill();
  showCompare();
  return [
    h("h1", {}, "All models"),
    h("div", { className: "row" },
      h("input", { type: "search", placeholder: "Search by name", "aria-label": "Search by name", value: list.search, "data-key": "search", oninput: (e) => { list.search = e.target.value; fill(); } }),
      h("select", { "aria-label": "Kind of model", "data-key": "kind", onchange: (e) => { list.kind = e.target.value; fill(); } },
        ["all", ...kinds].map((k) => h("option", { value: k, selected: k === list.kind }, k === "all" ? "Every kind" : k))),
      compareLink),
    count,
    h("div", { className: "scroll" }, h("table", { className: "models" }, h("thead", {}, head), body))
  ];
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
    return [h("h1", {}, "Compare"), h("p", {}, "Select two to four models in ", h("a", { href: "#/models" }, "All models"), " to see them side by side.")];
  }
  const rate = (r) => (r.rate === null ? NONE : [percent(r.rate), h("small", {}, `${r.ok} of ${r.total}`)]);
  const rows = [
    ["Intelligence (ECI)", (m) => (m.intelligence ? [m.intelligence.value.toFixed(1), h("small", {}, `range ${m.intelligence.low?.toFixed(1)}–${m.intelligence.high?.toFixed(1)}`)] : "no score")],
    models.some((m) => m.artificialAnalysis) && ["Artificial Analysis", (m) => m.artificialAnalysis?.value ?? "no score"],
    ["Uptime, 24 hours", (m) => rate(m.stats.uptime24h)], ["Uptime, 7 days", (m) => rate(m.stats.uptime7d)], ["Uptime, 30 days", (m) => rate(m.stats.uptime30d)],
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
  const suites = m.kind === "chat" ? ["heartbeat", "agent", "capability", "context"] : m.kind === "embedding" ? ["heartbeat"] : [];

  return [
    h("h1", {}, m.id),
    h("div", { className: "row" },
      copyButton("Copy model ID", m.id),
      h("a", { href: m.cardUrl, rel: "noreferrer" }, "Page at NVIDIA"),
      h("span", { className: "soft small" }, [
        m.listed ? null : `No longer offered, last seen ${when(m.lastSeen)}`,
        m.kind, m.freeEndpoint === true ? "labelled “Free Endpoint”" : m.freeEndpoint === false ? "not labelled as free" : null,
        m.license, m.releaseDate && `released ${m.releaseDate}`
      ].filter(Boolean).join(" · "))),
    h("dl", { className: "facts" },
      fact("Intelligence (ECI)", m.intelligence?.value.toFixed(1) ?? NONE, m.intelligence ? `as “${m.intelligence.scoredName}”` : "no published score"),
      m.artificialAnalysis && fact("Artificial Analysis", m.artificialAnalysis.value, `as “${m.artificialAnalysis.scoredName}”`),
      rate("Uptime, 7 days", st.uptime7d),
      m.kind === "chat" && [rate("Tool-call success", st.tools), rate("Multi-step success", st.multiStep)],
      fact("First token", seconds(st.ttftMs), st.ttftSlowMs === null ? "typical" : `typical, slowest 5% from ${seconds(st.ttftSlowMs)}`),
      m.kind === "chat" && fact("Context window", m.context.value === null ? NONE : tokens(m.context.value), m.context.basis ?? "not known")),
    suites.length > 0 && testPanel(m, suites),
    h("h2", {}, "Uptime, last 30 days"), dayStrip(d.heartbeats),
    h("h2", {}, "Time to first token, last 7 days"), latencyChart(d.heartbeats),
    m.kind === "chat" && [h("h2", {}, "Claimed and measured"), claimsTable(d)],
    Object.keys(d.tasks).length > 0 && [h("h2", {}, "Tool-calling tasks, last 30 days"), taskTable(d.tasks)],
    d.recentFailures.length > 0 && [h("h2", {}, "Latest problems"), h("div", { className: "scroll" }, h("table", {},
      h("thead", {}, h("tr", {}, ["When", "Test", "Result", "Detail"].map((t) => h("th", { scope: "col" }, t)))),
      h("tbody", {}, d.recentFailures.map((p) => h("tr", {}, h("td", {}, when(p.at)), h("td", {}, TASKS[p.task] ?? SUITE_NAMES[p.suite]),
        h("td", {}, OUTCOMES[p.outcome] ?? p.outcome), h("td", { className: "why" }, p.detail || NONE))))))],
    d.snippets.length > 0 && [h("h2", {}, "Use it"), codePanel(d.snippets)],
    d.changes.length > 0 && [h("h2", {}, "Changes"), changeLog(d.changes, false)]
  ].flat(Infinity).filter(Boolean);
}

function testPanel(m, suites) {
  const jobs = (status?.jobs ?? []).filter((j) => j.modelId === m.id);
  const open = jobs.filter((j) => j.state === "waiting" || j.state === "running");
  const message = h("span", { className: "small soft", role: "status" }, !status?.keySet
    ? "Set NVIDIA_API_KEY to run tests."
    : open.length
      ? `Testing: ${open.map((j) => SUITE_NAMES[j.suite].toLowerCase()).join(", ")}…`
      : jobs[0] ? `Last result, ${ago(jobs[0].finishedAt)}: ${jobs[0].summary}` : "");
  const start = async (suite) => {
    try {
      await api("test", { model: m.id, suite });
      await poll();
      await draw();
    } catch (error) {
      message.textContent = error.message;
    }
  };
  const off = !status?.keySet || open.length > 0;
  return h("div", { className: "row tests" },
    h("button", { type: "button", className: "main", disabled: off, onclick: () => start("all") }, "Test everything now"),
    suites.length > 1 && suites.map((suite) => h("button", { type: "button", disabled: off, onclick: () => start(suite) }, SUITE_NAMES[suite])),
    message);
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

function dayStrip(heartbeats) {
  const key = (t) => new Date(t).toLocaleDateString("sv-SE");
  const days = new Map();
  for (let i = 29; i >= 0; i -= 1) days.set(key(Date.now() - i * DAY), { ok: 0, total: 0 });
  for (const b of heartbeats) {
    const day = days.get(key(b.at));
    if (!day || b.ours) continue;
    day.total += 1;
    if (b.outcome === "ok") day.ok += 1;
  }
  const t = rules.thresholds.uptime;
  const level = (d) => (d.total === 0 ? "" : d.ok / d.total >= t.good ? "good" : d.ok / d.total >= t.usable ? "limit" : "bad");
  const text = (d) => (d.total === 0 ? "No test" : `${percent(d.ok / d.total)} (${d.ok} of ${d.total})`);
  const entries = [...days];
  const W = chartWidth();
  const cellWidth = W / 30;
  const svg = s("svg", { viewBox: `0 0 ${W} 60`, role: "img", "aria-label": `Uptime per day. ${entries.filter(([, d]) => d.total).length} of 30 days have tests.` });
  entries.forEach(([name, d], i) => {
    const cell = s("rect", { class: `day ${level(d)}`, x: i * cellWidth + 1, y: 1, width: cellWidth - 2, height: 36, rx: Math.min(4, cellWidth / 4) });
    cell.addEventListener("pointermove", (e) => showTip(e, text(d), name));
    cell.addEventListener("pointerleave", hideTip);
    svg.append(cell);
  });
  const label = (x, anchor, name) => { const el = s("text", { x, y: 55, "text-anchor": anchor }); el.textContent = name; svg.append(el); };
  label(1, "start", entries[0][0]);
  label(W - 1, "end", "today");
  const key2 = (color, name) => h("li", {}, (() => { const i = h("i"); i.style.background = color; return i; })(), name);
  return h("div", { className: "panel" }, svg,
    h("ul", { className: "legend" }, key2("var(--good)", `${percent(t.good)} or more`), key2("var(--warning)", `${percent(t.usable)} or more`), key2("var(--critical)", "less"), h("li", {}, "outline: no test")),
    dataTable("Show as a table", ["Day", "Uptime"], entries.filter(([, d]) => d.total).reverse().map(([name, d]) => [name, text(d)])));
}

/** Charts are drawn in the width they get, so that their text keeps its size. */
const chartWidth = () => Math.max(260, document.querySelector("main").clientWidth - 42);

function latencyChart(heartbeats) {
  const from = Date.now() - 7 * DAY;
  const points = heartbeats.filter((b) => !b.ours && Date.parse(b.at) >= from).map((b) => ({ ...b, t: Date.parse(b.at) }));
  const timed = points.filter((p) => p.outcome === "ok" && p.ttftMs !== null);
  if (points.length === 0) return h("p", { className: "soft" }, "No tests in the last 7 days.");
  const [W, H, L, R, T, B] = [chartWidth(), 220, 48, 8, 10, 26];
  const top = Math.max(1000, ...timed.map((p) => p.ttftMs));
  const step = [250, 500, 1000, 2000, 5000, 10_000, 20_000, 50_000, 100_000].find((n) => top / n <= 5) ?? 200_000;
  const max = Math.ceil(top / step) * step;
  const x = (at) => L + ((at - from) / (7 * DAY)) * (W - L - R);
  const y = (ms) => H - B - (ms / max) * (H - T - B);
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Time to first token, ${timed.length} answers and ${points.length - timed.length} failed requests.` });
  const text = (px, py, anchor, words) => { const el = s("text", { x: px, y: py, "text-anchor": anchor }); el.textContent = words; svg.append(el); };
  for (let v = 0; v <= max; v += step) {
    svg.append(s("line", { class: "grid", x1: L, x2: W - R, y1: y(v), y2: y(v) }));
    text(L - 8, y(v) + 4, "end", `${v / 1000} s`);
  }
  for (let i = 0; i <= 7; i += 1) {
    if (W < 500 && ![0, 3, 7].includes(i)) continue;
    text(x(from + i * DAY), H - 6, i === 0 ? "start" : i === 7 ? "end" : "middle", i === 7 ? "now" : new Date(from + i * DAY).toLocaleDateString([], { month: "short", day: "numeric" }));
  }
  // A line only joins neighbouring tests. A pause stays a gap.
  const pause = Math.max(3 * (status?.heartbeatMinutes ?? 30), 90) * 60_000;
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

let seen = "";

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
  $("freshness").replaceChildren(
    read ? `${status.listed} models, read ${ago(read)}. ` : "",
    status.lastHeartbeatAt ? `Last live test ${ago(status.lastHeartbeatAt)}. ` : "No live tests yet. ",
    status.monitoring ? `Agent models are tested every ${status.heartbeatMinutes} minutes. ` : "",
    h("button", {
      type: "button", disabled: status.refreshing, onclick: async (e) => {
        e.currentTarget.disabled = true;
        await api("refresh", {}).catch(() => {});
        await poll();
      }
    }, status.refreshing ? "Reading…" : "Read sources again"));

  // Redraw when there is something new, but never under the hands of somebody who is using a control.
  const state = JSON.stringify([status.lastHeartbeatAt, status.jobs.map((j) => [j.id, j.state]), status.sources.map((x) => x.at)]);
  const busy = main.contains(document.activeElement) && document.activeElement !== main;
  if (state !== seen && !busy && !main.querySelector("details[open]")) {
    if (seen) await draw();
    seen = state;
  }
}

addEventListener("hashchange", () => void (async () => {
  const key = document.activeElement?.getAttribute?.("data-key");
  await draw({ focus: !key });
  if (key) main.querySelector(`[data-key="${key}"]`)?.focus();
})());

await poll();
await draw();
setInterval(() => { if (!document.hidden) void poll(); }, 5000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) void poll(); });
