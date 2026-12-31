# NIM Model Finder

[![MIT license](https://img.shields.io/github/license/sherman-yang/nvidia-nim-model-finder)](LICENSE)

[中文](README.zh-CN.md)

NIM Model Finder helps you choose a model on NVIDIA NIM ([build.nvidia.com](https://build.nvidia.com/models)) that really works for your AI agent. It tests the hosted models with your own API key: does a model answer, how fast is it, does it call tools correctly, and how large is the context window that is really deployed? You see the results next to NVIDIA's claims and published intelligence scores.

**What makes it different:** claimed and measured values are shown side by side, an untested model is called untested, and a missing score stays missing. Nothing is estimated, and every verdict comes with its reasons.

It is free, runs on your computer as a web page and a command line, and speaks English and Chinese.

![The table of NIM Model Finder with filters, a recommended model, and columns for intelligence, uptime, tool calls and context window](docs/page.png)

The picture shows made-up models. Yours will show what your own tests find.

## When it helps

- You are choosing a NIM model for a coding agent, an automation with tools, long documents, images or data extraction.
- A model from NVIDIA's list times out or answers "not found", and you want to know which ones work right now.
- You want the models labelled "Free Endpoint", sorted by intelligence, uptime or speed.
- A model you used has disappeared, and you need the day it ended and a replacement.
- Your AI agent should choose a model itself, from JSON.

It is not a proxy or a router, and it does not test NIM containers on your own hardware.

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
git clone https://github.com/sherman-yang/nvidia-nim-model-finder.git
cd nvidia-nim-model-finder
export NVIDIA_API_KEY="nvapi-..."
npm start
```

Open `http://localhost:4920`. Without a key you see the published data, but nothing is tested. You can create a key at [build.nvidia.com](https://build.nvidia.com).

Nothing is tested until you ask for it. Press **Test** in a row, or **Test these** for all models that the filters show. The answer appears in the column "Right now".

Did it find a model for you? [Give this repository a star](https://github.com/sherman-yang/nvidia-nim-model-finder). Many rankings on GitHub depend on stars, so yours helps others with the same question find it.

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

It changes, because models come and go and the hosted endpoints have good and bad days. Click **Coding agent** on the page or run `npm run nim -- find coding-agent`. NIM Model Finder first checks uptime, tool calling, multi-step tasks and context window, and then sorts the models that pass by intelligence score.

### Which NVIDIA NIM models are free?

On 2026-12-31 NVIDIA's catalogue listed 90 models and labelled 28 of them "Free Endpoint", 14 of these for chat. Turn on the filter "Labelled “Free Endpoint”" to see today's. NVIDIA's [trial terms](https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf) allow the hosted trial API for testing and evaluation, not for production. Read them before you start, also with regard to automated tests.

### Why does an NVIDIA NIM model time out or answer 404?

Being on the list does not mean that a model answers. `GET /v1/models` can return 200 while the chat request [gets no answer at all](https://forums.developer.nvidia.com/t/nvidia-nim-glm-5-3-chat-completions-time-out-while-v1-models-returns-http-200/385872), and the list also names models your account cannot call. On 2026-12-31 a request to `gemma-3-12b-it`, for example, was answered with "not found" for the account. Press **Test** to see what a model does for your key. One that cannot be called is marked "Avoid", and the filter "Hide models that cannot be called" leaves it out.

### Where did DeepSeek, Llama 3.3 and gpt-oss go on build.nvidia.com?

NVIDIA has taken them down. Asked on 2026-12-31, its API named these last days: `deepseek-v4.1-flash` 2026-11-16, `deepseek-v4-pro-0813` 2026-09-14, `llama-3.3-70b-instruct` 2026-08-26 and `gpt-oss-120b` 2026-09-03. Search for a name on the page to see the day it ended. [rules/retired.json](rules/retired.json) has the full list.

### How do I check whether a NIM model supports tool calling?

Look at "Claimed and measured" on the page of the model, or press **Tool calling** there. NIM Model Finder gives the model tasks with one right answer: call one tool, pick the right one of several, call none when none is needed, and use the result of one call in the next. It counts how often name and arguments are exactly right.

### What is the rate limit of the NVIDIA NIM API?

Users [report 40 requests a minute](https://forums.developer.nvidia.com/t/getting-429-too-many-request-for-nim-cloud-api/335755) for a free account. We know of no number from NVIDIA itself. NIM Model Finder sends at most 39 in any 60 seconds, however many tests you start, but it cannot see other programs that use the same key.

### Why does a model show "Not enough data"?

It has not been tested often enough. A verdict needs 20 automatic availability checks, and for agents also 13 tool tasks and 3 multi-step tasks. Until then the page shows an early result: the best model that fits your filters and answered its latest check. A perfect result from two tests would say very little.

### Does the Test button change the uptime?

No. People press it when something looks wrong, so twenty clicks during one outage would ruin a good model's rate. Its result appears under "Right now" and counts only for the speed.

### How long are results kept?

As long as you choose on the page: 1, 3, 7, 14 or 30 days, 7 at first. Every figure uses only this period, and older results are deleted. A model that leaves NVIDIA's list disappears from the page at once, and its data is deleted a day later.

### Where does the intelligence score come from?

From the [Epoch Capabilities Index](https://epoch.ai/eci) by Epoch AI. It rates the model in general, not NVIDIA's hosted copy. Many models have no score, and then the app says so. With your own Artificial Analysis key, their index is shown next to it on your computer.

### Why is the context window different from the model card?

A hosted model can be deployed with a smaller window than the model supports. Published sources also disagree: on 2026-12-31 the NVIDIA card of `minimax-m3.1-flash` said 1,000,000 tokens and models.dev said 262,144. The app asks the endpoint itself and shows what it answers.

### How many requests do the tests use?

None, until you start them. The Test button takes one request, or two for a model with tool calling. For automatic tests the page shows the number per day before you start: five agent models with the standard intervals take about 360. All requests share one limit of at most 39 per minute. [METHODOLOGY.md](METHODOLOGY.md) has the calculation.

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
