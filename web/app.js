// The page. All text from outside is inserted as text nodes, never as HTML.
import { translator } from "./i18n.js";
import { best as bestFirst, clickSort, readSort, sortRows, writeSort } from "./sort.js";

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

// ---------- Language ----------

/** The choice of the user, otherwise the language of the browser. Many texts are read once, so a change loads the page again. */
const lang = localStorage.getItem("lang") ?? (navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en");
const { t, rich, said: fromServer, reason, comma, stop } = translator(lang);
const locale = navigator.language.toLowerCase().startsWith(lang) ? navigator.language : { zh: "zh-CN", en: "en-US" }[lang];
document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
const languageButton = $("language");
languageButton.textContent = lang === "zh" ? "English" : "中文";
languageButton.lang = lang === "zh" ? "en" : "zh-CN";
languageButton.onclick = () => {
  localStorage.setItem("lang", lang === "zh" ? "en" : "zh");
  location.reload();
};
for (const a of document.querySelectorAll("nav a")) a.textContent = t(a.textContent);
document.querySelector("nav").setAttribute("aria-label", t`Pages`);
$("credits").append(...rich`Unofficial, not affiliated with NVIDIA. Model list and cards: ${h("a", { href: "https://build.nvidia.com/models" }, "build.nvidia.com")}. Intelligence scores: ${h("a", { href: "https://epoch.ai/eci" }, t`Epoch Capabilities Index`)} by Epoch AI, ${h("a", { href: "https://creativecommons.org/licenses/by/4.0/" }, "CC BY 4.0")}, and ${h("a", { href: "https://artificialanalysis.ai/" }, "Artificial Analysis")} with your own key. Model data: NVIDIA and ${h("a", { href: "https://models.dev" }, "models.dev")}.`);

// ---------- Light and dark ----------

const themeButton = $("theme");
function setTheme(name) {
  document.documentElement.dataset.theme = name;
  localStorage.setItem("theme", name);
  themeButton.textContent = name === "light" ? t`Dark` : t`Light`;
  themeButton.setAttribute("aria-pressed", String(name === "light"));
  themeButton.setAttribute("aria-label", name === "light" ? t`Switch to dark` : t`Switch to light`);
}
setTheme(localStorage.getItem("theme") === "light" ? "light" : "dark");
themeButton.onclick = () => setTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light");

// ---------- Keys ----------

const KEY_KINDS = [
  ["nvidia", "NVIDIA", "NVIDIA_API_KEY", "https://build.nvidia.com/settings/api-keys", t`Needed to test models.`],
  ["artificialAnalysis", "Artificial Analysis", "ARTIFICIAL_ANALYSIS_API_KEY", "https://artificialanalysis.ai/data-api", t`Optional. Fills the column “AA score”. Free for internal use, not for republishing.`]
];
const keysDialog = $("keysDialog");
$("keys").textContent = t`Keys`;
$("keys").onclick = () => openKeys();

/** A key goes from its field to the app and never comes back: the page only learns where it is set. */
function openKeys() {
  const close = h("button", { type: "button", onclick: () => keysDialog.close() }, t`Close`);
  keysDialog.replaceChildren(h("h2", { id: "keysTitle" }, t`Keys`), ...KEY_KINDS.map(keySection),
    h("p", { className: "hint" }, rich`Keys saved here are kept as plain text in ${h("code", {}, "data/keys.json")}, a file only your user account can open. Each key is sent only to its own provider.`),
    h("div", { className: "row end" }, close));
  if (!keysDialog.open) keysDialog.showModal();
}

function keySection([name, provider, variable, url, purpose]) {
  const state = h("span", { className: "pill" });
  const message = h("p", { className: "problem", role: "alert" });
  const field = h("input", {
    type: "password", autocomplete: "off", spellcheck: false, placeholder: t`Paste the key`, "aria-label": t`${provider} key`,
    oninput: () => { save.disabled = field.value.trim() === ""; }, onkeydown: (e) => { if (e.key === "Enter" && !save.disabled) save.click(); }
  });
  const save = h("button", { type: "button", className: "main", disabled: true, onclick: () => send("keys", { name, key: field.value }, t`Checking…`) }, t`Save`);
  const remove = h("button", { type: "button", onclick: () => send("keys/remove", { name }, t`Save`) }, t`Remove`);

  const show = () => {
    const from = status?.keys[name] ?? null;
    state.className = `pill ${from ? "good" : ""}`;
    state.textContent = from === "page" ? t`Saved on this page` : from === "environment" ? t`Set by ${variable}` : t`Not set`;
    remove.hidden = from !== "page";
  };
  async function send(path, body, busy) {
    message.textContent = "";
    for (const el of [field, save, remove]) el.disabled = true;
    save.textContent = busy;
    try {
      status = await api(path, body);
      field.value = "";
      void poll();
    } catch (error) {
      message.textContent = fromServer(error.message);
    } finally {
      for (const el of [field, remove]) el.disabled = false;
      save.disabled = field.value.trim() === "";
      save.textContent = t`Save`;
      show();
    }
  }
  show();
  return h("section", {}, h("div", { className: "row" }, h("h3", {}, provider), state, h("span", { className: "gap" }), h("a", { href: url, target: "_blank", rel: "noreferrer" }, t`Get a key`)),
    h("p", { className: "soft small" }, purpose), h("div", { className: "row entry" }, field, save, remove), message);
}

// ---------- Words and numbers ----------

const NONE = "–";
const DAY = 86_400_000;
const percent = (v) => {
  const shown = Math.floor(v * 1000) / 10;
  return `${Number.isInteger(shown) ? shown : shown.toFixed(1)}%`;
};
const tokens = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(2).replace(/\.?0+$/, "")}M` : v >= 1000 ? `${Math.floor(v / 1000)}K` : String(v));
const seconds = (ms) => (ms === null ? NONE : t`${(ms / 1000).toFixed(2)} s`);
const when = (at) => new Date(at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
const ago = (at) => {
  const minutes = Math.round((Date.now() - Date.parse(at)) / 60_000);
  if (minutes < 1) return t`just now`;
  if (minutes < 60) return t`${minutes} min ago`;
  return minutes < 48 * 60 ? t`${Math.round(minutes / 60)} h ago` : t`${Math.round(minutes / 1440)} days ago`;
};

const VERDICTS = {
  recommended: ["good", t`Recommended`],
  usable: ["limit", t`Usable with limits`],
  avoid: ["bad", t`Avoid`],
  "not-enough-data": ["unknown", t`Not enough data`],
  "does-not-fit": ["mismatch", t`Does not fit`]
};
const SIGNS = { good: "✓", limit: "!", bad: "×", unknown: "?", mismatch: "–" };
const OUTCOMES = {
  ok: t`Correct`, timeout: t`Timed out`, server_error: t`Server error`, broken_stream: t`Answer cut off by the server`, empty: t`Empty answer`,
  unavailable: t`Not available`, request_error: t`Request refused`, rate_limited: t`Our rate limit`, auth_error: t`Key refused`,
  network_error: t`Our connection`, truncated: t`Our token limit`, no_call: t`No tool call`, needless_call: t`Needless tool call`,
  wrong_tool: t`Wrong tool`, bad_arguments: t`Wrong arguments`, text_call: t`Call written as text`, wrong_answer: t`Wrong answer`, loop: t`Endless tool calls`,
  degraded: t`Taken out of service`
};
/** How a model is called, and what we can therefore find out about it. */
const WHERE = {
  chat: [t`Shared API`, t`called with messages at the shared address`],
  embed: [t`Shared API`, t`called with a text to embed at the shared address`],
  address: [t`Own address`, t`called at its own address, in its own format`],
  none: [t`Download only`, t`NVIDIA offers no web address for it here`]
};
const RUNTIME = { ACTIVE: ["good", t`Running`], DEPLOYING: ["limit", t`Starting`], DEGRADING: ["limit", t`Going out of service`], DEGRADED: ["bad", t`Out of service`], INACTIVE: ["bad", t`Stopped`], ERROR: ["bad", t`Faulty`] };
const TASKS = { single_tool: t`Call one tool`, pick_tool: t`Pick the right tool, exact arguments`, no_tool: t`No tool when none is needed`, multi_step: t`Two dependent lookups, then the answer` };
const CAPABILITY_NAMES = {
  tools: t`Tool calling`, structuredOutput: t`JSON schema output`, vision: t`Reads images`, reasoning: t`Reasoning`,
  parallelTools: t`Several tools at once`, requiredTool: t`Obeys a required tool call`
};
const SOURCE_NAMES = {
  "nvidia-list": t`NVIDIA model list`, "nvidia-site": t`NVIDIA model page`, "nvidia-card": t`NVIDIA catalogue`, "nvidia-status": t`NVIDIA service list`,
  "models.dev": "models.dev", epoch: "Epoch AI", "artificial-analysis": "Artificial Analysis", test: t`our test`
};
const SUITE_NAMES = { heartbeat: t`Availability`, quick: t`Quick test`, agent: t`Tool calling`, capability: t`Capabilities`, context: t`Context window`, address: t`Address check` };
const FIELD_NAMES = { context: t`Context window`, contextAtLeast: t`Context window, at least`, outputLimit: t`Output limit`, maxOutput: t`Output limit`, freeEndpoint: t`Free endpoint`, endpoints: t`Endpoints`, deprecated: t`Deprecated`, runtimeStatus: t`NVIDIA says`, endpointUrl: t`Address`, ...CAPABILITY_NAMES };

const mark = (level) => h("span", { className: `mark ${level}`, "aria-hidden": "true" }, SIGNS[level]);
const verdict = (name) => h("span", { className: "verdict" }, mark(VERDICTS[name][0]), VERDICTS[name][1]);
const link = (m, text = m.id) => h("a", { href: `#/model/${m.id}` }, text);
const value = (v) => (v === true ? t`yes` : v === false ? t`no` : v === null ? t`nothing` : typeof v === "number" ? v.toLocaleString("en-US") : Array.isArray(v) ? v.join(", ") : fromServer(String(v)));

/** Two letters in a colour of their own, so that a publisher is found again at a glance. */
function avatar(m) {
  const words = m.publisher.split(/[^a-z0-9]+/i).filter(Boolean);
  const letters = (words.length > 1 ? words.map((w) => w[0]).join("") : m.publisher).slice(0, 2).toUpperCase();
  const tone = m.publisher === "nvidia" ? 0 : 1 + [...m.publisher].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 11) % 7;
  return h("span", { className: `avatar tone${tone}`, "aria-hidden": "true" }, letters);
}

/** A thin bar under a number. It repeats the number, so it says nothing to a screen reader. */
function meter(share, level = "") {
  const bar = h("i");
  bar.style.width = `${Math.max(0, Math.min(1, share)) * 100}%`;
  return h("span", { className: `meter ${level}`, "aria-hidden": "true" }, bar);
}

/** The bar is only coloured once there are enough samples for a verdict. */
function rateCell(rate, limit, enough) {
  if (rate.rate === null) return h("td", { className: "num" }, NONE);
  const level = rate.total < enough ? "" : rate.rate >= limit.good ? "good" : rate.rate >= limit.usable ? "limit" : "bad";
  return h("td", { className: "num" }, percent(rate.rate), meter(rate.rate, level), h("small", {}, t`${rate.ok} of ${rate.total}`));
}
function contextCell(m) {
  return m.context.value === null ? h("td", { className: "num" }, NONE) : h("td", { className: "num" }, tokens(m.context.value), h("small", {}, t(m.context.basis)));
}
/** The bar starts at the lowest score on the page, because the scale has no zero. */
function scoreCell(m, low, high) {
  return h("td", { className: "num" }, m.intelligence
    ? [h("b", {}, m.intelligence.value.toFixed(1)), meter(high > low ? 0.08 + 0.92 * (m.intelligence.value - low) / (high - low) : 1)]
    : h("span", { className: "soft" }, t`no score`));
}
/** Artificial Analysis rates on its own scale, which ends at 100. It answers only with a key of the user. */
function secondScoreCell(m) {
  const connected = Boolean(status?.keys.artificialAnalysis);
  return h("td", { className: "num" }, m.artificialAnalysis
    ? [h("b", {}, m.artificialAnalysis.value.toFixed(1)), meter(m.artificialAnalysis.value / 100)]
    : h("span", { className: "soft", title: connected ? null : t`Artificial Analysis needs a free key of its own. Add it under “Keys”.` }, connected ? t`no score` : t`no key`));
}
const pageHead = (title, ...rest) => h("section", { className: "hero" }, h("h1", {}, title), rest);

// ---------- State and routing ----------

let status = null;
let rules = null;
/** Models NVIDIA has taken down, so that a search for one gets an answer. */
let retired = [];
let drawing = 0;
/** Set by a page that can show new results without being built again. */
let refreshPage = null;
let modelsHash = "#/models";
const MAX_COMPARED = 12;
/** Ticked for the Compare page. The app keeps the list; while a change is on its way, this copy is the newer one. */
let compare = new Set();
let saving = 0;
async function saveCompare() {
  saving += 1;
  try {
    status.settings = (await api("settings", { compare: [...compare] })).settings;
  } finally {
    saving -= 1;
  }
}

function route() {
  const [path, query = ""] = location.hash.replace(/^#\/?/, "").split("?");
  const [page, ...rest] = path.split("/");
  return { page: page || "models", id: rest.join("/"), query: new URLSearchParams(query) };
}

const PAGES = { models: modelsPage, compare: comparePage, changes: changesPage, model: modelPage };
const TITLES = { models: t`Models`, compare: t`Compare`, changes: t`Changes` };

async function draw({ focus = false } = {}) {
  const turn = ++drawing;
  const r = route();
  for (const a of document.querySelectorAll("nav a")) {
    if (a.hash.split("?")[0] === `#/${r.page}`) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  document.title = t`${r.id || TITLES[r.page] || t`Models`} · NIM Model Finder`;
  refreshPage = null;
  let content;
  try {
    rules ??= await api("rules");
    content = await (PAGES[r.page] ?? modelsPage)(r);
  } catch (error) {
    content = [h("h1", {}, t`This could not be loaded`), h("p", {}, fromServer(error.message))];
  }
  if (turn !== drawing) return;
  tip.hidden = true;
  main.replaceChildren(...[content].flat(Infinity));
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
const NOW = { ok: t`Answers`, timeout: t`No answer in time`, unavailable: t`Cannot be called`, server_error: t`Outage`, broken_stream: t`Answer cut off`, empty: t`Empty answer`, request_error: t`Request refused`, degraded: t`Out of service` };

/** Runs an action of the user and shows an error where the user is looking. */
async function act(action, message) {
  try {
    message.textContent = "";
    await action();
    await poll();
  } catch (error) {
    message.textContent = fromServer(error.message);
  }
}

const clock = (since) => h("span", { className: "clock", "data-since": since }, elapsed(since));
const elapsed = (since) => t`${Math.max(0, Math.round((Date.now() - Date.parse(since)) / 1000))} s`;

/** It answered, but so late that an automatic check would have given up. */
const isSlow = (m) => m.stats.now?.outcome === "ok" && m.stats.now.ttftMs > (status?.slowMs ?? 60_000);

function nowCell(m) {
  const open = jobsOf(m.id);
  const check = checkOf(m.id);
  if (check) return [h("b", {}, check.state === "waiting" ? t`In line` : rich`Testing, ${clock(check.startedAt)}`)];
  const { now } = m.stats;
  const longer = open.length > 0 && h("small", {}, t`running: ${open.map((j) => SUITE_NAMES[j.suite].toLowerCase()).join(comma)}`);
  if (!now) {
    const said = m.runtimeStatus && RUNTIME[m.runtimeStatus];
    if (said) return [h("span", { className: "verdict", title: t`From NVIDIA's own list of services, not from a test` }, mark(said[0]), said[1]), h("small", {}, t`NVIDIA says so; not tested`), longer];
    return [h("span", { className: "soft" }, testable(m) ? t`Not tested` : t`No address to test`), longer];
  }
  const level = now.outcome === "ok" ? (!isSlow(m) && (now.tool === null || now.tool === "ok" || OURS.has(now.tool)) ? "good" : "limit") : OURS.has(now.outcome) ? "unknown" : "bad";
  const slow = isSlow(m);
  const answer = m.callStyle === "address" ? t`Address works` : slow ? t`Slow, ${Math.round(now.ttftMs / 1000)} s` : t`Answers, ${seconds(now.ttftMs)}`;
  return [
    h("span", { className: "verdict", title: fromServer(now.detail) || null }, mark(level), now.outcome === "ok" ? answer : NOW[now.outcome] ?? t`${OUTCOMES[now.outcome] ?? now.outcome}, try again`),
    h("small", {}, [now.tool === "ok" ? t`tool call correct` : now.tool && t`tool call: ${(OUTCOMES[now.tool] ?? now.tool).toLowerCase()}`, ago(now.at)].filter(Boolean).join(comma)),
    longer
  ];
}

/** The open check of a model, whoever started it. */
const checkOf = (id) => jobsOf(id).find((j) => ["quick", "heartbeat", "address"].includes(j.suite));

function testButton(m, message, label = t`Test`) {
  const button = h("button", {
    type: "button", className: "test", "data-key": `test:${m.id}`, "data-label": label, "aria-label": t`Test ${m.id}`,
    title: status?.keySet ? null : t`Add your NVIDIA key under “Keys” first`,
    onclick: (e) => locked(e.currentTarget, () => act(() => api("test", { models: [m.id], suite: "check" }), message))
  });
  showState(button);
  return button;
}

/** A test button is locked and says so while its model is being checked. */
function showState(button) {
  const check = checkOf(button.dataset.key.slice("test:".length));
  button.disabled = !status?.keySet || Boolean(check);
  button.textContent = !check ? button.dataset.label : check.state === "waiting" ? t`In line` : t`Testing…`;
}
const showStates = () => { for (const button of main.querySelectorAll("button.test")) showState(button); };

/** Locks a button at the click, before the server has answered. */
async function locked(button, action) {
  button.disabled = true;
  button.textContent = t`In line`;
  await action();
  showStates();
  await refreshPage?.(false);
}

// ---------- Models ----------

const least = (values, show) => [["", t`Any`], ...values.map((v) => [String(v), show(v)])];
const share = (v) => `${Math.round(v * 100)}%`;
const SELECTS = [
  ["kind", t`Kind`, []], ["topic", t`Topic`, []],
  ["now", t`Right now`, [["", t`Any`], ["ok", t`Answers`], ["no", t`Does not answer`], ["none", t`Not tested`]]],
  ["verdict", t`Verdict`, [["", t`Any`], ["recommended", t`Recommended`], ["usable", t`Usable or better`], ["not-enough-data", t`Not enough data`], ["avoid", t`Avoid`]]],
  ["score", t`Epoch score, at least`, least([100, 120, 130, 140, 145, 150, 155, 160], String)],
  ["context", t`Context, at least`, least([32000, 64000, 128000, 200000, 256000, 500000, 1000000], tokens)],
  ["uptime", t`Uptime, at least`, least([0.8, 0.85, 0.9, 0.95, 0.97, 0.99, 1], share)],
  ["tools", t`Tool calls correct, at least`, least([0.8, 0.9, 0.95, 1], share)],
  ["multi", t`Multi-step done, at least`, least([0.65, 0.8, 0.9, 1], share)],
  ["ttft", t`First token within`, least([500, 1000, 2000, 5000, 10000], (v) => t`${v / 1000} s`)],
  ["tps", t`Tokens per second, at least`, least([20, 50, 100, 150], String)],
  ["released", t`Released`, [["", t`Any time`], ["30", t`Last 30 days`], ["90", t`Last 90 days`], ["180", t`Last 180 days`], ["365", t`Last year`]]],
  ["where", t`How to call`, [["", t`Any way`], ["api", t`Shared API`], ["address", t`Its own address`], ["none", t`Download only`]]],
  ["auto", t`Automatic tests`, [["", t`Any`], ["yes", t`Picked`], ["no", t`Not picked`]]],
  ["runtime", t`NVIDIA says`, [["", t`Anything`], ["ACTIVE", t`Running`], ["DEGRADED", t`Out of service`], ["INACTIVE", t`Stopped`]]]
];
const SWITCHES = [
  ["free", t`Labelled “Free Endpoint”`], ["partner", t`Partner endpoint`], ["download", t`Can be downloaded`],
  ["tested", t`Only values we tested`], ["unknown", t`Also show unknown values`], ["callable", t`Hide models that cannot be called`]
];
const SORT_OF = { intelligence: "score", reliability: "uptime", speed: "ttft", context: "context", popularity: "calls" };
const RANKS = ["does-not-fit", "avoid", "not-enough-data", "usable", "recommended"];
/** The filters that are always in sight. The others are one click away. */
const FIRST = new Set(["kind", "now", "verdict", "score", "context"]);
const NOW_RANK = { server_error: -2, broken_stream: -2, empty: -2, request_error: -3, timeout: -4, unavailable: -5 };

/** Values that look the same in the table count as the same, so that the next column decides. */
const shownAs = (value, step) => (value === null || value === undefined ? null : Math.round(value / step));

const COLUMNS = [
  ["name", t`Model`, (r) => r.model.id],
  ["auto", t`Auto`, (r) => (autoTestable(r.model) ? Number(watched(r.model.id)) : null)],
  ["now", t`Right now`, ({ model: { stats: { now } } }) => (!now || OURS.has(now.outcome) ? null : now.outcome === "ok" ? 1 / (1 + shownAs(now.ttftMs ?? 0, 10)) : NOW_RANK[now.outcome] ?? -3)],
  ["where", t`How to call`, (r) => ["none", "address", "embed", "chat"].indexOf(r.model.callStyle)],
  ["verdict", t`Verdict`, (r) => RANKS.indexOf(r.verdict)],
  ["score", t`Epoch score`, (r) => shownAs(r.model.intelligence?.value, 0.1)],
  ["aa", t`AA score`, (r) => shownAs(r.model.artificialAnalysis?.value, 0.1)],
  ["uptime", t`Uptime`, (r) => r.model.stats.uptime.rate],
  ["tools", t`Tool calls`, (r) => r.model.stats.tools.rate],
  ["multi", t`Multi-step`, (r) => r.model.stats.multiStep.rate],
  ["ttft", t`First token`, (r) => shownAs(r.model.stats.ttftMs, 10)],
  ["tps", t`Tokens/s`, (r) => r.model.stats.tokensPerSecond],
  ["context", t`Context`, (r) => r.model.context.value],
  ["calls", t`Calls last month`, (r) => r.model.monthlyCalls],
  ["released", t`Released`, (r) => r.model.releaseDate],
  ["compare", t`Compare`, (r) => Number(compare.has(r.model.id))]
];
const TEXT = new Set(["name", "now", "where", "verdict"]);
const watched = (id) => status?.settings.watch.includes(id) ?? false;

function readFilters(query) {
  const f = { purpose: query.get("purpose") ?? "any", q: query.get("q") ?? "", publishers: query.getAll("publisher"), can: query.getAll("can") };
  for (const [key] of SELECTS) f[key] = query.get(key) ?? "";
  for (const [key] of SWITCHES) f[key] = query.get(key) === "1";
  f.sort = readSort(query.get("sort"), query.get("up"), COLUMNS.map(([key]) => key));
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
  const sort = writeSort(f.sort);
  if (sort) q.set("sort", sort);
  return `#/models${q.size ? `?${q}` : ""}`;
}

const purposeFilters = (p) => ({
  ...readFilters(new URLSearchParams()), purpose: p?.id ?? "any",
  ...(p && {
    kind: p.kind, context: p.minContext ? String(p.minContext) : "", sort: [bestFirst(SORT_OF[p.sort])],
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
  if (f.auto && watched(m.id) !== (f.auto === "yes")) no = true;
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
  const menu = runMenu(message, () => fill());
  const selectPassed = h("button", { type: "button", "data-key": "selectPassed" });
  const head = h("tr");
  const body = h("tbody");
  const purposes = h("div", { className: "chips purposes", role: "group", "aria-label": t`Purpose` });
  const controls = h("div");
  const active = h("div", { className: "chips active" });
  const auto = automaticPanel({
    shownIds: () => shown.filter((r) => autoTestable(r.model)).map((r) => r.model.id),
    failingIds: () => rows.filter((r) => watched(r.model.id) && r.model.stats.failedInARow >= FAILING).map((r) => r.model.id),
    showPicked: () => act(() => reset({ ...purposeFilters(null), sort: f.sort, auto: "yes" }), message)
  });
  let shown = [];
  let batch = 0;
  let [low, high] = [0, 0];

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
    const counted = (first, values, least = 1, name = (v) => v) => {
      const n = new Map();
      for (const v of values) n.set(v, (n.get(v) ?? 0) + 1);
      return [["", first], ...[...n].filter(([v, c]) => c >= least || v === f.topic).sort(([a], [b]) => a.localeCompare(b)).map(([v, c]) => [v, `${name(v)} (${c})`])];
    };
    const choices = { kind: counted(t`Every kind`, rows.map((r) => r.model.kind), 1, t), topic: counted(t`Any topic`, rows.flatMap((r) => r.model.topics), 2) };
    const publishers = [...new Set(rows.map((r) => r.model.publisher))].sort();
    const toggle = (list, item) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
    const chip = (key, text, on, press) => {
      const b = h("button", { type: "button", className: "chip", "data-key": key, "aria-pressed": String(on()), onclick: () => { press(); b.setAttribute("aria-pressed", String(on())); } }, text);
      return b;
    };
    const summary = h("summary", {});
    const name = () => { summary.textContent = f.publishers.length === 0 ? t`Any` : f.publishers.length === 1 ? f.publishers[0] : t`${f.publishers.length} selected`; };
    name();
    purposes.replaceChildren(h("span", { className: "label" }, t`What for`), ...[null, ...rules.presets].map((p) => h("button", {
      type: "button", className: "chip", "data-key": `purpose:${p?.id ?? "any"}`, title: p ? t(p.description) : null, "aria-pressed": String(f.purpose === (p?.id ?? "any")), onclick: () => act(() => reset(purposeFilters(p)), message)
    }, p ? t(p.title) : t`Any purpose`)));
    const select = ([key, label, options]) => h("label", {}, label, h("select", { "data-key": key, onchange: (e) => change({ [key]: e.target.value }) },
      (choices[key] ?? options).map(([v, text]) => h("option", { value: v, selected: v === f[key] }, text))));
    const open = localStorage.getItem("filters") === "open";
    controls.className = open ? "open" : "";
    controls.replaceChildren(
      h("div", { className: "filters first" },
        h("label", {}, t`Name`, h("input", { type: "search", "data-key": "q", placeholder: t`Search`, value: f.q, oninput: (e) => change({ q: e.target.value }) })),
        h("div", { className: "field" }, t`Publisher`, h("details", { className: "pick" }, summary, h("div", {}, publishers.map((p) => h("label", {},
          h("input", { type: "checkbox", checked: f.publishers.includes(p), onchange: () => { change({ publishers: toggle(f.publishers, p) }); name(); } }), p))))),
        SELECTS.filter(([key]) => FIRST.has(key)).map(select),
        h("button", {
          type: "button", className: "toggle", "data-key": "allFilters", "aria-expanded": String(open), onclick: () => {
            localStorage.setItem("filters", open ? "closed" : "open");
            drawControls();
          }
        }, open ? t`Fewer filters` : t`All filters`)),
      open && h("div", { className: "more" },
        h("div", { className: "filters" }, SELECTS.filter(([key]) => !FIRST.has(key)).map(select)),
        h("div", { className: "chips", role: "group", "aria-label": t`Must be able to` }, h("span", { className: "label" }, t`Must be able to`),
          Object.entries(CAPABILITY_NAMES).map(([key, text]) => chip(`can:${key}`, text, () => f.can.includes(key), () => change({ can: toggle(f.can, key) })))),
        h("div", { className: "chips", role: "group", "aria-label": t`More` }, h("span", { className: "label" }, t`More`),
          SWITCHES.map(([key, text]) => chip(key, text, () => f[key], () => change({ [key]: !f[key] }))))) || "");
    if (key?.startsWith("purpose:")) purposes.querySelector(`[data-key="${key}"]`)?.focus();
    else if (key) controls.querySelector(`[data-key="${key}"]`)?.focus();
  }

  /** Every filter in force, each with a way to drop it, also while its control is folded away. */
  function drawActive() {
    const chips = [
      f.q && [f.q, { q: "" }],
      ...f.publishers.map((p) => [p, { publishers: f.publishers.filter((x) => x !== p) }]),
      ...SELECTS.filter(([key]) => f[key]).map(([key, label, options]) => [`${label}: ${options.find(([v]) => v === f[key])?.[1] ?? t(f[key])}`, { [key]: "" }]),
      ...f.can.map((c) => [CAPABILITY_NAMES[c] ?? c, { can: f.can.filter((x) => x !== c) }]),
      ...SWITCHES.filter(([key]) => f[key]).map(([key, text]) => [text, { [key]: false }])
    ].filter(Boolean);
    active.replaceChildren(...chips.map(([text, next]) => h("button", {
      type: "button", className: "chip on", "aria-label": t`Remove the filter ${text}`, onclick: () => { change(next); drawControls(); }
    }, text, h("span", { "aria-hidden": "true" }, "×"))),
    h("button", { type: "button", className: "plain", "data-key": "clear", onclick: () => act(() => reset({ ...purposeFilters(null), kind: "chat" }), message) }, t`Clear all filters, show only chat model`));
  }

  function fill() {
    const key = document.activeElement?.getAttribute("data-key");
    const answers = rows.map((r) => [r, fits(r, f)]);
    const unknown = answers.filter(([, a]) => a === "unknown").length;
    const matching = answers.filter(([, a]) => a === "yes" || (f.unknown && a === "unknown")).map(([r]) => r);
    shown = sortRows(matching, f.sort, (key, r) => COLUMNS.find(([k]) => k === key)[2](r), (r) => r.model.id);

    count.textContent = t`${shown.length} of ${rows.length} models`;
    const fixed = shown.filter((r) => !testable(r.model)).length;
    hidden.textContent = [
      unknown && !f.unknown && t`${unknown} hidden because a filtered value is unknown.`,
      fixed && t`${fixed} of these can only be downloaded, so there is nothing to test.`
    ].filter(Boolean).join(" ");
    gone.replaceChildren(...retiredLine(f.q));
    const all = shown.filter((r) => testable(r.model)).map((r) => r.model);
    const tests = status?.settings.tests ?? ["quick"];
    const able = all.filter((m) => missingTests(m, tests, true).length > 0);
    // A model in the middle of its tests is not offered again before the last one has ended.
    const ids = able.filter((m) => !jobsOf(m.id).some((j) => j.manual) && missingTests(m, tests).length > 0);
    const requests = ids.reduce((sum, m) => sum + missingTests(m, tests).reduce((n, name) => n + requestsOf(m, name), 0), 0);
    testAll.textContent = able.length > 0 && ids.length === 0 ? t`Testing…` : t`Test these ${ids.length}`;
    testAll.title = status?.keySet ? "" : t`Add your NVIDIA key under “Keys” first`;
    testAll.disabled = !status?.keySet || ids.length === 0;
    testAll.onclick = () => locked(testAll, () => act(() => api("test", { models: ids.map((m) => m.id), suites: tests }), message));
    menu.update(tests, ids.length, requests);

    const run = status?.run;
    const good = (run?.passed ?? []).filter((id) => rows.some((r) => r.model.id === id && autoTestable(r.model)));
    const fresh = good.filter((id) => !watched(id));
    selectPassed.textContent = t`Select the ${good.length} that succeeded`;
    selectPassed.disabled = !run || run.open > 0 || fresh.length === 0;
    selectPassed.title = !run ? t`Press “Test these” first` : run.open > 0 ? t`The tests are still running` : good.length === 0 ? t`No model passed every test of the last run`
      : fresh.length === 0 ? t`All of them are picked already` : t`Picks them for automatic tests. Models picked before stay.`;
    selectPassed.onclick = () => auto.watch([...status.settings.watch, ...fresh]);

    const left = (status?.jobs ?? []).filter((j) => j.manual && isOpen(j)).length;
    batch = left === 0 ? 0 : Math.max(batch, left);
    progress.replaceChildren(...(left === 0 ? [] : [
      h("progress", { max: batch, value: batch - left, "aria-label": t`Tests done` }), t` ${batch - left} of ${batch} tests done `,
      h("button", { type: "button", "data-key": "stop", onclick: () => act(() => api("stop", {}), message) }, t`Stop`)
    ]));

    drawActive();
    const scores = rows.map((r) => r.model.intelligence?.value).filter((v) => v !== undefined);
    [low, high] = [Math.min(...scores), Math.max(...scores)];
    figures.replaceChildren(...keyFigures(rows));
    best.replaceChildren(...bestPick(matching.length ? rows.filter((r) => matching.includes(r)) : []));
    clearSort.hidden = f.sort.length === 0;
    head.replaceChildren(...COLUMNS.map(([k, title]) => {
      const place = f.sort.findIndex((x) => x.key === k);
      const now = f.sort[place];
      // Assistive technology expects this on one header only: the one that matters most.
      return h("th", {
        scope: "col", className: `${k === "name" ? "name" : TEXT.has(k) ? "" : "num"} ${now ? "sorted" : ""}`.trim(), "aria-sort": place === 0 ? (now.up ? "ascending" : "descending") : null
      }, h("button", {
        type: "button", "data-key": `sort:${k}`, title: !now ? t`Not sorted` : now.up ? t`Sorted upwards, place ${place + 1}` : t`Sorted downwards, place ${place + 1}`,
        onclick: () => change({ sort: clickSort(f.sort, k) })
      }, title, h("span", { className: "arrow", "aria-hidden": "true" }, now ? (now.up ? " ↑" : " ↓") : " ↕", f.sort.length > 1 && now && h("sup", {}, place + 1))));
    }));
    body.replaceChildren(...(shown.length ? shown.map(tableRow) : [h("tr", {}, h("td", { colSpan: COLUMNS.length, className: "soft" },
      t`No model fits these filters. Loosen one of them, or show unknown values.`, lookupLine(f.q, message)))]));
    auto.update();
    if (key && !document.activeElement?.isConnected || document.activeElement === document.body) (document.querySelector(`[data-key="${CSS.escape(key ?? "")}"]`))?.focus({ preventScroll: true });
  }

  function tableRow(r) {
    const limit = rules.thresholds;
    const m = r.model;
    const st = m.stats;
    return h("tr", {},
      h("td", { className: "name" }, h("div", { className: "who" }, avatar(m), h("div", {}, h("a", { href: `#/model/${m.id}`, title: m.id }, m.name), h("small", {},
        [h("span", { className: "pub" }, m.publisher), [m.kind !== "chat" && t(m.kind), m.freeEndpoint === true && t`free`, m.partnerEndpoint && t`partner`, m.deprecated && t`deprecated`].filter(Boolean).join(comma)].filter(Boolean).flatMap((x, i) => (i ? [" · ", x] : [x])))))),
      h("td", { className: "num" }, autoTestable(m) && h("input", {
        type: "checkbox", checked: watched(m.id), "data-key": `auto:${m.id}`, "aria-label": t`Test ${m.id} automatically`,
        onchange: (e) => auto.watch(e.target.checked ? [...status.settings.watch, m.id] : status.settings.watch.filter((id) => id !== m.id))
      })),
      h("td", { className: "now" }, h("div", {}, h("div", {}, nowCell(m)), testable(m) && testButton(m, message))),
      h("td", {}, h("span", { className: "pill", title: WHERE[m.callStyle][1] }, WHERE[m.callStyle][0]),
        m.runtimeStatus && RUNTIME[m.runtimeStatus] && h("small", {}, RUNTIME[m.runtimeStatus][1])),
      h("td", { className: "why" }, m.callStyle === "chat"
        ? [verdict(r.verdict), limits(r)]
        : [h("span", { className: "soft" }, t`Not rated`), h("small", {}, t`ratings are for models called with messages`)]),
      scoreCell(m, low, high), secondScoreCell(m), rateCell(st.uptime, limit.uptime, limit.minHeartbeats), rateCell(st.tools, limit.tools, limit.minToolTasks), rateCell(st.multiStep, limit.multiStep, limit.minMultiStep),
      h("td", { className: "num" }, seconds(st.ttftMs), st.ttftCount > 0 && h("small", {}, `${st.ttftCount} ${st.ttftCount === 1 ? t`answer` : t`answers`}`)),
      h("td", { className: "num" }, st.tokensPerSecond ?? NONE), contextCell(m),
      h("td", { className: "num" }, m.monthlyCalls?.toLocaleString("en-US") ?? NONE),
      h("td", { className: "num" }, m.releaseDate?.slice(0, 10) ?? NONE),
      h("td", { className: "num" }, h("input", {
        type: "checkbox", checked: compare.has(m.id), "data-key": `compare:${m.id}`, "aria-label": t`Compare ${m.id}`, onchange: (e) => {
          if (e.target.checked && compare.size >= MAX_COMPARED) {
            e.target.checked = false;
            message.textContent = t`${MAX_COMPARED} models are the most that can be compared at once.`;
            return;
          }
          if (e.target.checked) compare.add(m.id);
          else compare.delete(m.id);
          showCompare();
          void act(saveCompare, message);
        }
      })));
  }

  const compareLink = h("a", { href: "#/compare" });
  const showCompare = () => {
    compareLink.hidden = compare.size === 0;
    compareLink.textContent = compare.size === 1 ? t`Compare 1 model` : t`Compare ${compare.size} models`;
  };

  const clearSort = h("button", { type: "button", "data-key": "clearSort", onclick: () => change({ sort: [] }) }, t`Clear sorting`);

  const refreshList = h("button", {
    type: "button", "data-key": "refresh", onclick: () => act(async () => {
      refreshList.disabled = true;
      refreshList.textContent = t`Reading the list…`;
      try {
        await api("refresh", {});
      } finally {
        refreshList.disabled = false;
        refreshList.textContent = t`Refresh model list`;
      }
    }, message)
  }, t`Refresh model list`);

  refreshPage = async (newResults) => {
    if (newResults) rows = await api(`table?purpose=${encodeURIComponent(f.purpose)}`);
    fill();
    showCompare();
  };
  modelsHash = filtersToHash(f);
  drawControls();
  fill();
  showCompare();
  return [
    h("section", { className: "hero" }, h("h1", { className: "unseen" }, t`Models on NVIDIA NIM`), purposes, h("div", { className: "lead" }, best, figures)),
    h("section", { className: "filterbox", "aria-label": t`Filters` }, controls, active),
    auto.element,
    h("div", { className: "row bar" }, count, h("span", { className: "joined" }, testAll, menu.element), selectPassed, progress, h("span", { className: "gap" }), compareLink, clearSort, refreshList),
    h("p", { className: "under" }, hidden, " ", message),
    gone,
    h("div", { className: "scroll tall" }, h("table", { className: "models" }, h("thead", {}, head), body)),
    howToRead(rules.thresholds)
  ];
}

// ---------- A run over many models ----------

const RUN_TESTS = { quick: t`Quick test`, agent: t`Tool calling`, capability: t`Capabilities`, context: t`Context window` };

/** The ticked tests a model can take, without those already waiting or running unless `all` is set. */
function missingTests(m, tests, all = false) {
  const possible = m.callStyle === "chat" && m.kind === "chat" ? tests : tests.filter((name) => name === "quick" && testable(m));
  return all ? possible : possible.filter((name) => !jobsOf(m.id).some((j) => j.suite === (name === "quick" && m.callStyle === "address" ? "address" : name)));
}
const requestsOf = (m, name) => status.requests[name] + (name === "quick" && m.callStyle === "chat" && m.agentCandidate ? 1 : 0);

/** What "Test these" does, and what it costs. */
function runMenu(message, changed) {
  const cost = h("p", { className: "hint", "aria-live": "polite" });
  const boxes = Object.entries(RUN_TESTS).map(([name, text]) => h("label", {}, h("input", {
    type: "checkbox", value: name, "data-key": `run:${name}`, onchange: () => act(async () => {
      status.settings = { ...status.settings, tests: boxes.map((b) => b.firstChild).filter((b) => b.checked).map((b) => b.value) };
      changed();
      status.settings = (await api("settings", { tests: status.settings.tests })).settings;
    }, message)
  }), text));
  const element = h("details", { className: "pick run" }, h("summary", { "aria-label": t`Choose the tests` }, t`Tests`), h("div", {}, boxes, cost));
  return {
    element,
    update(tests, models, requests) {
      for (const { firstChild: box } of boxes) {
        box.checked = tests.includes(box.value);
        // One test has to stay ticked.
        box.disabled = tests.length === 1 && box.checked;
      }
      const minutes = Math.ceil((requests * 61) / status.rpm / 60);
      cost.textContent = requests === 0 ? t`Nothing to test.` : [
        t`About ${requests.toLocaleString("en-US")} requests for ${models} models, ${minutes} min or more at ${status.rpm} requests a minute.`,
        tests.includes("context") && t`A context window can take up to 36 requests.`
      ].filter(Boolean).join(" ");
    }
  };
}

/** The numbers worth seeing before any filter is touched. */
function keyFigures(rows) {
  const models = rows.map((r) => r.model);
  const answering = models.filter((m) => m.stats.now?.outcome === "ok");
  const withChat = answering.filter((m) => m.callStyle === "chat");
  const smartest = withChat.filter((m) => m.intelligence).sort((a, b) => b.intelligence.value - a.intelligence.value)[0];
  const fastest = withChat.filter((m) => m.stats.ttftMs !== null).sort((a, b) => a.stats.ttftMs - b.stats.ttftMs)[0];
  const card = (label, main, detail, big = true, id = null) =>
    h("div", { className: "figure" }, h("span", { className: "label" }, label), h("b", { className: big ? null : "name" }, main), detail && h("small", {}, detail), id && copyButton(t`Copy model ID`, id, true));
  return [
    card(t`Answering now`, String(answering.length), t`${models.filter((m) => m.stats.now).length} checked, the rest not tested`),
    smartest
      ? card(t`Smartest that answers`, link(smartest, smartest.name), t`${smartest.intelligence.value.toFixed(1)} on the Epoch index`, false, smartest.id)
      : card(t`Smartest that answers`, NONE, t`no scored model has answered yet`, false),
    fastest
      ? card(t`Fastest answer`, link(fastest, fastest.name), t`first token in ${seconds(fastest.stats.ttftMs)}`, false, fastest.id)
      : card(t`Fastest answer`, NONE, t`no speed measured yet`, false)
  ];
}

/** Taken-down models whose name fits the search. */
function retiredLine(query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length === 0 ? [] : retired.filter((r) => words.every((w) => r.name.toLowerCase().includes(w)));
  return found.length === 0 ? [] : [h("section", { className: "panel retired", "aria-label": t`Taken down by NVIDIA` },
    h("b", {}, t`Taken down by NVIDIA`), h("ul", {}, found.map((r) => h("li", {}, rich`${h("code", {}, r.name)} ended ${r.endedOn}`))))];
}

/** A name that is not in the catalogue may be one NVIDIA has taken down. It will say so itself. */
function lookupLine(query, message) {
  const name = query.trim();
  if (!/^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.:-]*$/.test(name) || retired.some((r) => r.name === name)) return null;
  const answer = h("span");
  const button = h("button", {
    type: "button", disabled: !status?.keySet,
    title: status?.keySet ? null : t`Add your NVIDIA key under “Keys” first`,
    onclick: () => act(async () => {
      button.disabled = true;
      button.textContent = t`Asking NVIDIA…`;
      try {
        const r = await api("lookup", { name });
        answer.replaceChildren(r.state === "retired"
          ? t`NVIDIA took ${r.name} down on ${r.endedOn}.`
          : r.state === "answers" ? t`${r.name} still answers, although it is not in the catalogue.`
          : r.state === "unknown" ? t`NVIDIA does not know ${r.name}.`
          : t`NVIDIA answered: ${fromServer(r.detail)}`);
        button.remove();
      } finally {
        button.disabled = false;
        button.textContent = t`Ask NVIDIA about this name`;
      }
    }, message)
  }, t`Ask NVIDIA about this name`);
  return h("div", { className: "row", style: "margin-top:10px" }, button, answer);
}

/** The best model that fits, in one line. `fitting` is ordered best first. */
function bestPick(fitting) {
  const passed = fitting.filter((r) => r.verdict === "recommended" || r.verdict === "usable");
  const ready = fitting.filter((r) => r.verdict === "not-enough-data" && r.model.stats.now?.outcome === "ok" && !isSlow(r.model) && [null, "ok"].includes(r.model.stats.now.tool));
  const list = passed.length ? passed : ready;
  if (list.length === 0) return [h("section", { className: "best" }, h("span", { className: "label" }, t`Best for these filters`), h("strong", {}, t`Nothing to recommend yet`), h("span", { className: "soft" }, t`No model with these filters answered its latest check. Test them to find out.`))];
  const [first, ...rest] = list;
  const backups = [...rest.filter((r) => r.model.publisher !== first.model.publisher), ...rest.filter((r) => r.model.publisher === first.model.publisher)].slice(0, 2);
  const m = first.model;
  return [h("section", { className: "best", "aria-label": t`Best model for these filters` },
    h("span", { className: "label" }, passed.length ? t`Best for these filters` : t`Early result`),
    h("strong", {}, avatar(m), link(m, m.name)),
    passed.length ? verdict(first.verdict) : h("span", { className: "soft small" }, t`answered its latest check, ${m.stats.uptime.total} of ${rules.thresholds.minHeartbeats} automatic checks so far`),
    backups.length > 0 && h("span", { className: "backups" }, h("span", { className: "label" }, t`If it fails `), backups.flatMap((b, i) => [i > 0 ? comma : "", link(b.model, b.model.name)])))];
}

const limits = (finding) => {
  const open = finding.reasons.filter((r) => r.level !== "good");
  const samples = open.filter((r) => r.samples).map((r) => r.samples);
  // Once a model is ruled out, missing samples no longer matter.
  const out = finding.verdict === "avoid" || finding.verdict === "does-not-fit";
  const text = [
    ...open.filter((r) => !r.samples && !(out && r.level === "unknown")).map((r) => reason(r.text)),
    samples.length && !out ? samples.map(reason).join(comma) : ""
  ].filter(Boolean).join(stop);
  return text && h("span", { className: "sub" }, text);
};

// ---------- Automatic tests and stored data ----------

const every = (minutes) => (minutes === 0 ? t`off` : minutes < 60 ? t`every ${minutes} minutes` : minutes === 60 ? t`every hour` : minutes < 1440 ? t`every ${minutes / 60} hours`
  : { 1440: t`daily`, 10080: t`weekly`, 43200: t`monthly` }[minutes]);
const days = (n) => (n === 1 ? t`1 day` : t`${n} days`);
const results = (n) => (n === 1 ? t`1 stored value` : t`${n.toLocaleString("en-US")} stored values`);

/** Redraws the bar below; also called every second, because it moves while nothing else changes. */
let drawActivity = null;
/** The most automatic tests that were open at once since the last pause. */
let round = 0;

/** Shows that automatic tests are on: how far this round is, or how long until the next one. */
function activityBar() {
  const bar = h("i");
  const words = h("span", { className: "small" });
  const element = h("div", { className: "activity" }, h("span", { className: "moving", "aria-hidden": "true" }, bar), words);
  drawActivity = () => {
    element.hidden = !status?.automatic;
    if (element.hidden) { round = 0; return; }
    const open = status.jobs.filter((j) => !j.manual && isOpen(j));
    round = open.length === 0 ? 0 : Math.max(round, open.length);
    element.classList.toggle("busy", open.length > 0);
    const wait = status.nextCheckAt ? Date.parse(status.nextCheckAt) - Date.now() : null;
    const length = status.settings.every.availability * 60_000;
    const share = round ? (round - open.length) / round : wait === null ? 1 : 1 - wait / length;
    bar.style.width = `${Math.max(0.02, Math.min(1, share)) * 100}%`;
    const now = open.filter((j) => j.state === "running").map((j) => j.modelId.split("/")[1]);
    words.textContent = round ? [t`${round - open.length} of ${round} automatic tests done`, now.length > 0 && t`now testing ${now.slice(0, 2).join(comma)}${now.length > 2 ? "…" : ""}`].filter(Boolean).join(" · ")
      : wait === null ? t`Waiting for the next test` : wait < 60_000 ? t`Next check in less than a minute` : t`Next check in ${Math.ceil(wait / 60_000)} min`;
  };
  return element;
}

/** A picked model counts as failing after this many failed automatic checks in a row. */
const FAILING = 5;

function automaticPanel({ shownIds, failingIds, showPicked }) {
  const message = h("span", { className: "problem", role: "alert" });
  const line = h("div", { className: "row" });
  const settings = h("div", { className: "settings" });
  const activity = activityBar();
  const ask = h("div", { role: "alert" });
  const element = h("section", { className: "panel automatic", "aria-label": t`Automatic tests` }, line, activity, message, settings, ask);
  settings.hidden = true;
  const toggle = h("button", {
    type: "button", "data-key": "settings", "aria-expanded": "false", onclick: () => {
      settings.hidden = !settings.hidden;
      toggle.setAttribute("aria-expanded", String(!settings.hidden));
      if (settings.hidden) ask.replaceChildren();
    }
  }, t`Intervals and stored data`);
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
      h("button", { type: "button", onclick: () => { done(); cancel(); } }, t`Cancel`)));
    ask.querySelector("button:last-child").focus();
  };

  /** Names the models first. What is picked may have changed by the time the answer comes. */
  const removeFailing = () => {
    const ids = failingIds();
    confirm(t`Failed the last ${FAILING} automatic checks or more: ${ids.join(comma)}. Stop testing automatically? Stored results are kept.`,
      t`Remove ${ids.length}`, () => watch(status.settings.watch.filter((id) => !ids.includes(id))));
  };

  const keep = async (select) => {
    const next = Number(select.value);
    const { olderThanKeep } = await api(`plan?keepDays=${next}`);
    if (olderThanKeep === 0) return save({ keepDays: next });
    confirm(t`Keeping ${days(next)} deletes ${results(olderThanKeep)}. This cannot be undone.`, t`Delete and save`, () => save({ keepDays: next }), () => update(true));
  };

  function warnings({ every: e, keepDays }) {
    const fit = e.availability ? Math.floor((keepDays * 1440) / e.availability) : 0;
    return [
      e.availability > 0 && fit < rules.thresholds.minHeartbeats && t`Only ${fit} availability checks fit into ${days(keepDays)}, and a verdict needs ${rules.thresholds.minHeartbeats}.`,
      e.availability === 0 && t`Without availability checks there is no uptime and no verdict.`,
      e.tools > keepDays * 1440 && t`Tool-calling results expire before the next test.`,
      e.capabilities > keepDays * 1440 && t`Measured capabilities and context windows expire before the next test.`
    ].filter(Boolean);
  }

  function update(force = false) {
    if (!status) return;
    drawActivity?.();
    const { settings: now, automatic } = status;
    const state = JSON.stringify([now, automatic, status.keySet, shownIds(), failingIds(), plan?.stored, plan?.requestsPerDay]);
    if (!force && state === drawn) return;
    drawn = state;
    const picked = now.watch.length;
    const add = shownIds().filter((id) => !now.watch.includes(id));
    const failing = failingIds().length;
    line.replaceChildren(...[
      h("span", { className: `state ${automatic ? "on" : ""}` }, h("b", {}, t`Automatic tests`), h("span", {}, automatic ? t`Running` : t`Off`)),
      h("span", {}, picked === 0 ? t`No model picked yet` : h("button", { type: "button", className: "plain", "data-key": "showPicked", title: t`Show only these models`, onclick: showPicked }, t`${picked} ${picked === 1 ? "model" : "models"} picked`),
        picked > 0 && plan && h("span", { className: "soft" }, t`, about ${plan.requestsPerDay.toLocaleString("en-US")} requests a day`)),
      h("span", { className: "gap" }), toggle,
      add.length > 0 && h("button", { type: "button", "data-key": "addShown", onclick: () => watch([...now.watch, ...add]) }, t`Add these ${add.length}`),
      picked > 0 && h("button", {
        type: "button", "data-key": "removeFailing", disabled: failing === 0, onclick: removeFailing,
        title: failing === 0 ? t`No picked model failed its last ${FAILING} automatic checks` : t`Failed the last ${FAILING} automatic checks or more`
      }, t`Remove failing (${failing})`),
      picked > 0 && h("button", { type: "button", "data-key": "removeAll", onclick: () => watch([]) }, t`Remove all`),
      h("button", {
        type: "button", className: automatic ? "danger" : "main", "data-key": "startStop", disabled: !status.keySet || (!automatic && picked === 0),
        title: !status.keySet ? t`Add your NVIDIA key under “Keys” first` : picked === 0 ? t`Pick models in the Auto column first` : null,
        onclick: () => act(() => api("automatic", { on: !automatic }), message)
      }, automatic ? t`Stop` : t`Start`)
    ].filter(Boolean));
    if (!plan) return;
    const focus = document.activeElement?.getAttribute("data-key");
    const choice = (key, label, values, current, show, onchange) => h("label", {}, label, h("select", { "data-key": key, onchange },
      values.map((v) => h("option", { value: v, selected: v === current }, show(v)))));
    settings.replaceChildren(
      h("div", { className: "filters" },
        choice("everyAvailability", t`Availability`, plan.intervals.availability, now.every.availability, every, (e) => save({ every: { availability: Number(e.target.value) } })),
        choice("everyTools", t`Tool calling`, plan.intervals.tools, now.every.tools, every, (e) => save({ every: { tools: Number(e.target.value) } })),
        choice("everyCapabilities", t`Capabilities and context`, plan.intervals.capabilities, now.every.capabilities, every, (e) => save({ every: { capabilities: Number(e.target.value) } })),
        choice("keepDays", t`Keep results for`, plan.keepChoices, now.keepDays, days, (e) => void keep(e.target))),
      ...warnings(now).map((text) => h("p", { className: "hint" }, text)),
      h("div", { className: "row" }, h("span", { className: "soft small" }, t`${results(plan.stored)}. Older ones are deleted by themselves, and so are models a day after they leave NVIDIA's list.`),
        plan.stored > 0 && h("button", {
          type: "button", "data-key": "clearResults", onclick: () => confirm(t`Delete all ${results(plan.stored)} of all models? This cannot be undone.`, t`Delete all results`, () => act(async () => {
            await api("clear", {});
            await load();
            await refreshPage?.(true);
          }, message))
        }, t`Delete all results`)));
    if (focus) settings.querySelector(`[data-key="${focus}"]`)?.focus({ preventScroll: true });
  }

  const watch = (ids) => save({ watch: ids });
  void load().catch((error) => { message.textContent = fromServer(error.message); });
  return { element, update: () => update(), watch, reload: load };
}

function howToRead(limit) {
  return h("details", {}, h("summary", {}, t`How the verdict is made`),
    h("p", {}, t`Recommended means every rule is passed: at least ${percent(limit.uptime.good)} uptime, ${percent(limit.tools.good)} correct tool calls and ${percent(limit.multiStep.good)} finished multi-step tasks, as far as the purpose needs them. `,
      t`Usable with limits starts at ${percent(limit.uptime.usable)}, ${percent(limit.tools.usable)} and ${percent(limit.multiStep.usable)}. Below that a model is marked Avoid.`),
    h("p", {}, t`A rate counts only from ${limit.minHeartbeats} availability checks, ${limit.minToolTasks} tool tasks and ${limit.minMultiStep} multi-step tasks on. Requests that failed because of our own quota, key or connection are not counted. `, rich`All limits are in ${h("code", {}, "rules/presets.json")}.`));
}

function copyButton(label, text, primary = false) {
  return h("button", {
    type: "button", className: primary ? "main" : "", onclick: async (e) => {
      const button = e.currentTarget;
      try {
        await navigator.clipboard.writeText(text);
        button.textContent = t`Copied`;
      } catch {
        button.textContent = t`Copying is blocked`;
      }
      setTimeout(() => { button.textContent = label; }, 1600);
    }
  }, label);
}

// ---------- Compare ----------

function capabilityText(c) {
  if (c.measured !== null) return [value(c.measured), h("small", {}, t`measured`)];
  if (c.claims.length === 0) return NONE;
  const said = new Set(c.claims.map((x) => String(x.value)));
  return said.size > 1 ? [t`sources disagree`] : [value(c.claims[0].value), h("small", {}, t`claimed, not tested`)];
}

const PERIODS = [[3, t`3 hours`], [6, t`6 hours`], [12, t`12 hours`], [24, t`24 hours`], [168, t`7 days`]];

async function comparePage() {
  const message = h("span", { className: "problem", role: "alert" });
  const periods = h("div", { className: "chips", role: "group", "aria-label": t`Period` });
  const view = h("div");
  const open = new Set();
  let d = await api("compare");

  /** Saves the choice first, because the server works out the figures from it. */
  const choose = (change) => act(async () => {
    status.settings = (await api("settings", change)).settings;
    d = await api("compare");
    fill();
  }, message);

  function fill() {
    hideTip();
    const key = document.activeElement?.getAttribute("data-key");
    periods.replaceChildren(h("span", { className: "label" }, t`Period`), ...PERIODS.map(([hours, text]) => h("button", {
      type: "button", className: "chip", "data-key": `period:${hours}`, "aria-pressed": String(d.hours === hours), onclick: () => choose({ compareHours: hours })
    }, text)));
    view.replaceChildren(...(d.models.length === 0
      ? [h("p", { className: "empty" }, rich`Tick up to ${MAX_COMPARED} models in the Compare column of ${h("a", { href: modelsHash }, t`Models`)}. While none is ticked, the models picked for automatic tests are shown here.`)]
      : [h("p", { className: "under" }, whichModels(d), " ", dataSince(d)), statusChart(d, open), barCharts(d, open), compareTable(d, choose)]));
    if (key) document.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  }

  refreshPage = async (newResults) => {
    if (newResults) d = await api("compare");
    fill();
  };
  fill();
  return [pageHead(t`Compare`, periods), message, view];
}

const whichModels = (d) => (d.picked ? t`Models ticked in the Compare column: ${d.models.length}.`
  : d.outOf > d.models.length ? t`No model is ticked, so these are the ${d.models.length} with the highest success rate of the ${d.outOf} tested automatically.`
  : t`No model is ticked, so these are the ones tested automatically.`);

const dataSince = (d) => (d.begins === null ? t`There are no stored tests yet.` : Date.parse(d.begins) > d.from ? t`The stored tests begin at ${when(d.begins)}; earlier times are grey.` : "");

function compareTable(d, choose) {
  const models = d.models.map((x) => x.model);
  const inPeriod = new Map(d.models.map((x) => [x.model.id, x.stats]));
  const rate = (r) => (r.rate === null ? NONE : [percent(r.rate), h("small", {}, t`${r.ok} of ${r.total}`)]);
  const rows = [
    models.some((m) => m.artificialAnalysis) && ["Artificial Analysis", (m) => m.artificialAnalysis?.value ?? t`no score`],
    [t`Right now`, nowCell],
    [t`Tool-call success`, (m) => rate(inPeriod.get(m.id).tools)], [t`Multi-step success`, (m) => rate(inPeriod.get(m.id).multiStep)],
    [t`First token, slowest 5%`, (m) => seconds(inPeriod.get(m.id).ttftSlowMs)],
    ...Object.entries(CAPABILITY_NAMES).map(([key, name]) => [name, (m) => capabilityText(m.capabilities[key])]),
    [t`Labelled “Free Endpoint”`, (m) => (m.freeEndpoint === null ? NONE : value(m.freeEndpoint))],
    [t`Calls last month`, (m) => m.monthlyCalls?.toLocaleString("en-US") ?? NONE],
    [t`Released`, (m) => m.releaseDate ?? NONE]
  ].filter(Boolean);
  return h("section", { className: "part" }, h("h2", {}, t`Everything else`), h("div", { className: "scroll" }, h("table", { className: "compare" },
    h("thead", {}, h("tr", {}, h("td"), models.map((m) => h("th", { scope: "col" }, h("div", { className: "who" }, avatar(m), h("div", {}, link(m, m.name), h("small", {}, m.publisher)), d.picked && h("button", {
      type: "button", "aria-label": t`Remove ${m.id}`, onclick: () => {
        compare.delete(m.id);
        void choose({ compare: [...compare] });
      }
    }, t`Remove`)))))),
    h("tbody", {}, rows.map(([name, show]) => h("tr", {}, h("th", { scope: "row" }, name), models.map((m) => h("td", {}, show(m)))))))));
}

/** A table under a chart that stays open when new results arrive. */
function openTable(open, name, table) {
  table.open = open.has(name);
  table.addEventListener("toggle", () => { if (table.open) open.add(name); else open.delete(name); });
  return table;
}

const hover = (el, title, text) => {
  el.addEventListener("pointermove", (e) => showTip(e, title, text));
  el.addEventListener("pointerleave", hideTip);
  return el;
};

/** One row per model on a shared time axis. Successes stand on top, failures below them with stripes. */
function statusChart(d, open) {
  const length = d.columnMinutes * 60_000;
  const clockTime = (at) => new Date(at).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  const day = (at) => new Date(at).toLocaleDateString(locale, { month: "short", day: "numeric" });
  const span = (i) => `${d.hours > 24 ? `${day(d.from + i * length)}, ` : ""}${clockTime(d.from + i * length)} – ${clockTime(d.from + (i + 1) * length)}`;
  const words = ([ok, total]) => (total === 0 ? t`No test` : t`${ok} of ${total} succeeded (${percent(ok / total)})`);

  const row = ({ model: m, columns, stats: { uptime } }) => {
    const strip = h("div", { className: "strip", role: "img", "aria-label": uptime.total === 0 ? t`${m.name}: no test in this period` : t`${m.name}: ${uptime.ok} of ${uptime.total} tests succeeded` }, columns.map((c, i) => {
      const [ok, total] = c;
      const part = (className, n) => {
        const el = h("i", { className });
        el.style.flexGrow = n;
        return el;
      };
      return hover(h("span", {}, ok > 0 && part("ok", ok), total > ok && part("failed", total - ok)), words(c), span(i));
    }));
    return h("div", { className: "line" }, h("span", { className: "model", title: m.id }, link(m, m.name)), strip,
      h("span", { className: "sum" }, uptime.rate === null ? t`no test` : h("b", {}, percent(uptime.rate)), uptime.rate !== null && h("small", {}, uptime.total === 1 ? t`1 test` : t`${uptime.total} tests`)));
  };

  // Marks stand at full hours of the clock, not at the edges of the columns.
  const every = { 3: 1, 6: 1, 12: 2, 24: 4, 168: 24 }[d.hours];
  const axis = h("div", { className: "axis", "aria-hidden": "true" });
  const at = new Date(d.from);
  at.setMinutes(0, 0, 0);
  for (at.setHours(at.getHours() + 1); at.getTime() < d.to; at.setHours(at.getHours() + 1)) {
    if (at.getHours() % every !== 0) continue;
    const label = h("span", {}, every === 24 ? day(at) : at.toLocaleTimeString(locale, { hour: "numeric" }));
    label.style.left = `${((at.getTime() - d.from) / (d.to - d.from)) * 100}%`;
    axis.append(label);
  }
  const sample = (className, text) => h("li", {}, h("i", { className }), text);
  return h("section", { className: "part" }, h("h2", {}, t`Status over time`), h("div", { className: "panel history" },
    d.models.map(row), h("div", { className: "line" }, h("span", { className: "model" }), axis, h("span", { className: "sum" })),
    h("ul", { className: "legend" }, sample("ok", t`succeeded`), sample("failed", t`failed`), sample("", t`no test`), h("li", {}, t`Automatic checks only. Problems of our own quota, key or connection are left out.`)),
    openTable(open, "status", dataTable(t`Show as a table`, [t`Time`, ...d.models.map((x) => x.model.name)],
      d.models[0].columns.map((_, i) => [span(i), ...d.models.map(({ columns: c }) => (c[i][1] === 0 ? NONE : t`${c[i][0]} of ${c[i][1]}`))]).reverse()))));
}

/** Seven small charts, one bar per model, always in the same order. */
function barCharts(d, open) {
  const exact = (v, digits = 1) => v.toLocaleString("en-US", { maximumFractionDigits: digits });
  const time = (ms) => t`${exact(ms / 1000, 2)} s`;
  const range = (x, show) => (x ? t`lowest ${show(x.low)}, highest ${show(x.high)}, ${x.count} ${x.count === 1 ? t`answer` : t`answers`}` : "");
  const measuredBy = (key, show) => (x) => (x[key] && { at: x[key].mean, text: show(x[key].mean), more: range(x[key], show) });
  const sources = (m) => m.context.claims.map((c) => c.value).filter((v) => typeof v === "number");

  const charts = [
    [t`Success rate`, t`no test`, ({ stats: { uptime: u } }) => (u.rate === null ? null : { at: u.rate, text: percent(u.rate), more: t`${u.ok} of ${u.total}` }), 1],
    [t`Number of tests`, t`no test`, ({ stats: { uptime: u } }) => (u.total === 0 ? null : { at: u.total, text: exact(u.total), more: t`automatic checks in this period` })],
    [t`Average duration`, t`no answer`, measuredBy("durationMs", time)],
    [t`First token, average`, t`no answer`, measuredBy("firstTokenMs", time)],
    [t`Tokens per second, average`, t`no answer`, measuredBy("tokensPerSecond", exact)],
    [t`Intelligence (ECI)`, t`no score`, ({ model: { intelligence: i } }) => i && {
      at: i.value, low: i.low ?? i.value, high: i.high ?? i.value, text: exact(i.value), more: i.low === null || i.high === null ? "" : t`published range ${exact(i.low)} to ${exact(i.high)}`
    }],
    [t`Context window`, t`not known`, ({ model: m }) => {
      const said = sources(m);
      return m.context.value === null ? null : {
        at: m.context.value, text: tokens(m.context.value),
        more: [t`${exact(m.context.value)} tokens, ${t(m.context.basis)}`, said.length > 0 && (Math.min(...said) === Math.max(...said) ? t`sources say ${exact(said[0])}` : t`sources say ${exact(Math.min(...said))} to ${exact(Math.max(...said))}`)].filter(Boolean).join(" · ")
      };
    }]
  ].map(([title, none, read, most]) => ({ title, none, most, values: d.models.map(read) }));

  const draw = ({ title, none, most, values }) => {
    const known = values.filter(Boolean);
    // The index has no zero, so its bar is the published range and a mark shows the score.
    const ranged = known.some((v) => v.low !== undefined);
    const from = ranged ? Math.floor(Math.min(...known.map((v) => v.low)) - 1) : 0;
    const to = ranged ? Math.ceil(Math.max(...known.map((v) => v.high)) + 1) : most ?? Math.max(...known.map((v) => v.at), 0);
    const share = (v) => (to > from ? ((v - from) / (to - from)) * 100 : 0);
    const bar = (v) => {
      const el = h("i", { className: ranged ? "range" : v.at === 0 ? "zero" : "" });
      el.style.left = `${ranged ? share(v.low) : 0}%`;
      el.style.width = `${ranged ? share(v.high) - share(v.low) : share(v.at)}%`;
      const dot = ranged && h("u");
      if (dot) dot.style.left = `${share(v.at)}%`;
      return h("span", { className: "track" }, el, dot);
    };
    return h("div", { className: "panel small-chart" }, h("h3", {}, title), values.map((v, i) => {
      const m = d.models[i].model;
      const line = h("div", { className: "line" }, h("span", { className: "model", title: m.id }, m.name), v ? bar(v) : h("span", { className: "track none" }), h("span", { className: v ? "sum" : "sum soft" }, v ? v.text : none));
      return v ? hover(line, `${m.name}: ${v.text}`, v.more) : line;
    }), ranged && h("p", { className: "hint" }, t`Scale from ${from} to ${to}. The bar is the published range, the mark is the score.`));
  };
  const cell = (v, none) => (v ? [v.text, v.more && h("small", {}, v.more)] : none);
  return h("section", { className: "part" }, h("h2", {}, t`Side by side`), h("div", { className: "charts" }, charts.map(draw)),
    openTable(open, "bars", dataTable(t`Show as a table`, [t`Model`, ...charts.map((c) => c.title)], d.models.map((x, i) => [x.model.name, ...charts.map((c) => cell(c.values[i], c.none))]))));
}

// ---------- Changes ----------

function changeText(c) {
  if (c.type === "added") return t`New on the list`;
  if (c.type === "removed") return t`No longer offered`;
  if (c.type === "returned") return t`Offered again`;
  const show = (v) => h("span", { className: "was" }, c.field === "runtimeStatus" && RUNTIME[v] ? RUNTIME[v][1] : value(v));
  return [`${FIELD_NAMES[c.field] ?? c.field} `, show(c.oldValue), " → ", show(c.newValue), h("span", { className: "soft small" }, ` ${SOURCE_NAMES[c.source] ?? c.source}`)];
}

/** Newest first, one block per day. */
function changeLog(changes, withName) {
  const byDay = Map.groupBy(changes, (c) => new Date(c.at).toLocaleDateString(locale, { dateStyle: "long" }));
  return [...byDay].map(([day, list]) => h("section", { className: "day-log" }, h("h2", {}, day), h("ul", { className: "log" }, list.map((c) => {
    const [publisher, name] = c.modelId.split("/");
    return h("li", {}, h("time", { dateTime: c.at }, new Date(c.at).toLocaleTimeString(locale, { timeStyle: "short" })), withName && avatar({ publisher }),
      h("div", {}, withName && h("div", {}, link({ id: c.modelId }, name), h("span", { className: "soft small" }, ` ${publisher}`)), h("div", {}, changeText(c))));
  }))));
}

async function changesPage() {
  const changes = await api("changes");
  return [
    pageHead(t`Changes`, h("p", {}, t`Models that came or went, and values that changed in a source or in our own tests.`)),
    changes.length ? changeLog(changes, true) : h("p", { className: "empty" }, t`Nothing has changed since the first reading. That reading is the starting point.`)
  ];
}

// ---------- One model ----------

async function modelPage({ id }) {
  const d = await api(`model?id=${encodeURIComponent(id)}`);
  const m = d.model;
  const st = m.stats;
  const fact = (name, main, detail) => h("div", {}, h("dt", {}, name), h("dd", {}, main, detail && h("small", {}, detail)));
  const rate = (name, r) => fact(name, r.rate === null ? NONE : percent(r.rate), r.rate === null ? t`no samples` : t`${r.ok} of ${r.total}`);
  const chat = m.callStyle === "chat" && m.kind === "chat";
  const suites = chat ? ["agent", "capability", "context"] : [];
  const kept = status?.settings.keepDays ?? 14;
  const said = m.runtimeStatus && RUNTIME[m.runtimeStatus];

  const part = (title, ...body) => h("section", { className: "part" }, h("h2", {}, title), body);
  const facts = [
    m.kind !== "chat" && t(m.kind), m.freeEndpoint === true ? t`labelled “Free Endpoint”` : m.partnerEndpoint ? t`partner endpoint` : null,
    m.downloadable && t`can be downloaded`, m.license, m.releaseDate && t`released ${m.releaseDate}`
  ].filter(Boolean);

  return [
    h("section", { className: "hero model" },
      h("a", { className: "back", href: modelsHash }, "← ", t`Models`),
      h("div", { className: "title" }, avatar(m),
        h("div", {}, h("h1", {}, m.name), h("span", { className: "soft" }, m.id)),
        h("div", { className: "row" }, copyButton(t`Copy model ID`, m.id, true), h("a", { className: "button", href: m.cardUrl, rel: "noreferrer" }, t`Page at NVIDIA`))),
      m.description && h("p", {}, m.description),
      h("div", { className: "chips" }, !m.listed && h("span", { className: "pill bad" }, t`No longer offered, last seen ${when(m.lastSeen)}`),
        m.deprecatedAt && h("span", { className: "pill limit" }, t`ends ${m.deprecatedAt}`), facts.map((text) => h("span", { className: "pill" }, text)))),
    h("dl", { className: "facts" },
      fact(t`How to call`, WHERE[m.callStyle][0], m.endpoint ? m.endpoint.url.replace(/^https:\/\//, "") : WHERE[m.callStyle][1]),
      said && fact(t`NVIDIA says`, said[1], t`from its own list of services, not from a test`),
      fact(t`Intelligence (ECI)`, m.intelligence?.value.toFixed(1) ?? NONE, m.intelligence ? t`as “${m.intelligence.scoredName}”` : t`no published score`),
      m.artificialAnalysis && fact("Artificial Analysis", m.artificialAnalysis.value, t`as “${m.artificialAnalysis.scoredName}”`),
      rate(t`Uptime`, st.uptime),
      chat && [rate(t`Tool-call success`, st.tools), rate(t`Multi-step success`, st.multiStep)],
      fact(t`First token`, seconds(st.ttftMs), st.ttftSlowMs === null ? (st.ttftCount ? t`typical of ${st.ttftCount}` : t`no answers yet`) : t`typical, slowest 5% from ${seconds(st.ttftSlowMs)}`),
      chat && fact(t`Context window`, m.context.value === null ? NONE : tokens(m.context.value), t(m.context.basis ?? t`not known`))),
    testable(m) && testPanel(m, suites),
    h("div", { className: "columns" },
      h("div", {},
        part(t`${m.callStyle === "address" ? t`Address checks` : t`Uptime`}, last ${days(kept)}`, dayStrip(d.heartbeats, kept)),
        chat && part(t`Claimed and measured`, claimsTable(d)),
        d.recentFailures.length > 0 && part(t`Latest problems`, h("div", { className: "scroll" }, h("table", {},
          h("thead", {}, h("tr", {}, [t`When`, t`Test`, t`Result`, t`Detail`].map((name) => h("th", { scope: "col" }, name)))),
          h("tbody", {}, d.recentFailures.map((p) => h("tr", {}, h("td", {}, when(p.at)), h("td", {}, TASKS[p.task] ?? SUITE_NAMES[p.suite]),
            h("td", {}, OUTCOMES[p.outcome] ?? p.outcome), h("td", { className: "why" }, fromServer(p.detail) || NONE)))))))),
      h("div", {},
        m.callStyle !== "address" && part(t`Time to first token, last ${days(kept)}`, latencyChart(d.heartbeats, kept)),
        Object.keys(d.tasks).length > 0 && part(t`Tool-calling tasks, last ${days(kept)}`, taskTable(d.tasks)),
        Object.keys(st.failures).length > 0 && part(t`Types of error, last ${days(kept)}`, failureChart(st.failures)),
        d.snippets.length > 0 && part(t`Use it`, codePanel(d.snippets)),
        d.changes.length > 0 && part(t`Changes`, changeLog(d.changes, false))))
  ].flat(Infinity).filter(Boolean);
}

/** What a finished test reported. The one for capabilities is a list of field names and values. */
function summaryText(text) {
  if (lang === "en") return text;
  const parts = text.split(", ").map((part) => part.split(": "));
  return parts.every(([field, found]) => found && FIELD_NAMES[field])
    ? parts.map(([field, found]) => `${FIELD_NAMES[field]}: ${fromServer(found)}`).join(comma) : fromServer(text);
}

function testPanel(m, suites) {
  const message = h("span", { className: "problem", role: "alert" });
  const open = jobsOf(m.id);
  const last = (status?.jobs ?? []).find((j) => j.modelId === m.id && j.finishedAt && j.suite !== "quick" && j.suite !== "heartbeat");
  const start = (suite) => act(() => api("test", { models: [m.id], suite }), message);
  const off = (suite) => !status?.keySet || open.some((j) => suite === "all" || j.suite === suite);
  const clear = h("span", { className: "row" });
  const askFirst = h("button", {
    type: "button", onclick: () => clear.replaceChildren(t`Delete all results of this model? This cannot be undone.`,
      h("button", { type: "button", className: "danger", onclick: () => act(async () => { await api("clear", { model: m.id }); await draw(); }, message) }, t`Delete`),
      h("button", { type: "button", onclick: () => clear.replaceChildren(askFirst) }, t`Cancel`))
  }, t`Delete results`);
  clear.append(askFirst);
  return [
    h("div", { className: "panel row tests" }, h("div", { className: "nowbox" }, nowCell(m)),
      testable(m) && testButton(m, message, m.callStyle === "address" ? t`Check the address` : t`Test now`),
      suites.map((suite) => h("button", { type: "button", disabled: off(suite), onclick: () => start(suite) }, SUITE_NAMES[suite])),
      suites.length > 0 && h("button", { type: "button", disabled: off("all"), onclick: () => start("all") }, t`Test everything`),
      open.some((j) => j.manual) && h("button", { type: "button", onclick: () => act(() => api("stop", {}), message) }, t`Stop`), clear),
    h("p", { className: "under" }, !status?.keySet && t`To run tests, add your NVIDIA key under “Keys”. `,
      last && h("span", { className: "soft small" }, `${SUITE_NAMES[last.suite]}, ${ago(last.finishedAt)}: ${summaryText(last.summary)}`), " ", message)
  ];
}

function claimsTable({ model: m, measurements }) {
  const claimed = (claims) => (claims.length ? claims.map((c) => h("div", {}, `${value(c.value)} `, h("span", { className: "soft small" }, SOURCE_NAMES[c.source]))) : NONE);
  const row = (name, claims, found, detail, at) => h("tr", {}, h("th", { scope: "row" }, name), h("td", {}, claimed(claims)),
    h("td", {}, found, at && h("small", {}, ago(at))), h("td", { className: "why" }, fromServer(detail) || NONE));
  const output = measurements.find((x) => x.field === "outputLimit");
  const c = m.context;
  return h("div", { className: "scroll" }, h("table", {},
    h("thead", {}, h("tr", {}, ["", t`Claimed`, t`Measured`, t`How it was measured`].map((name) => h("th", { scope: "col" }, name)))),
    h("tbody", {},
      row(t`Context window`, c.claims, c.basis === "measured" ? value(c.value) : c.basis === "at least" ? t`at least ${value(c.value)}` : t`not yet`, c.detail, c.measuredAt),
      output && row(t`Output limit`, [], value(output.value), output.detail, output.measuredAt),
      Object.entries(CAPABILITY_NAMES).map(([key, name]) => {
        const x = m.capabilities[key];
        return row(name, x.claims, x.measured === null ? t`not yet` : value(x.measured), x.detail, x.measuredAt);
      }))));
}

function taskTable(tasks) {
  return h("div", { className: "scroll" }, h("table", {},
    h("thead", {}, h("tr", {}, h("th", { scope: "col" }, t`Task`), h("th", { scope: "col", className: "num" }, t`Correct`), h("th", { scope: "col" }, t`Everything else`))),
    h("tbody", {}, Object.entries(tasks).map(([task, outcomes]) => {
      const others = Object.entries(outcomes).filter(([o]) => o !== "ok");
      return h("tr", {}, h("th", { scope: "row" }, TASKS[task] ?? task), h("td", { className: "num" }, outcomes.ok ?? 0),
        h("td", {}, others.map(([o, n]) => `${OUTCOMES[o] ?? o}: ${n}`).join(comma) || NONE));
    }))));
}

/** How often each thing went wrong. The numbers stand next to the bars, so it is its own table. */
function failureChart(failures) {
  const rows = Object.entries(failures).sort((a, b) => b[1] - a[1]);
  const most = rows[0][1];
  return h("div", { className: "panel" }, h("table", { className: "bars" },
    h("thead", { className: "unseen" }, h("tr", {}, [t`Error`, t`Times`].map((name) => h("th", { scope: "col" }, name)))),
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
    copy.replaceChildren(copyButton(t`Copy`, item.code));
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
  const key = (time) => new Date(time).toLocaleDateString("sv-SE");
  const perDay = new Map();
  for (let i = kept - 1; i >= 0; i -= 1) perDay.set(key(Date.now() - i * DAY), { ok: 0, total: 0 });
  for (const b of heartbeats) {
    const day = perDay.get(key(b.at));
    if (!day || b.ours) continue;
    day.total += 1;
    if (b.outcome === "ok") day.ok += 1;
  }
  const limit = rules.thresholds.uptime;
  const level = (d) => (d.total === 0 ? "" : d.ok / d.total >= limit.good ? "good" : d.ok / d.total >= limit.usable ? "limit" : "bad");
  const text = (d) => (d.total === 0 ? t`No test` : t`${percent(d.ok / d.total)} (${d.ok} of ${d.total})`);
  const entries = [...perDay];
  const W = chartWidth();
  const cellWidth = Math.min(160, W / kept);
  const svg = s("svg", { viewBox: `0 0 ${W} 60`, role: "img", "aria-label": t`Uptime per day. ${entries.filter(([, d]) => d.total).length} of ${kept} days have tests.` });
  entries.forEach(([name, d], i) => {
    const cell = s("rect", { class: `day ${level(d)}`, x: i * cellWidth + 1, y: 1, width: cellWidth - 2, height: 36, rx: Math.min(4, cellWidth / 4) });
    cell.addEventListener("pointermove", (e) => showTip(e, text(d), name));
    cell.addEventListener("pointerleave", hideTip);
    svg.append(cell);
  });
  const label = (x, anchor, name) => { const el = s("text", { x, y: 55, "text-anchor": anchor }); el.textContent = name; svg.append(el); };
  if (kept > 3) label(1, "start", entries[0][0]);
  label(kept * cellWidth - 1, "end", t`today`);
  const key2 = (color, name) => h("li", {}, (() => { const i = h("i"); i.style.background = color; return i; })(), name);
  return h("div", { className: "panel" }, svg,
    h("ul", { className: "legend" }, key2("var(--good)", t`${percent(limit.good)} or more`), key2("var(--warn)", t`${percent(limit.usable)} or more`), key2("var(--bad)", t`less`), h("li", {}, t`grey: no test`)),
    dataTable(t`Show as a table`, [t`Day`, t`Uptime`], entries.filter(([, d]) => d.total).reverse().map(([name, d]) => [name, text(d)])));
}

/** Charts are drawn in the width they get, so that their text keeps its size. */
const chartWidth = () => {
  const room = main.clientWidth - (innerWidth > 760 ? 48 : 26);
  return Math.max(260, (innerWidth > 1100 ? (room - 24) / 2 : room) - 38);
};

function latencyChart(heartbeats, kept) {
  const from = Date.now() - kept * DAY;
  const points = heartbeats.filter((b) => !b.ours && Date.parse(b.at) >= from).map((b) => ({ ...b, time: Date.parse(b.at) }));
  const timed = points.filter((p) => p.outcome === "ok" && p.ttftMs !== null);
  if (points.length === 0) return h("p", { className: "soft" }, t`No automatic checks in this period. Pick the model in the Auto column and start the automatic tests to see a history.`);
  const [W, H, L, R, T, B] = [chartWidth(), 220, 48, 8, 10, 26];
  const top = Math.max(1000, ...timed.map((p) => p.ttftMs));
  const step = [250, 500, 1000, 2000, 5000, 10_000, 20_000, 50_000, 100_000].find((n) => top / n <= 5) ?? 200_000;
  const max = Math.ceil(top / step) * step;
  const x = (at) => L + ((at - from) / (kept * DAY)) * (W - L - R);
  const y = (ms) => H - B - (ms / max) * (H - T - B);
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": t`Time to first token, ${timed.length} answers and ${points.length - timed.length} failed requests.` });
  const text = (px, py, anchor, words) => { const el = s("text", { x: px, y: py, "text-anchor": anchor }); el.textContent = words; svg.append(el); };
  for (let v = 0; v <= max; v += step) {
    svg.append(s("line", { class: "grid", x1: L, x2: W - R, y1: y(v), y2: y(v) }));
    text(L - 8, y(v) + 4, "end", t`${v / 1000} s`);
  }
  const marks = W < 500 ? 3 : 6;
  for (let i = 0; i <= marks; i += 1) {
    const at = from + (i / marks) * kept * DAY;
    const name = kept === 1 ? new Date(at).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" }) : new Date(at).toLocaleDateString(locale, { month: "short", day: "numeric" });
    text(x(at), H - 6, i === 0 ? "start" : i === marks ? "end" : "middle", i === marks ? t`now` : name);
  }
  // A line only joins neighbouring tests. A pause stays a gap.
  const pause = Math.max(3 * (status?.settings.every.availability || 30), 90) * 60_000;
  const runs = [];
  for (const p of points) {
    const run = runs.at(-1);
    if (p.outcome !== "ok" || p.ttftMs === null) runs.push([]);
    else if (run?.length && p.time - run.at(-1).time <= pause) run.push(p);
    else runs.push([p]);
  }
  for (const run of runs) {
    if (run.length === 1) svg.append(s("circle", { class: "lone", cx: x(run[0].time), cy: y(run[0].ttftMs), r: 4 }));
    if (run.length > 1) svg.append(s("path", { class: "trace", d: run.map((p, i) => `${i ? "L" : "M"}${x(p.time).toFixed(1)} ${y(p.ttftMs).toFixed(1)}`).join("") }));
  }
  for (const p of points.filter((q) => q.outcome !== "ok")) svg.append(s("path", { class: "fail", d: `M${x(p.time) - 5} ${H - B}h10l-5 -9z` }));
  const cross = s("line", { class: "cross", y1: T, y2: H - B, visibility: "hidden" });
  svg.append(cross);
  svg.addEventListener("pointermove", (e) => {
    const box = svg.getBoundingClientRect();
    const at = ((e.clientX - box.left) / box.width) * W;
    const p = points.reduce((best, q) => (Math.abs(x(q.time) - at) < Math.abs(x(best.time) - at) ? q : best));
    cross.setAttribute("x1", x(p.time));
    cross.setAttribute("x2", x(p.time));
    cross.setAttribute("visibility", "visible");
    showTip(e, p.outcome === "ok" ? seconds(p.ttftMs) : OUTCOMES[p.outcome] ?? p.outcome, when(p.at));
  });
  svg.addEventListener("pointerleave", () => { cross.setAttribute("visibility", "hidden"); hideTip(); });
  return h("div", { className: "panel" }, svg,
    points.length > timed.length && h("p", { className: "small soft" }, t`Red triangles are failed requests.`),
    dataTable(t`Show as a table`, [t`When`, t`First token`, t`Tokens per second`, t`Result`], [...points].reverse().map((p) => [when(p.at), seconds(p.ttftMs), p.tokensPerSecond ?? NONE, p.outcome === "ok" ? t`Answered` : OUTCOMES[p.outcome] ?? p.outcome])));
}

// ---------- Status line and updates ----------

let seen = { state: "", outcome: "" };

async function poll() {
  try {
    status = await api("status");
  } catch {
    $("notice").replaceChildren(h("p", {}, rich`The local server does not answer. Start it again with ${h("code", {}, "npm start")}.`));
    return;
  }
  const failed = status.sources.filter((x) => !x.ok);
  const lines = [];
  const keysLink = () => h("button", { type: "button", className: "plain", onclick: openKeys }, t`Keys`);
  if (!status.keySet) lines.push(h("p", {}, rich`Live tests are off, because there is no NVIDIA key yet. Add one under ${keysLink()} to measure uptime and tool calling.`));
  else if (status.keyRefused) lines.push(h("p", {}, rich`NVIDIA refuses the API key. Create a new one at build.nvidia.com and save it under ${keysLink()}.`));
  if (status.refreshing && status.listed === 0) lines.push(h("p", {}, t`Reading the model list, cards and scores for the first time…`));
  if (failed.length) {
    lines.push(h("p", {}, t`Could not read ${failed.map((x) => `${SOURCE_NAMES[x.source] ?? x.source}${x.lastOkAt ? t` (showing data from ${when(x.lastOkAt)})` : ""}`).join(comma)}: ${fromServer(failed[0].detail)}`));
  }
  $("notice").replaceChildren(...lines);
  const read = status.sources.find((x) => x.source === "nvidia-list")?.lastOkAt;
  $("freshness").textContent = [
    read && t`${status.listed} models, list read ${ago(read)}.`,
    status.lastTestAt ? t`Last test ${ago(status.lastTestAt)}.` : t`No tests yet.`,
    status.automatic ? t`Automatic tests are running.` : t`Automatic tests are off.`
  ].filter(Boolean).join(" ");

  if (saving === 0) compare = new Set(status.settings.compare);

  const outcome = JSON.stringify([status.lastTestAt, status.jobs.map((j) => [j.id, j.finishedAt]), status.sources.map((x) => x.at)]);
  const state = outcome + JSON.stringify([status.jobs.map((j) => j.state), status.automatic, status.settings, status.keys]);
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
setInterval(() => { for (const el of document.querySelectorAll(".clock")) el.textContent = elapsed(el.dataset.since); drawActivity?.(); }, 1000);
/** Every second while a test runs, also in the background. Otherwise every five seconds while the page is visible. */
let beat = 0;
setInterval(() => {
  beat += 1;
  if (status?.jobs.some(isOpen) || (!document.hidden && beat % 5 === 0)) void poll();
}, 1000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) void poll(); });
