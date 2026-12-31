# NIM Model Finder

[![MIT license](https://img.shields.io/github/license/sherman-yang/nvidia-model-info)](LICENSE)

[中文](README.zh-CN.md)

Find a good model on NVIDIA NIM (build.nvidia.com). Every model in NVIDIA's catalogue is here, not only the ones on the shared API. Filter and sort them by intelligence score, measured uptime, tool-calling success, speed and the context window that is really deployed, and test any of them with one click.

**What makes it different:** it tests the hosted models itself, with your own key, when you want it. Claimed and measured values are shown side by side, an untested model is called untested, and a missing score stays missing. Nothing is estimated.

It runs on your computer. It is made for people who choose models for AI agents, and for AI agents that choose models themselves.

## Features

- **Filters.** Presets for coding agents, tool-calling agents, long documents, images, data extraction, fast chat and embeddings, and filters for everything the app knows. They can be combined, and the page address keeps them. The page starts with every model; "Clear all filters, show only chat model" leaves the models you can talk to.
- **The whole catalogue.** Every model NVIDIA publishes, read from its own pages: the ones on the shared API, the ones with an address of their own, and the ones you can only download. Each one says which it is. A search for a model that NVIDIA has taken down shows the day it ended.
- **Test now.** Every row has a Test button, and one button tests all models that the filters show. A button says "In line" or "Testing…" and stays locked while its model is being checked. A model with its own address is checked at that address, with an empty request.
- **Automatic tests, if you want them.** You pick the models and the intervals, and you start and stop them. They are off after every start.
- **Clear verdicts.** Recommended, Usable with limits, Avoid or Not enough data, always with the reasons. There is no mystery total score.
- **Reliability for agents.** Uptime, correct tool calls, finished multi-step tasks, and what went wrong.
- **Sorted your way.** Click a column to see its best values first, again to turn the order round, and once more to stop sorting by it. More columns decide between equal values: click Uptime, then Intelligence, to see the smartest of the most reliable models. Models without a value always come last.
- **Real limits.** Finds the deployed context window, which can be smaller than the model card says.
- **Always current.** Notes when a model appears, disappears or silently changes. Old results and removed models are deleted by themselves.
- **English and Chinese.** The page follows the language of your browser, and one button switches it. The words of NVIDIA stay as they are.
- **Page and command line.** Both use the same data and rules, and every command that shows data can print JSON.

## Install

You need [Node.js](https://nodejs.org) 22.18 or newer. The app itself uses no other packages.

```bash
git clone https://github.com/sherman-yang/nvidia-model-info.git
cd nvidia-model-info
export NVIDIA_API_KEY="nvapi-..."
npm start
```

Open `http://localhost:4920`. Without a key you see the published data, but nothing is tested. You can create a key at [build.nvidia.com](https://build.nvidia.com).

Nothing is tested until you ask for it. Press **Test** in a row, or **Test these** for all models that the filters show. The answer appears in the column "Right now".

For uptime and a verdict, tick **Auto** for the models you care about and press **Start**. A verdict needs 20 availability checks, which take about 10 hours at one check every 30 minutes. The app can only measure while it runs.

## Command line

```bash
npm run nim -- find coding-agent
npm run nim -- find tool-agent --min-context 200k --free
npm run nim -- list --sort reliability
npm run nim -- show kimi-k3.1
npm run nim -- compare glm-5.3 minimax-m3.1
npm run nim -- test glm-5.3
npm run nim -- changes
```

| Command | What it does |
|---|---|
| `serve` | Starts the page, the same as `npm start` |
| `refresh` | Reads the model list, cards and scores again |
| `find` | Recommends a model for a preset, or lists the presets |
| `list` | Shows all models that are offered now |
| `show` | Shows everything known about one model |
| `compare` | Shows two to four models side by side |
| `test` | Tests one model, or every agent model with `--agents` |
| `changes` | Shows what was added, removed or changed |

`npm run nim -- help` lists all options.

### For AI agents and scripts

Add `--json` to any command that shows data. Call Node directly, so that nothing but JSON is printed:

```bash
node --disable-warning=ExperimentalWarning src/cli.ts find coding-agent --json
```

`picks` holds the recommended model and its backups. It is empty while no model has passed, so check it before you use the first entry. `results` holds every candidate with its verdict and reasons.

## Questions

### Which NVIDIA NIM model is best for a coding agent?

It changes, because models come and go and the hosted endpoints have good and bad days. Run `npm run nim -- find coding-agent`. NIM Model Finder first checks uptime, tool calling, multi-step tasks and context window, and then sorts the models that pass by intelligence score.

### Why does a model show "Not enough data"?

It has not been tested often enough. A verdict needs 20 automatic availability checks, and for agents also 13 tool tasks and 3 multi-step tasks. Until then the page shows an early result: the best model that fits your filters and answered its latest check. A perfect result from two tests would say very little.

### Does the Test button change the uptime?

No. People press it when something looks wrong, so twenty clicks during one outage would ruin a good model's rate. Its result appears under "Right now" and counts only for the speed.

### How long are results kept?

As long as you choose on the page: 1, 3, 7, 14 or 30 days, 7 at first. Every figure uses only this period, and older results are deleted. A model that leaves NVIDIA's list disappears from the page at once, and its data is deleted a day later.

### Why is a listed model marked "Avoid" right away?

NVIDIA's list also names models that cannot be called. On 2026-12-31 a request to `gemma-3-12b-it`, for example, was answered with "not found" for the account. Such a model is no use, whatever its card says, so it is marked "Cannot be called". The filter "Hide models that cannot be called" leaves such models out.

### Where does the intelligence score come from?

From the [Epoch Capabilities Index](https://epoch.ai/eci) by Epoch AI. It rates the model in general, not NVIDIA's hosted copy. Many models have no score, and then the app says so. With your own Artificial Analysis key, their index is shown next to it on your computer.

### Why is the context window different from the model card?

A hosted model can be deployed with a smaller window than the model supports. Published sources also disagree: on 2026-12-31 the NVIDIA card of `minimax-m3.1-flash` said 1,000,000 tokens and models.dev said 262,144. The app asks the endpoint itself and shows what it answers.

### How many requests do the tests use?

None, until you start them. The Test button takes one request, or two for a model with tool calling. For automatic tests the page shows the number per day before you start: five agent models with the standard intervals take about 360. All requests share one limit of at most 39 per minute. [METHODOLOGY.md](METHODOLOGY.md) has the calculation.

### Are models on build.nvidia.com free for production?

No. NVIDIA's [trial terms](https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf) allow the hosted trial API for testing and evaluation, not for production. Read them before you start, also with regard to automated tests.

### Is my key or data sent anywhere?

Your NVIDIA key goes only to NVIDIA. It is read from the environment and never stored. The results stay in a database file on your computer, and the page only answers requests from this computer.

## Settings

Models, intervals, the time to keep results and the language are chosen on the page. Everything else is an environment variable, and all but the keys have a default.

| Variable | Default | Meaning |
|---|---|---|
| `NVIDIA_API_KEY` | none | Your key; needed for tests |
| `ARTIFICIAL_ANALYSIS_API_KEY` | none | Optional second intelligence score, shown only on your computer |
| `PORT` | `4920` | Port of the page |
| `HOST` | `127.0.0.1` | Address the page listens on: `127.0.0.1` or `localhost`, so only this computer can open it |
| `NIM_DATA_DIR` | `data` | Folder of the history |
| `NIM_RPM` | `39` | Requests per minute, 39 at most |
| `REFRESH_HOURS` | `12` | Time between readings of the sources |
| `IDLE_TIMEOUT_MS` | `60000` | A request fails after this long without data |
| `SLOW_TIMEOUT_MS` | `180000` | A test you started waits this long, because some models really are slow |
| `HARD_TIMEOUT_MS` | `300000` | Longest time for one request |
| `MAX_429_RETRIES` | `2` | Repeats after "too many requests" |
| `BACKOFF_429_MS` | `10000` | First pause after "too many requests"; it doubles |

The rules of the verdicts are in [rules/presets.json](rules/presets.json). Change a limit or add a preset there. The models that NVIDIA has taken down are in [rules/retired.json](rules/retired.json), with the day NVIDIA named when it was asked.

## What does not work

- Only models called with messages or with a text to embed are measured. A model with its own address is only checked for being there, because each one has its own format.
- A model you can only download is listed with what NVIDIA says about it, and nothing more.
- Speed and uptime are measured from your computer. They can be different elsewhere.
- If the computer sleeps or the app is closed, the history has a gap.

## Documentation

- [METHODOLOGY.md](METHODOLOGY.md): every test, how it is counted, and its limits
- [DESIGN.md](DESIGN.md): how the parts work together
- [CONTRIBUTING.md](CONTRIBUTING.md): how to help
- [CHANGELOG.md](CHANGELOG.md): what is new

## License and sources

The code is under the [MIT license](LICENSE). Intelligence scores are from Epoch AI, "Capabilities & benchmarking", [epoch.ai](https://epoch.ai/benchmarks), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Model data is from NVIDIA and [models.dev](https://models.dev). This project is unofficial and not affiliated with NVIDIA.
