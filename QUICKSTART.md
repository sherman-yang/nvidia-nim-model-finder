# Quick start

[中文](QUICKSTART.zh-CN.md)

From nothing to a tested NVIDIA NIM model for your agent, in five steps.

## 1. Start the app

You need [Node.js](https://nodejs.org) 22.18 or newer.

```bash
git clone https://github.com/sherman-yang/nvidia-nim-model-finder.git
cd nvidia-nim-model-finder
npm start
```

Open `http://localhost:4920`.

## 2. Add your NVIDIA key

1. Sign in at [build.nvidia.com/settings/api-keys](https://build.nvidia.com/settings/api-keys). You can create an account there. The key is free for development.
2. Create a key and copy it. It starts with `nvapi-`.
3. Click **Keys** at the top right of the app, paste the key and press **Save**. The app checks it first and uses it at once.

## 3. Test the models

Choose what you need the model for, such as **Coding agent**. Then press **Test these**. The column "Right now" shows which models answer and how fast.

To check tool calling too, tick it in the menu **Tests** first. The menu shows how many requests that takes.

## 4. Find out which ones stay reliable

One answer proves little. Press **Select the … that succeeded**, then **Start**. Keep the app running: a verdict needs 20 checks, which take about 10 hours at one check every 30 minutes.

## 5. Use the model

Click the name of a model. Its page has the button **Copy model ID**, all its results, and code you can copy under "Use it".

Did it find a model for you? [Give this repository a star](https://github.com/sherman-yang/nvidia-nim-model-finder). Many rankings on GitHub depend on stars, so yours helps others with the same question find it.

## Optional: a second intelligence score

The column "AA score" needs a key from Artificial Analysis. Their free plan is for internal use in organizations with fewer than 150 employees, and their terms don't allow you to republish the scores.

1. Open [artificialanalysis.ai/data-api](https://artificialanalysis.ai/data-api) and choose the free API key.
2. Sign in or sign up, create a key and copy it.
3. Save it under **Keys**, like the first one.

## Set the keys in your shell instead

Run these lines before `npm start`. A key saved on the page goes before the one in the shell.

```bash
export NVIDIA_API_KEY="nvapi-..."
export ARTIFICIAL_ANALYSIS_API_KEY="..."
```

## If something does not work

- **Nothing can be tested:** the key is missing. Look under **Keys**.
- **A model times out:** try it again later, or use another one. Being on NVIDIA's list does not mean that it answers.
- **The automatic tests are off:** they stop whenever the app stops. Press **Start** again.

More: [all features and settings](README.md), [how the tests work](METHODOLOGY.md).
