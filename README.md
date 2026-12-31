# NIM Model Finder

[![MIT license](https://img.shields.io/github/license/sherman-yang/nvidia-model-info)](LICENSE)

[中文](README.zh-CN.md)

Find a good model on NVIDIA NIM (build.nvidia.com). Say what you are building, and NIM Model Finder recommends a hosted model and two backups, with the evidence: intelligence score, measured uptime, tool-calling success, speed and the context window that is really deployed.

**What makes it different:** it tests the hosted models itself, again and again, with your own key. Claimed and measured values are shown side by side, an untested model is called untested, and a missing score stays missing. Nothing is estimated.

It runs on your computer. It is made for people who choose models for AI agents, and for AI agents that choose models themselves.

## Features

- **Finder.** Presets for coding agents, tool-calling agents, long documents, images, data extraction, fast chat and embeddings.
- **Clear verdicts.** Recommended, Usable with limits, Avoid or Not enough data, always with the reasons. There is no mystery total score.
- **Reliability for agents.** Uptime over 24 hours, 7 days and 30 days, correct tool calls, finished multi-step tasks, and what went wrong.
- **Sorted your way.** By intelligence, reliability, speed, context window or popularity.
- **Real limits.** Finds the deployed context window, which can be smaller than the model card says.
- **History.** Notes when a model appears, disappears or silently changes.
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

The first verdicts need time: with the standard settings, 20 availability checks take about 10 hours. Keep the app running, because it can only measure while it runs.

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
| `serve` | Starts the page and the regular tests, the same as `npm start` |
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

It has not been tested often enough. A verdict needs 20 availability checks, and for agents also 13 tool tasks and 3 multi-step tasks. A perfect result from two tests would say very little.

### Why is a listed model marked "Avoid" right away?

NVIDIA's list also names models that cannot be called. On 2026-12-31 a request to `gemma-3-12b-it`, for example, was answered with "not found" for the account. Such a model is no use, whatever its card says.

### Where does the intelligence score come from?

From the [Epoch Capabilities Index](https://epoch.ai/eci) by Epoch AI. It rates the model in general, not NVIDIA's hosted copy. Many models have no score, and then the app says so. With your own Artificial Analysis key, their index is shown next to it on your computer.

### Why is the context window different from the model card?

A hosted model can be deployed with a smaller window than the model supports. Published sources also disagree: on 2026-12-31 the NVIDIA card of `minimax-m3.1-flash` said 1,000,000 tokens and models.dev said 262,144. The app asks the endpoint itself and shows what it answers.

### How many requests do the tests use?

With the 13 agent models and 12 other models of 2026-12-31, about 960 a day, plus a weekly check of capabilities. All requests share one limit of at most 39 per minute. [METHODOLOGY.md](METHODOLOGY.md) has the calculation.

### Are models on build.nvidia.com free for production?

No. NVIDIA's [trial terms](https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf) allow the hosted trial API for testing and evaluation, not for production. Read them before you start, also with regard to automated tests.

### Is my key or data sent anywhere?

Your NVIDIA key goes only to NVIDIA. It is read from the environment and never stored. The results stay in a database file on your computer, and the page only answers requests from this computer.

## Settings

All settings are environment variables, and all but the key have a default.

| Variable | Default | Meaning |
|---|---|---|
| `NVIDIA_API_KEY` | none | Your key; needed for tests |
| `ARTIFICIAL_ANALYSIS_API_KEY` | none | Optional second intelligence score, shown only on your computer |
| `PORT` | `4920` | Port of the page |
| `HOST` | `127.0.0.1` | Address the page listens on |
| `NIM_DATA_DIR` | `data` | Folder of the history |
| `NIM_RPM` | `39` | Requests per minute, 39 at most |
| `HEARTBEAT_MINUTES` | `30` | Time between availability checks of an agent model |
| `AGENT_TEST_HOURS` | `24` | Time between tool-calling tests |
| `CAPABILITY_TEST_DAYS` | `7` | Time between capability and context tests |
| `REFRESH_HOURS` | `12` | Time between readings of the sources |
| `IDLE_TIMEOUT_MS` | `60000` | A request fails after this long without data |
| `HARD_TIMEOUT_MS` | `300000` | Longest time for one request |
| `MAX_429_RETRIES` | `2` | Repeats after "too many requests" |
| `BACKOFF_429_MS` | `10000` | First pause after "too many requests"; it doubles |

The rules of the verdicts are in [rules/presets.json](rules/presets.json). Change a limit or add a preset there.

## What does not work

- Models for reranking, safety, translation, pictures, speech and science are listed, but not tested.
- Models are found by the model list of the hosted API. What build.nvidia.com offers only as a download is missing.
- Speed and uptime are measured from your computer. They can be different elsewhere.
- If the computer sleeps, the history has a gap.

## Documentation

- [METHODOLOGY.md](METHODOLOGY.md): every test, how it is counted, and its limits
- [DESIGN.md](DESIGN.md): how the parts work together
- [CONTRIBUTING.md](CONTRIBUTING.md): how to help
- [CHANGELOG.md](CHANGELOG.md): what is new

## License and sources

The code is under the [MIT license](LICENSE). Intelligence scores are from Epoch AI, "Capabilities & benchmarking", [epoch.ai](https://epoch.ai/benchmarks), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Model data is from NVIDIA and [models.dev](https://models.dev). This project is unofficial and not affiliated with NVIDIA.
