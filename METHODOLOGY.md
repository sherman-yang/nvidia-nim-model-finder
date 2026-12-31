# Test method

[中文](METHODOLOGY.zh-CN.md)

This page says what NIM Model Finder measures, how it counts, and what the numbers cannot tell. The code is in [src/probes.ts](src/probes.ts), [src/view.ts](src/view.ts) and [src/rules.ts](src/rules.ts).

## Principles

1. A measured value and a claimed value are never mixed. The page always says which one it shows.
2. An inconclusive test stores no value. An earlier value stays, with its date.
3. A rate is always shown with its sample count.
4. Our own problems do not count against a model: a used-up quota, a refused key and a broken connection are recorded, but left out of the uptime.

## Which models are tested

| Group | On 2026-12-31 | Availability | Tool calling | Capabilities and context |
|---|---|---|---|---|
| Agent models: chat models that claim or showed tool calling | 13 | every 30 minutes | daily | weekly |
| Other chat models and embedding models | 12 | every 6 hours | on request, chat only | on request, chat only |
| Everything else | 8 | no | no | no |

## Availability and speed

Chat models count from 1 to 50 with at most 512 tokens of output. Embedding models turn one sentence into a vector. The check is passed when an answer arrives completely, no matter what it says. It fails when nothing arrives for 60 seconds.

- **Uptime** is the share of passed checks. Tool tests do not count, because they are not spread evenly over the day.
- **Time to first token** is the time until the first piece of answer, reasoning or tool call. "Typical" is the median of the last 7 days, from 5 values on. "Slowest 5%" is the 95th percentile, from 20 values on. Waiting for our own rate limit is not included.
- **Tokens per second** is the token count reported by the API, divided by the time after the first token. Without a reported count there is no value.

## Tool calling

Each round has five tools to choose from: weather, calendar, file search, order lookup and parcel tracking.

| Task | Repeats | Passed when |
|---|---|---|
| Call one tool | 5 | One weather call for Calgary, unit celsius or not given |
| Pick the right tool | 5 | One calendar call with the exact date and the number 45, not the text "45" |
| No tool needed | 3 | The sum 17 + 25 is answered with 42, without a call |
| Several steps | 3 | The order gives a tracking number, the tracking number gives a date, and the answer names this date |

The first three tasks make up **tool-call success**, the last one is **multi-step success**. Both cover the last 30 days. Requests without an answer are left out, because they already lower the uptime, and so are answers that reached our limit of 8192 tokens. After three failed requests in a row the round stops.

## Capabilities

| Capability | Test |
|---|---|
| JSON schema output | The question does not mention JSON. The answer must fit the schema that was sent along |
| Several tools at once | Two cities in one question, three tries. Most answers must contain both calls |
| Required tool call | A greeting with `tool_choice: "required"`. A call must come |
| Reads images | A red picture. The answer must say red. Only for models that claim image input |
| Reasoning | Looks for reasoning in a normal answer, then with `chat_template_kwargs`, then with `reasoning_effort` |

## Context window

The hosted API does not publish the deployed window, so the app asks for it:

1. It requests an impossible output length. The refusal comes before any work is done and usually names the limit.
2. If the refusal names no number, the app searches for the largest accepted value, with at most 36 requests. A longer prompt then shows whether this is the context window or only an output limit.
3. If the endpoint silently accepts everything, or names only an output limit, the app sends a prompt that is longer than the claimed window. If even that is accepted, the result is "at least" this size. This prompt has several megabytes, so it is sent only while the window is unknown, or when you start the test yourself.

## Verdicts

| Rule | Good | Usable | Samples needed |
|---|---|---|---|
| Uptime, 7 days | 97% | 85% | 20 |
| Tool-call success | 95% | 80% | 13 |
| Multi-step success | 90% | 65% | 3 |

A model is **Recommended** when every rule of the preset is good, and **Usable with limits** when at least one is only usable. Below that the verdict is **Avoid**. A context window that is only claimed counts as a limit. If a rule has too few samples, the verdict is **Not enough data**. A model that lacks something the preset needs **does not fit**. A model that NVIDIA lists but answers with "not found" is marked Avoid at once.

These limits are our choice, not a standard. They are in [rules/presets.json](rules/presets.json).

The backups come from other publishers if possible, because models of one publisher are more likely to share a problem. That is an assumption, not a measurement.

## How many requests this takes

| Test | Calculation | Per day |
|---|---|---|
| Availability, agent models | 13 models × 48 | 624 |
| Tool calling | 13 models × 22 | 286 |
| Availability, other models | 12 models × 4 | 48 |
| Total | | 958 |

The weekly test takes 5 to 9 requests per model for capabilities and usually 1 or 2 for the context window. A repeated request adds to these numbers.

## Limits of the method

- The tasks are short. A long agent session can fail in ways that they do not show.
- Three multi-step tasks a day are a small sample. Look at the count, not only at the percentage.
- All results are from one computer, one network and one account.
- The intelligence score rates the model in general. The hosted copy can behave differently.
