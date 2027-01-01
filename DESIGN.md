# Design

[中文](DESIGN.zh-CN.md)

NIM Model Finder answers one question: which hosted NVIDIA NIM model should I use for this? The page is a table with filters, and everything in it is evidence for the answer.

## Overview

```text
NVIDIA model list ─┐
NVIDIA model cards ┤                 ┌─ page (web/)
models.dev ────────┼─ facts ─┐       │
Epoch AI ──────────┘         ├─ view ─ rules ─┤
NIM API ── tests ── probes ──┘       │
                                     └─ command line, JSON
```

## Parts

| File | Task |
|---|---|
| `src/config.ts` | Reads and checks the environment variables |
| `src/keys.ts` | Keeps and checks the keys saved on the page |
| `src/catalog.ts` | Reads NVIDIA's catalogue pages for machines |
| `src/sources.ts` | Reads the model list, cards, metadata and scores |
| `src/card.ts` | Finds limits in the text of a model card |
| `src/identity.ts` | Decides which names mean the same model |
| `src/zip.ts` | Reads the Epoch AI download |
| `src/db.ts` | Keeps claims, measurements, single tests and changes in SQLite |
| `src/limiter.ts` | Keeps the distance between requests, also when the page and the command line run together |
| `src/nim.ts` | Sends a request, reads the stream and names the outcome |
| `src/errors.ts` | Sorts error texts of the hosted API |
| `src/probes.ts` | The tests |
| `src/monitor.ts` | Runs the tests you start, the automatic ones, and the clean-up |
| `src/settings.ts` | What you choose on the page: models, intervals, keeping time, tests and the comparison |
| `src/view.ts` | Joins everything known about a model |
| `src/compare.ts` | Works out the figures of the Compare page for one period |
| `src/rules.ts` | Turns it into verdicts with reasons |
| `src/snippets.ts` | Example code for a model |
| `src/server.ts` | Page and JSON API for this computer |
| `src/cli.ts` | Command line |
| `web/app.js` | The page |
| `web/sort.js` | Sorting by several columns |
| `web/i18n.js`, `web/zh.js` | Looks up a text in the chosen language, and the Chinese texts |

## Decisions

- **No total score.** A total hides why a model wins. The rules are checked one by one and the weakest result decides.
- **Unknown stays unknown.** A model without a score goes to the end of the list. When sources disagree about the context window, all values are shown, and the smallest one is used until it is measured.
- **A match must be unambiguous.** Sources spell names differently. If two models could be meant, none is matched, because a wrong score is worse than no score.
- **A source is used completely or not at all.** If a source fails, its last values stay, with their date. An empty model list counts as a failure, so that a hiccup does not look like a mass removal.
- **Fixed distance between requests.** Bursts are not possible, because the limit belongs to the whole account. The distance is a little longer than the limit needs, and a request that would leave too late takes a new place, so no 60 seconds hold more than 39 requests.
- **No packages at run time.** Node.js runs TypeScript directly and includes SQLite, so there is no build step and little that can become outdated.
- **The English text is the key.** The code stays readable, and a text without a translation would show in English. `npm test` reads the code and fails when a text has no Chinese version. The server writes English only; the page recognises its sentences and translates them, and leaves what NVIDIA wrote as it is.
- **No test without a person.** Tests spend your quota, so nothing runs until you press a button, and automatic tests are off after every start. What you choose is remembered, the running state is not.
- **A click is not a sample.** Results of the Test button are stored under their own name and never enter the uptime.
- **Places of their own.** A silent model blocks its place for a minute. Tests that you start have eight places and automatic ones four, so neither waits for the other.
- **A pause has an end.** When the API answers "too many requests", all requests wait as long as it asks, but never longer than 10 minutes. The page says so when the pause is long.
- **Stop means stop.** Waiting tests are dropped, and a running one ends before its next request, also while it waits for a pause to end. A stopped test stays due.
- **Only this computer.** Tests spend your quota. The server therefore refuses other host names, other websites and plain forms, and nothing that sends a request can be started by a plain link.
- **A key goes in, never out.** A key saved on the page is checked with its provider first, then kept in a file that only your user account can open. The page learns where a key is set, not the key, and it is not in the history file.
- **Outside text stays text.** Names and addresses from the sources may only contain harmless characters, and everything in an example is quoted, because people paste it into a shell.

## Data

`data/history.sqlite` holds the history. Claims (`facts`) and measurements are in separate tables, and each value has its source and time. Every single test is kept for the time you choose, so each percentage can be recalculated. The app deletes older results when it starts, every hour, and when you shorten the time.

The first reading of a source is the starting point and brings no news. A failed reading of the model list or the catalogue is repeated after 15 minutes. From then on, differences go into `changes`. A model that is missing from a complete list is hidden at once and deleted after 24 hours, in case the list was incomplete for a moment. Until then it may still be in the choice for automatic tests, and it is dropped there with the next change or start.

## Checks

`npm run check` checks the types. `npm test` runs the tests against a local stand-in for the API that answers like the real one, including its known error texts. The tests need no key and use no quota. One test compares the English and Chinese documents. GitHub runs both on Linux and macOS for every push to `main` and every pull request.
