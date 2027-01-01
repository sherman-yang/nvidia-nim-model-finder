# Contributing

[中文](CONTRIBUTING.zh-CN.md)

You don't have to write code to help: an idea, a question or a wrong result is just as useful. You can write in any language.

## Without code

- Tell me which model surprised you, and what you used it for.
- [Suggest an idea](https://github.com/sherman-yang/nvidia-nim-model-finder/issues/new?template=idea.yml). Say when you last needed it. That helps more than a finished solution.
- [Report a problem](https://github.com/sherman-yang/nvidia-nim-model-finder/issues/new?template=problem.yml).
- Report an error text of the hosted API that the app does not understand. The model page shows it under "Latest problems".
- Remove keys and private data before you post anything.

## First change in five steps

1. Pick something that annoys you. For a larger change, open an issue first, so that nobody works for nothing.
2. Fork the repository, install Node.js 22.18 or newer, and run `npm install`. It is only needed for the type check.
3. Make the change, with a test. The tests need no key.
4. Run `npm run check` and `npm test`. GitHub runs both again for every pull request.
5. Open a pull request that says what changes for the user.

## What makes a change easy to accept

- Claimed and measured values stay separate, and nothing is estimated.
- A new test says in [METHODOLOGY.md](METHODOLOGY.md) what it counts and how many requests it takes.
- Documents change in English and Chinese together. `npm test` checks that both have the same structure.
- Texts on the page have a Chinese version in `web/zh.js`. `npm test` names the ones that are missing. If you don't know Chinese, say so in the pull request.
- No new packages at run time.
