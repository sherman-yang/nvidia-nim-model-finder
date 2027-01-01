# NIM Model Finder

[![Latest release](https://img.shields.io/github/v/release/sherman-yang/nvidia-nim-model-finder)](https://github.com/sherman-yang/nvidia-nim-model-finder/releases/latest)
[![Stars](https://img.shields.io/github/stars/sherman-yang/nvidia-nim-model-finder?style=flat)](https://github.com/sherman-yang/nvidia-nim-model-finder)
[![Forks](https://img.shields.io/github/forks/sherman-yang/nvidia-nim-model-finder?style=flat)](https://github.com/sherman-yang/nvidia-nim-model-finder/forks)
[![Node.js 22.18 or newer](https://img.shields.io/badge/Node.js-22.18%2B-5fa04e)](https://nodejs.org)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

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

- **Filters.** Presets for coding agents, tool-calling agents, long documents, images, data extraction, fast chat and embeddings, and filters for everything the app knows. They can be combined, and the page address keeps them. The main ones are always in view, "All filters" opens the rest, and every filter in force is a tag that one click removes. The page starts with every model; "Clear all filters, show only chat model" leaves the models you can talk to.
- **The whole catalogue.** Every model NVIDIA publishes, read from its own pages: the ones on the shared API, the ones with an address of their own, and the ones you can only download. Each one says which it is. A search for a model that NVIDIA has taken down shows the day it ended.
- **Test now.** Every row has a Test button, and one button tests all models that the filters show. A button says "In line" or "Testing…" and stays locked while its model is being checked. A model with its own address is checked at that address, with an empty request.
- **Automatic tests, if you want them.** You pick the models and the intervals, and you start and stop them. They are off after every start. New picks are added to the ones you have. A click on "13 models picked" shows only those, and "Remove failing" takes out the ones whose last 5 automatic checks all failed, once you confirm.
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

Open `http://localhost:4920`. Instead of the `export` line you can also save the key under **Keys** on the page. Without a key you see the published data, but nothing is tested. The next section explains how to get one.

Nothing is tested until you ask for it. Press **Test** in a row, or **Test these** for all models that the filters show. The answer appears in the column "Right now". The menu next to it adds tool calling, capabilities and the context window, and shows how many requests that takes. Afterwards one button picks the models that passed for automatic tests.

Did it find a model for you? [Give this repository a star](https://github.com/sherman-yang/nvidia-nim-model-finder). Many rankings on GitHub depend on stars, so yours helps others with the same question find it.

For uptime and a verdict, tick **Auto** for the models you care about and press **Start**. A verdict needs 20 availability checks, which take about 10 hours at one check every 30 minutes. The app can only measure while it runs.

## API keys

| Key | Needed for | Cost |
|---|---|---|
| NVIDIA | Testing models | Free for development |
| Artificial Analysis | The column "AA score"; optional | Free plan: internal use, organizations with fewer than 150 employees |

**Get the NVIDIA key**

1. Sign in at [build.nvidia.com/settings/api-keys](https://build.nvidia.com/settings/api-keys). You can create an account there.
2. Create a key and copy it. It starts with `nvapi-`.

**Get the Artificial Analysis key**

1. Open [artificialanalysis.ai/data-api](https://artificialanalysis.ai/data-api) and choose the free API key.
2. Sign in or sign up, create a key and copy it. Their terms don't allow you to republish the scores.

**Set a key**

- **On the page:** click **Keys** at the top right, paste the key and press **Save**. The app checks it first and uses it at once.
- **Or in your shell,** before `npm start`: `export NVIDIA_API_KEY="..."` or `export ARTIFICIAL_ANALYSIS_API_KEY="..."`.

If both are set, the key saved on the page is used.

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

There is no permanent best NVIDIA NIM model for a coding agent, because models come and go and the hosted endpoints have good and bad days. To see which one works today, click **Coding agent** on the page or run `npm run nim -- find coding-agent`. NIM Model Finder first checks uptime, tool calling, multi-step tasks and context window, and then sorts the models that pass by intelligence score.

### How do I compare NVIDIA NIM models?

NIM Model Finder shows up to 12 NVIDIA NIM models in one table: a status bar over time, both intelligence scores, uptime, tool calling, speed and context window, for the last 3 hours up to 7 days. Tick them in the table and open **Compare**. Click the column headers to sort by one or more of them. In a terminal, `npm run nim -- compare glm-5.3 minimax-m3.1` compares two to four. To compare all of them at once, sort the table by one or more columns.

### Which NVIDIA NIM models are free?

On 2026-12-31 NVIDIA's catalogue listed 90 models and labelled 28 of them "Free Endpoint", 14 of these for chat. Turn on the filter "Labelled “Free Endpoint”" to see today's. NVIDIA's [trial terms](https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf) allow the hosted trial API for testing and evaluation, not for production. Read them before you start, also with regard to automated tests.

### Why does an NVIDIA NIM model time out or answer 404?

An NVIDIA NIM model can be on the list and still time out or answer 404. `GET /v1/models` can return 200 while the chat request [gets no answer at all](https://forums.developer.nvidia.com/t/nvidia-nim-glm-5-3-chat-completions-time-out-while-v1-models-returns-http-200/385872), and the list also names models your account cannot call. On 2026-12-31 a request to `gemma-3-12b-it`, for example, was answered with "not found" for the account. Press **Test** to see what a model does for your key. One that cannot be called is marked "Avoid", and the filter "Hide models that cannot be called" leaves it out.

### Where did DeepSeek, Llama 3.3 and gpt-oss go on build.nvidia.com?

NVIDIA has taken the DeepSeek models, Llama 3.3 70B and gpt-oss-120b off build.nvidia.com. Asked on 2026-12-31, its API named these last days: `deepseek-v4.1-flash` 2026-11-16, `deepseek-v4-pro-0813` 2026-09-14, `llama-3.3-70b-instruct` 2026-08-26 and `gpt-oss-120b` 2026-09-03. Search for a name on the page to see the day it ended. [rules/retired.json](rules/retired.json) has the full list.

### How do I check whether a NIM model supports tool calling?

NIM Model Finder checks tool calling with tasks that have one right answer: call one tool, pick the right one of several, call none when none is needed, and use the result of one call in the next. It counts how often name and arguments are exactly right. Press **Tool calling** on the page of the model to start, and see the result next to NVIDIA's claim under "Claimed and measured".

### What is the rate limit of the NVIDIA NIM API?

Users [report 40 requests a minute](https://forums.developer.nvidia.com/t/getting-429-too-many-request-for-nim-cloud-api/335755) for a free NVIDIA NIM account. We know of no number from NVIDIA itself. NIM Model Finder sends at most 39 in any 60 seconds, however many tests you start, but it cannot see other programs that use the same key.

### Why does a model show "Not enough data"?

NIM Model Finder shows "Not enough data" until a model has had 20 automatic availability checks, and for agents also 13 tool tasks and 3 multi-step tasks. Until then the page shows an early result: the best model that fits your filters and answered its latest check. A perfect result from two tests would say very little.

### Does the Test button change the uptime?

The Test button does not change the uptime of a model. People press it when something looks wrong, so twenty clicks during one outage would ruin a good model's rate. Its result appears under "Right now" and counts only for the speed.

### How long are results kept?

NIM Model Finder keeps test results for 14 days at first, and you can choose 1, 3, 7, 14 or 30 days on the page. Every figure uses only this period, and older results are deleted. A model that leaves NVIDIA's list disappears from the page at once, and its data is deleted a day later.

### Where does the intelligence score come from?

The intelligence score is the [Epoch Capabilities Index](https://epoch.ai/eci) by Epoch AI. It rates the model in general, not NVIDIA's hosted copy. Many models have no score, and then the app says so. The table has a second column for the Artificial Analysis index, which fills when you set your own free key and is shown only on your computer. The two scales differ, so compare numbers only within one column.

### Why is the context window different from the model card?

NVIDIA can deploy a hosted model with a smaller context window than the model supports. Published sources also disagree: on 2026-12-31 the NVIDIA card of `minimax-m3.1-flash` said 1,000,000 tokens and models.dev said 262,144. The app asks the endpoint itself and shows what it answers.

### How many requests do the tests use?

NIM Model Finder sends no test request until you start a test. The Test button takes one request, or two for a model with tool calling. For automatic tests the page shows the number per day before you start: five agent models with the standard intervals take about 360. All requests share one limit of at most 39 per minute. [METHODOLOGY.md](METHODOLOGY.md) has the calculation.

### Is my key or data sent anywhere?

NIM Model Finder sends your NVIDIA key only to NVIDIA. It comes from the environment or from **Keys** on the page. A key you save on the page is kept as plain text in `data/keys.json`, which only your user account can open and Git ignores. The page never shows it again. The results stay in a database file on your computer, and the page only answers requests from this computer.

## Settings

Models, intervals, the time to keep results, the language and the keys are chosen on the page. Everything else is an environment variable, and all but the keys have a default.

| Variable | Default | Meaning |
|---|---|---|
| `NVIDIA_API_KEY` | none | Your key; needed for tests. A key saved under **Keys** on the page goes before it |
| `ARTIFICIAL_ANALYSIS_API_KEY` | none | Optional second intelligence score, shown only on your computer. **Keys** on the page works for it too |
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

## Make it your own

Fork it when your needs differ from these. The parts you would change are few: [rules/presets.json](rules/presets.json) holds the presets and the limits of the verdicts, `src/probes.ts` the questions and tool tasks the models get, `src/sources.ts` and `src/catalog.ts` the places where models are read, and `src/nim.ts` the requests. To use it for another provider with an OpenAI-compatible API, start with the last three.

## Report a problem

- **Something is wrong or missing:** [report a problem](https://github.com/sherman-yang/nvidia-nim-model-finder/issues/new?template=problem.yml) or [suggest an idea](https://github.com/sherman-yang/nvidia-nim-model-finder/issues/new?template=idea.yml). Remove your key and account ID first.

## Support this project

- Tell a friend whose agent keeps running into timeouts.
- [Give this repository a star](https://github.com/sherman-yang/nvidia-nim-model-finder).
- Help with code: [CONTRIBUTING.md](CONTRIBUTING.md) shows the first change in five steps.

## Documentation

- [METHODOLOGY.md](METHODOLOGY.md): every test, how it is counted, and its limits
- [DESIGN.md](DESIGN.md): how the parts work together
- [CONTRIBUTING.md](CONTRIBUTING.md): how to help
- [CHANGELOG.md](CHANGELOG.md): what is new

## License and sources

The code is under the [MIT license](LICENSE). Intelligence scores are from Epoch AI, "Capabilities & benchmarking", [epoch.ai](https://epoch.ai/benchmarks), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Model data is from NVIDIA and [models.dev](https://models.dev). This project is unofficial and not affiliated with NVIDIA.
