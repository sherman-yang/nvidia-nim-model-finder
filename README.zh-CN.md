# NIM Model Finder

[![最新版本](https://img.shields.io/github/v/release/sherman-yang/nvidia-nim-model-finder)](https://github.com/sherman-yang/nvidia-nim-model-finder/releases/latest)
[![Star 数](https://img.shields.io/github/stars/sherman-yang/nvidia-nim-model-finder?style=flat)](https://github.com/sherman-yang/nvidia-nim-model-finder)
[![Fork 数](https://img.shields.io/github/forks/sherman-yang/nvidia-nim-model-finder?style=flat)](https://github.com/sherman-yang/nvidia-nim-model-finder/forks)
[![Node.js 22.18 或更新版本](https://img.shields.io/badge/Node.js-22.18%2B-5fa04e)](https://nodejs.org)
[![MIT 许可证](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[English](README.md)

NIM Model Finder 是一个免费开源的仪表盘和命令行工具，用你自己的 API key 测试、比较和监控 NVIDIA NIM（[build.nvidia.com](https://build.nvidia.com/models)）上的模型，帮你选出真正适合 AI Agent 或编程 Agent 的那一个。模型有没有回答、有多快、工具调用是否正确、实际部署的上下文窗口有多大。结果与 NVIDIA 的宣称值和公开的智能分数并排显示。

**它的不同之处：** 宣称值和实测值并排显示，没测过就写没测过，没有分数就空着。任何数值都不估算，每个结论都附上理由。

它在你的电脑上运行，支持中文和英文。

![NIM Model Finder 的表格：筛选条件、推荐的模型，以及智能分数、可用率、工具调用和上下文窗口等列](docs/page.zh-CN.png)

图中是虚构的模型。你看到的会是你自己的测试结果。

## 适合什么时候用

- 你要为编程 Agent、带工具的自动化、长文档、图片或数据提取挑选 NIM 模型。
- NVIDIA 列表里的某个模型超时或回答“找不到”，你想知道现在哪些能用。
- 你想看标有“Free Endpoint”的模型，并按智能分数、可用率或速度排序。
- 你用过的模型不见了，你需要它的停用日期和替代品。
- 你想让 AI Agent 根据 JSON 自己挑选模型。

它不是代理或路由，也不测试部署在你自己硬件上的 NIM 容器。

## 功能

- **完整目录。** NVIDIA 发布的每个模型：统一 API 上的、有独立地址的，或只能下载的。搜索已下架的模型时，会显示它停用的日期。
- **筛选和排序。** 预设编程 Agent、工具调用 Agent、长文档、图片、数据提取、快速对话和向量嵌入，可按应用掌握的所有信息筛选，并按一列或多列排序。
- **立即测试。** 每个模型都有“测试”按钮，另有一个按钮测试筛选出的所有模型。
- **按需自动测试。** 模型和间隔由你选。每次启动后都是关闭的。
- **明确的结论。** 推荐；可用，但有不足；不建议使用；或数据不足，并且总是附上理由。没有说不清来源的总分。
- **面向 Agent 的可靠性。** 可用率，正确的工具调用，完成的多步任务，以及出了什么问题。
- **真实的限制。** 找出实际部署的上下文窗口，它可能比模型卡写的小。
- **对比。** 一张表比较最多 12 个模型，并有状态随时间变化的条形图。
- **始终反映现状。** 记录模型何时出现、消失或悄悄改变，旧结果会自动删除。
- **页面和命令行。** 两者使用相同的数据和规则，页面支持中文和英文，每个显示数据的命令都可以输出 JSON。

## 安装

需要 [Node.js](https://nodejs.org) 22.18 或更新版本。应用本身不使用其他软件包。

```bash
git clone https://github.com/sherman-yang/nvidia-nim-model-finder.git
cd nvidia-nim-model-finder
npm start
```

打开 `http://localhost:4920`，在**密钥**中添加你的免费 NVIDIA key。在你要求之前，不会测试任何模型。

**[快速上手](QUICKSTART.zh-CN.md)**用五步带你从申请 key 到找到可用的模型，也说明了可选的第二个分数。

## 命令行

```bash
npm run nim -- find coding-agent
npm run nim -- find tool-agent --min-context 200k --free
npm run nim -- list --sort reliability
npm run nim -- show kimi-k3.1
npm run nim -- compare glm-5.3 minimax-m3.1
npm run nim -- test glm-5.3
npm run nim -- changes
```

| 命令 | 作用 |
|---|---|
| `serve` | 启动页面，与 `npm start` 相同 |
| `refresh` | 重新读取模型列表、模型卡和分数 |
| `find` | 按预设推荐模型，或列出所有预设 |
| `list` | 显示当前提供的所有模型 |
| `show` | 显示一个模型的全部信息 |
| `compare` | 并排显示两到四个模型 |
| `test` | 测试一个模型，加 `--agents` 则测试所有 Agent 模型 |
| `changes` | 显示新增、下架或改变的内容 |

`npm run nim -- help` 会列出所有选项。

### 给 AI Agent 和脚本使用

任何显示数据的命令都可以加 `--json`。直接调用 Node，这样只会输出 JSON：

```bash
node --disable-warning=ExperimentalWarning src/cli.ts find coding-agent --json
```

`picks` 里是推荐的模型和备选。没有模型通过时它是空的，所以使用第一项之前请先检查。`results` 里是所有候选模型及其结论和理由。提示信息会写到标准错误，例如模型列表因无法读取而过旧。

## 常见问题

### 编程 Agent 用哪个 NVIDIA NIM 模型最好？

没有哪个 NVIDIA NIM 模型永远最适合编程 Agent，因为模型有上有下，托管端点也时好时坏。想知道今天哪个能用，请在页面上点击**编程 Agent**，或运行 `npm run nim -- find coding-agent`。NIM Model Finder 先检查可用率、工具调用、多步任务和上下文窗口，再把通过的模型按智能分数排序。

### 怎样比较 NVIDIA NIM 模型？

NIM Model Finder 用一张表比较最多 12 个 NVIDIA NIM 模型：状态随时间变化的条形图、两种智能分数、可用率、工具调用、速度和上下文窗口，时间范围从最近 3 小时到 7 天。在表格中勾选模型并打开**对比**。点击列标题可以按一列或多列排序。在终端中，`npm run nim -- compare glm-5.3 minimax-m3.1` 可以对比两到四个模型。

### 哪些 NVIDIA NIM 模型是免费的？

2026-12-31，NVIDIA 的目录列出 90 个模型，其中 28 个标有“Free Endpoint”，里面 14 个是对话模型。打开筛选条件“标有‘Free Endpoint’”就能看到今天的情况。NVIDIA 的[试用条款](https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf)允许把托管的试用 API 用于测试和评估，不能用于生产。开始之前请先阅读条款，也请留意其中关于自动化测试的内容。

### 为什么 NVIDIA NIM 模型会超时或返回 404？

NVIDIA NIM 模型即使在列表里，也可能超时或返回 404。`GET /v1/models` 返回 200 时，对话请求可能[完全没有回答](https://forums.developer.nvidia.com/t/nvidia-nim-glm-5-3-chat-completions-time-out-while-v1-models-returns-http-200/385872)；列表里也有你的账号无法调用的模型。例如 2026-12-31，对 `gemma-3-12b-it` 的请求得到的回答是此账号“找不到”。点击**测试**，就能看到模型对你的 key 有什么反应。无法调用的模型会标为“不建议使用”，筛选条件“隐藏无法调用的模型”可以隐藏它们。

### NVIDIA NIM 模型有状态页吗？

NIM Model Finder 就是你所选 NVIDIA NIM 模型的状态页，用你自己的 key 实测：每个模型都有随时间变化的状态条、可用率、速度和最近的问题。NVIDIA 自己的[状态页](https://status.ngc.nvidia.com)只显示 build.nvidia.com 的整体状态，不显示每个模型。如果想不用 key 直接查看，[NIMStats](https://github.com/MauroDruwel/NIMStats) 会公布它每小时测试的结果。那些结果来自另一个账号和另一个地点，所以你的可能不同。

### build.nvidia.com 上的 DeepSeek、Llama 3.3 和 gpt-oss 去哪了？

NVIDIA 已把 DeepSeek 系列模型、Llama 3.3 70B 和 gpt-oss-120b 从 build.nvidia.com 下架。2026-12-31 查询时，它的 API 给出的停用日期是：`deepseek-v4.1-flash` 为 2026-11-16，`deepseek-v4-pro-0813` 为 2026-09-14，`llama-3.3-70b-instruct` 为 2026-08-26，`gpt-oss-120b` 为 2026-09-03。在页面上搜索名称，就能看到它的停用日期。完整列表在 [rules/retired.json](rules/retired.json) 里。

### 怎样检查 NIM 模型是否支持工具调用？

NIM Model Finder 用只有一个正确答案的任务来检查工具调用：调用一个工具，从多个工具中选对一个，不需要时不调用，以及把一次调用的结果用于下一次。它统计名称和参数完全正确的次数。在模型的详情页点击**工具调用**即可开始，结果会在“宣称值与实测值”里与 NVIDIA 的说法并列显示。

### NVIDIA NIM API 的请求上限是多少？

有用户[报告免费的 NVIDIA NIM 账号为每分钟 40 个请求](https://forums.developer.nvidia.com/t/getting-429-too-many-request-for-nim-cloud-api/335755)。我们不知道 NVIDIA 官方是否给出过数字。无论你启动多少测试，NIM Model Finder 在任意 60 秒内最多发出 39 个请求，但它看不到使用同一个 key 的其他程序。

### 智能分数从哪里来？

智能分数是 Epoch AI 的 [Epoch Capabilities Index](https://epoch.ai/eci)。它评价的是模型本身，不是 NVIDIA 托管的版本。很多模型没有分数，应用会直接说明。表格另有一列显示 Artificial Analysis 的指数，设置你自己的免费 key 后才有数据，只在你的电脑上显示。两者的刻度不同，只能在同一列内比较数字。

### 为什么上下文窗口和模型卡不一样？

NVIDIA 部署托管模型时，上下文窗口可能比模型本身支持的小。公开来源之间也有矛盾：2026-12-31，`minimax-m3.1-flash` 的 NVIDIA 模型卡写 1,000,000 tokens，models.dev 写 262,144。应用会直接询问端点，并显示端点的回答。

### 我的 key 或数据会被发送到别处吗？

NIM Model Finder 只会把你的 NVIDIA key 发给 NVIDIA。它来自环境变量，或页面上的**密钥**。在页面上保存的 key 以明文存放在 `data/keys.json`，只有你的用户账号能打开，Git 也会忽略它。页面不会再显示它。结果保存在你电脑上的数据库文件里，页面只响应来自本机的请求。

## 设置

模型、间隔、结果的保留时间、语言和 key 在页面上设置。其他设置都是环境变量，除了 key 以外都有默认值。

| 变量 | 默认值 | 含义 |
|---|---|---|
| `NVIDIA_API_KEY` | 无 | 你的 key，测试时需要。页面上**密钥**中保存的 key 优先 |
| `ARTIFICIAL_ANALYSIS_API_KEY` | 无 | 可选的第二个智能分数，只在你的电脑上显示。也可以在页面的**密钥**中设置 |
| `PORT` | `4920` | 页面的端口 |
| `HOST` | `127.0.0.1` | 页面监听的地址：`127.0.0.1` 或 `localhost`，因此只有本机能打开 |
| `NIM_DATA_DIR` | `data` | 保存历史的文件夹 |
| `NIM_RPM` | `39` | 每分钟请求数，最多 39 |
| `REFRESH_HOURS` | `12` | 两次读取来源的间隔。列表超过这个时间时，命令行会先重新读取再回答 |
| `IDLE_TIMEOUT_MS` | `60000` | 超过这个时间没有数据，请求就算失败 |
| `SLOW_TIMEOUT_MS` | `180000` | 你自己启动的测试会等这么久，因为有些模型确实很慢 |
| `HARD_TIMEOUT_MS` | `300000` | 单个请求的最长时间 |
| `MAX_429_RETRIES` | `2` | 收到“请求过多”后的重试次数 |
| `BACKOFF_429_MS` | `10000` | 收到“请求过多”后的首次等待时间，之后加倍。即使 NVIDIA 要求更久，一次等待也不超过 10 分钟 |

结论的规则在 [rules/presets.json](rules/presets.json) 里。可以在那里修改界限或增加预设。NVIDIA 已下架的模型在 [rules/retired.json](rules/retired.json) 里，日期是向 NVIDIA 查询时它给出的停用日期。

## 不支持的内容

- 只有用消息调用或提交文本做向量嵌入的模型才会被测量。有独立地址的模型只检查地址是否可用，因为每个的格式都不一样。
- 只能下载的模型只列出 NVIDIA 对它的说明，没有别的内容。
- 速度和可用率是从你的电脑测得的，在别处可能不同。
- 电脑休眠或应用关闭时，历史会有空档。

## 改成你自己的

如果你的需求不同，就 fork 一份。需要改的地方不多：[rules/presets.json](rules/presets.json) 是预设和结论的界限，`src/probes.ts` 是给模型的问题和工具任务，`src/sources.ts` 和 `src/catalog.ts` 是读取模型的来源，`src/nim.ts` 负责发送请求。想用于其他提供 OpenAI 兼容 API 的服务，从后面三处开始。

## 参与

- **有错误或缺少功能：** [报告问题](https://github.com/sherman-yang/nvidia-nim-model-finder/issues/new?template=problem.yml)或[提出想法](https://github.com/sherman-yang/nvidia-nim-model-finder/issues/new?template=idea.yml)。请先删除你的 key 和账号 ID。
- **它帮到了你：** [给这个仓库点个 star](https://github.com/sherman-yang/nvidia-nim-model-finder)，或告诉一位 Agent 总是遇到超时的朋友。
- **想帮忙写代码：** [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md) 介绍了五步完成第一个修改。

## 文档

- [QUICKSTART.zh-CN.md](QUICKSTART.zh-CN.md)：用五步从申请 key 到找到实测可用的模型
- [METHODOLOGY.zh-CN.md](METHODOLOGY.zh-CN.md)：每项测试、计数方法和局限
- [DESIGN.zh-CN.md](DESIGN.zh-CN.md)：各部分如何协作
- [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md)：如何参与
- [CHANGELOG.zh-CN.md](CHANGELOG.zh-CN.md)：有什么更新
- [SECURITY.zh-CN.md](SECURITY.zh-CN.md)：如何报告安全问题

## 许可证和来源

代码采用 [MIT 许可证](LICENSE)。智能分数来自 Epoch AI 的“Capabilities & benchmarking”，[epoch.ai](https://epoch.ai/benchmarks)，采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。模型数据来自 NVIDIA 和 [models.dev](https://models.dev)。本项目为非官方项目，与 NVIDIA 没有关联。
