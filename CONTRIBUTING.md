# Contributing

[中文](CONTRIBUTING.zh-CN.md)

## Without code

- Tell us which model surprised you, and what you used it for.
- Report an error text of the hosted API that the app does not understand. The model page shows it under "Latest problems".
- Remove keys and private data before you post anything.

## First change in five steps

1. Install Node.js 22.18 or newer.
2. Run `npm install`. It is only needed for the type check.
3. Make the change, with a test. The tests need no key.
4. Run `npm run check` and `npm test`.
5. Open a pull request that says what changes for the user.

## What makes a change easy to accept

- Claimed and measured values stay separate, and nothing is estimated.
- A new test says in [METHODOLOGY.md](METHODOLOGY.md) what it counts and how many requests it takes.
- Documents change in English and Chinese together. `npm test` checks that both have the same structure.
- Texts on the page have a Chinese version in `web/zh.js`. `npm test` names the ones that are missing. If you don't know Chinese, say so in the pull request.
- No new packages at run time.
