# NIM Model Finder

[![MIT 许可证](https://img.shields.io/github/license/sherman-yang/nvidia-model-info)](LICENSE)

[English](README.md)

在 NVIDIA NIM（build.nvidia.com）上找到好模型。说出你要做什么，NIM Model Finder 会推荐一个托管模型和两个备选，并给出证据：智能分数、实测可用率、工具调用成功率、速度，以及实际部署的上下文窗口。

**它的不同之处：** 它用你自己的 key 反复实测托管模型。宣称值和实测值并排显示，没测过就写没测过，没有分数就空着。任何数值都不估算。

它在你的电脑上运行，适合为 AI Agent 挑选模型的人，也适合自己挑选模型的 AI Agent。

## 功能

- **选型器。** 预设编程 Agent、工具调用 Agent、长文档、图片、数据提取、快速对话和向量嵌入。
- **明确的结论。** 推荐、有限可用、避免或数据不足，并且总是附上理由。没有说不清来源的总分。
- **面向 Agent 的可靠性。** 24 小时、7 天和 30 天的可用率，正确的工具调用，完成的多步任务，以及出了什么问题。
- **按你的方式排序。** 智能水平、可靠性、速度、上下文窗口或热度。
- **真实的限制。** 找出实际部署的上下文窗口，它可能比模型卡写的小。
- **历史。** 记录模型何时出现、消失或悄悄改变。
- **页面和命令行。** 两者使用相同的数据和规则，每个显示数据的命令都可以输出 JSON。

## 安装

需要 [Node.js](https://nodejs.org) 22.18 或更新版本。应用本身不使用其他软件包。

```bash
git clone https://github.com/sherman-yang/nvidia-model-info.git
cd nvidia-model-info
export NVIDIA_API_KEY="nvapi-..."
npm start
```

打开 `http://localhost:4920`。没有 key 时可以看到公开数据，但不会进行任何测试。可以在 [build.nvidia.com](https://build.nvidia.com) 创建 key。

第一批结论需要时间：按标准设置，20 次可用性检查大约需要 10 小时。请让应用保持运行，因为它只能在运行时测量。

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
| `serve` | 启动页面和定时测试，与 `npm start` 相同 |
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

`picks` 里是推荐的模型和备选。没有模型通过时它是空的，所以使用第一项之前请先检查。`results` 里是所有候选模型及其结论和理由。

## 常见问题

### 编程 Agent 用哪个 NVIDIA NIM 模型最好？

答案会变，因为模型有上有下，托管端点也时好时坏。运行 `npm run nim -- find coding-agent`。NIM Model Finder 先检查可用率、工具调用、多步任务和上下文窗口，再把通过的模型按智能分数排序。

### 为什么模型显示“Not enough data”（数据不足）？

因为测试次数还不够。一个结论需要 20 次可用性检查，对 Agent 还需要 13 个工具任务和 3 个多步任务。只测两次就全对，说明不了什么。

### 为什么有的模型在列表里，却立刻被标为“Avoid”（避免）？

NVIDIA 的列表里也有无法调用的模型。例如 2026-12-31，对 `gemma-3-12b-it` 的请求得到的回答是此账号“找不到”。无论模型卡怎么写，这样的模型都没有用处。

### 智能分数从哪里来？

来自 Epoch AI 的 [Epoch Capabilities Index](https://epoch.ai/eci)。它评价的是模型本身，不是 NVIDIA 托管的版本。很多模型没有分数，应用会直接说明。如果你有自己的 Artificial Analysis key，它的指数会在你的电脑上并排显示。

### 为什么上下文窗口和模型卡不一样？

托管模型部署时的窗口可能比模型本身支持的小。公开来源之间也有矛盾：2026-12-31，`minimax-m3.1-flash` 的 NVIDIA 模型卡写 1,000,000 tokens，models.dev 写 262,144。应用会直接询问端点，并显示端点的回答。

### 测试会用掉多少请求？

按 2026-12-31 的 13 个 Agent 模型和 12 个其他模型计算，每天约 960 个，另加每周一次的能力检查。所有请求共用一个限速，每分钟最多 39 个。计算方法见 [METHODOLOGY.zh-CN.md](METHODOLOGY.zh-CN.md)。

### build.nvidia.com 上的模型可以免费用于生产吗？

不可以。NVIDIA 的[试用条款](https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf)允许把托管的试用 API 用于测试和评估，不能用于生产。开始之前请先阅读条款，也请留意其中关于自动化测试的内容。

### 我的 key 或数据会被发送到别处吗？

你的 NVIDIA key 只会发给 NVIDIA。它从环境变量读取，从不保存。结果保存在你电脑上的数据库文件里，页面只响应来自本机的请求。

## 设置

所有设置都是环境变量，除了 key 以外都有默认值。

| 变量 | 默认值 | 含义 |
|---|---|---|
| `NVIDIA_API_KEY` | 无 | 你的 key，测试时需要 |
| `ARTIFICIAL_ANALYSIS_API_KEY` | 无 | 可选的第二个智能分数，只在你的电脑上显示 |
| `PORT` | `4920` | 页面的端口 |
| `HOST` | `127.0.0.1` | 页面监听的地址 |
| `NIM_DATA_DIR` | `data` | 保存历史的文件夹 |
| `NIM_RPM` | `39` | 每分钟请求数，最多 39 |
| `HEARTBEAT_MINUTES` | `30` | Agent 模型两次可用性检查的间隔 |
| `AGENT_TEST_HOURS` | `24` | 两次工具调用测试的间隔 |
| `CAPABILITY_TEST_DAYS` | `7` | 两次能力和上下文测试的间隔 |
| `REFRESH_HOURS` | `12` | 两次读取来源的间隔 |
| `IDLE_TIMEOUT_MS` | `60000` | 超过这个时间没有数据，请求就算失败 |
| `HARD_TIMEOUT_MS` | `300000` | 单个请求的最长时间 |
| `MAX_429_RETRIES` | `2` | 收到“请求过多”后的重试次数 |
| `BACKOFF_429_MS` | `10000` | 收到“请求过多”后的首次等待时间，之后加倍 |

结论的规则在 [rules/presets.json](rules/presets.json) 里。可以在那里修改界限或增加预设。

## 不支持的内容

- 重排、安全、翻译、图像生成、语音和科学模型会列出，但不测试。
- 模型来自托管 API 的模型列表。build.nvidia.com 上只提供下载的内容不在其中。
- 速度和可用率是从你的电脑测得的，在别处可能不同。
- 电脑休眠时，历史会有空档。

## 文档

- [METHODOLOGY.zh-CN.md](METHODOLOGY.zh-CN.md)：每项测试、计数方法和局限
- [DESIGN.zh-CN.md](DESIGN.zh-CN.md)：各部分如何协作
- [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md)：如何参与
- [CHANGELOG.zh-CN.md](CHANGELOG.zh-CN.md)：有什么更新

## 许可证和来源

代码采用 [MIT 许可证](LICENSE)。智能分数来自 Epoch AI 的“Capabilities & benchmarking”，[epoch.ai](https://epoch.ai/benchmarks)，采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。模型数据来自 NVIDIA 和 [models.dev](https://models.dev)。本项目为非官方项目，与 NVIDIA 没有关联。
