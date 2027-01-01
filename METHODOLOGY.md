# Test method

[中文](METHODOLOGY.zh-CN.md)

This page says what NIM Model Finder measures, how it counts, and what the numbers cannot tell. The code is in [src/probes.ts](src/probes.ts), [src/view.ts](src/view.ts) and [src/rules.ts](src/rules.ts).

## Which period counts

All figures use the period you choose on the page: the last 1, 3, 7, 14 or 30 days, 14 at first. Hosted models change quickly, so older results say little about today. They are deleted, and a measured value that is too old gives way to the claimed one. A model that leaves NVIDIA's list disappears from the page at once, and its data is deleted a day later.

## Principles

1. A measured value and a claimed value are never mixed. The page always says which one it shows.
2. An inconclusive test stores no value. An earlier value stays, with its date, until it is older than the time you keep results.
3. A rate is always shown with its sample count.
4. Our own problems do not count against a model: a used-up quota, a refused key and a broken connection are recorded, but left out of the uptime.

## Which models are tested

Only those you ask for. The Test button tests at once. Automatic tests cover the models you picked, at the intervals you chose, and only after you press Start.

What can be tested follows the route NVIDIA documents for the model, not what kind of model it is. The kind comes from NVIDIA's own label "chat" where there is one, and otherwise from the name, the labels and the description.

| Group | Availability | Tool calling | Capabilities and context |
|---|---|---|---|
| Agent models: chat models on the shared API that claim or showed tool calling | yes | yes | yes |
| Other models called with messages | yes | on request | yes |
| Models called with a text to embed | yes | no | no |
| Models with an address of their own | address check only | no | no |
| Models NVIDIA offers only as a download | no | no | no |

The longer tests wait until the model has answered its latest check.

An address check sends an empty request to the model's own address. A complaint about the missing fields proves that the address is there and takes the key, so it counts as a success; "out of service" and "not found" are answers too. Such a request is normally refused before the model runs, so this says nothing about the quality of its answers. Only a person can start one, and it never counts towards a rate or a verdict.

## Availability and speed

Chat models count from 1 to 50 with at most 512 tokens of output. Embedding models turn one sentence into a vector. The check is passed when an answer arrives completely, no matter what it says. It fails when nothing arrives for 60 seconds.

- **Uptime** is the share of passed automatic checks. Tool tests and the Test button do not count, because they are not spread evenly over the day.
- **Failing** means that the last 5 automatic checks or more all failed, with no answer in between. Failures of your own key, quota or connection are left out. "Remove failing" uses this number, the verdict does not.
- **Bars in the table** repeat the number above them. The one for intelligence runs from the lowest to the highest score in the catalogue. The ones for uptime, tool calls and multi-step tasks take the colour of the limits only when there are enough samples for a verdict; until then they are grey.
- **Time to first token** is the time until the first piece of answer, reasoning or tool call. "Typical" is the median of all answers, including those to the Test button, and the page shows how many there are. "Slowest 5%" is the 95th percentile of the automatic checks, from 20 values on. Waiting for our own rate limit is not included.
- **Tokens per second** is the token count reported by the API, divided by the time after the first token. Without a reported count there is no value.

## The Test button

It sends the availability question once and, if the model answers and claims tool calling, the task "Call one tool" once; for a model with its own address it sends the address check instead. The result appears under "Right now". It counts for the speed, but for no rate and no verdict. A test you start waits up to three minutes, because some models really are that slow, while an automatic check still counts 60 seconds as a failure. An answer that came later than that is marked "Slow". The model page can also start a full round of the other tests, and that round counts.

## Tool calling

Each round has five tools to choose from: weather, calendar, file search, order lookup and parcel tracking.

| Task | Repeats | Passed when |
|---|---|---|
| Call one tool | 5 | One weather call for Calgary, unit celsius or not given |
| Pick the right tool | 5 | One calendar call with the exact date and the number 45, not the text "45" |
| No tool needed | 3 | The sum 17 + 25 is answered with 42, without a call |
| Several steps | 3 | The order gives a tracking number, the tracking number gives a date, and the answer names this date |

The first three tasks make up **tool-call success**, the last one is **multi-step success**. Requests without an answer are left out, because they already lower the uptime, and so are answers that reached our limit of 8192 tokens. After three failed requests in a row the round stops.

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
| Uptime | 97% | 85% | 20 |
| Tool-call success | 95% | 80% | 13 |
| Multi-step success | 90% | 65% | 3 |

A model is **Recommended** when every rule of the preset is good, and **Usable with limits** when at least one is only usable. Below that the verdict is **Avoid**. A context window that is only claimed counts as a limit. If a rule has too few samples, the verdict is **Not enough data**. Until then the page shows an early result: the best model that fits your filters and answered its latest check. A model that lacks something the preset needs **does not fit**. A model that NVIDIA lists but answers with "not found" is marked Avoid at once.

These limits are our choice, not a standard. They are in [rules/presets.json](rules/presets.json).

The backups come from other publishers if possible, because models of one publisher are more likely to share a problem. That is an assumption, not a measurement.

## What the Compare page shows

One table: the status over time of each model, and next to it the same figures as on the Models page. The chosen period applies to the status bar, the uptime and the speed; the other columns use all stored results. The status bar and the uptime count automatic checks, without problems of our own quota, key or connection. First token and tokens per second are typical values (medians) of every successful check in that period, including those you started yourself.

A model **succeeded** in a run of "Test these" when it passed every ticked test that it can take. Quick test: it answered. Tool calling: its tool calls and multi-step tasks in this run are at least usable. Capabilities: the test learned something. Context window: a size was measured, or a lower limit for it.

## How many requests this takes

| Test | Requests per model |
|---|---|
| Test button | 1, or 2 with a tool call |
| Availability | 1 |
| Tool calling | 22 |
| Capabilities | 5 to 9 |
| Context window | usually 1 or 2, at most 36 and one long input |

At the standard intervals one agent model takes 48 requests a day for availability, 22 for tool calling and at most 2 for the weekly tests. The page adds this up for the models you picked. A repeated request adds to these numbers.

Every request with your key waits in one queue: automatic tests, the Test buttons, the command line and the reading of NVIDIA's lists. The queue lets at most 39 requests start in any 60 seconds, so more tests at once only take longer. It cannot see other programs that use the same key.

## Limits of the method

- The tasks are short. A long agent session can fail in ways that they do not show.
- Three multi-step tasks per round are a small sample. Look at the count, not only at the percentage.
- All results are from one computer, one network and one account.
- The intelligence score rates the model in general. The hosted copy can behave differently.
