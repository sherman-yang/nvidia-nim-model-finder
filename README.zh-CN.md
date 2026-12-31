# NIM Model Finder

[![MIT 许可证](https://img.shields.io/github/license/sherman-yang/nvidia-model-info)](LICENSE)

[English](README.md)

在 NVIDIA NIM（build.nvidia.com）上找到好模型。NVIDIA 目录里的每个模型都在这里，不只是统一 API 上的那些。你可以按智能分数、实测可用率、工具调用成功率、速度和实际部署的上下文窗口筛选和排序，并一键测试其中任何一个。

**它的不同之处：** 它用你自己的 key，在你需要的时候实测托管模型。宣称值和实测值并排显示，没测过就写没测过，没有分数就空着。任何数值都不估算。

它在你的电脑上运行，适合为 AI Agent 挑选模型的人，也适合自己挑选模型的 AI Agent。

## 功能

- **筛选。** 预设编程 Agent、工具调用 Agent、长文档、图片、数据提取、快速对话和向量嵌入，并可按应用掌握的所有信息筛选。条件可以组合，网址会保留它们。页面一开始显示全部模型；“Clear all filters, show only chat model”只留下可以对话的模型。
- **完整目录。** NVIDIA 发布的每个模型都在这里，取自它自己的页面：统一 API 上的、有独立地址的，以及只能下载的。每个都会标明属于哪一种。搜索 NVIDIA 已下架的模型时，会显示它停用的日期。
- **立即测试。** 每行都有 Test 按钮，另有一个按钮测试筛选出的所有模型。模型正在检查时，它的按钮会显示“In line”（排队中）或“Testing…”（测试中）并锁定。有独立地址的模型会在那个地址上用一个空请求检查。
- **按需自动测试。** 模型和间隔由你选，开启和停止也由你决定。每次启动后都是关闭的。
- **明确的结论。** 推荐、有限可用、避免或数据不足，并且总是附上理由。没有说不清来源的总分。
- **面向 Agent 的可靠性。** 可用率，正确的工具调用，完成的多步任务，以及出了什么问题。
- **按你的方式排序。** 点击任意一列即可。没有数值的模型总是排在最后。
- **真实的限制。** 找出实际部署的上下文窗口，它可能比模型卡写的小。
- **始终反映现状。** 记录模型何时出现、消失或悄悄改变。旧结果和下架的模型会自动删除。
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

在你要求之前，不会测试任何模型。点击某一行的 **Test**，或点击 **Test these** 测试筛选出的所有模型。结果显示在“Right now”（当前状态）一列。

如果需要可用率和结论，请为你关注的模型勾选 **Auto**，再点击 **Start**。一个结论需要 20 次可用性检查，每 30 分钟检查一次时大约需要 10 小时。应用只能在运行时测量。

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

`picks` 里是推荐的模型和备选。没有模型通过时它是空的，所以使用第一项之前请先检查。`results` 里是所有候选模型及其结论和理由。

## 常见问题

### 编程 Agent 用哪个 NVIDIA NIM 模型最好？

答案会变，因为模型有上有下，托管端点也时好时坏。运行 `npm run nim -- find coding-agent`。NIM Model Finder 先检查可用率、工具调用、多步任务和上下文窗口，再把通过的模型按智能分数排序。

### 为什么模型显示“Not enough data”（数据不足）？

因为测试次数还不够。一个结论需要 20 次自动的可用性检查，对 Agent 还需要 13 个工具任务和 3 个多步任务。在此之前，页面会显示早期结果：符合筛选条件、并且最近一次检查有回答的最佳模型。只测两次就全对，说明不了什么。

### Test 按钮会改变可用率吗？

不会。人们往往在出问题时才点它，如果在一次故障期间点二十次，就会毁掉一个好模型的比率。它的结果显示在“Right now”一列，只计入速度。

### 结果会保留多久？

由你在页面上选择：1、3、7、14 或 30 天，初始为 7 天。所有数字只使用这段时间的结果，更早的会被删除。从 NVIDIA 列表中消失的模型会立刻从页面消失，数据在一天后删除。

### 为什么有的模型在列表里，却立刻被标为“Avoid”（避免）？

NVIDIA 的列表里也有无法调用的模型。例如 2026-12-31，对 `gemma-3-12b-it` 的请求得到的回答是此账号“找不到”。无论模型卡怎么写，这样的模型都没有用处，所以会标为“Cannot be called”（无法调用）。使用筛选条件“Hide models that cannot be called”可以隐藏它们。

### 智能分数从哪里来？

来自 Epoch AI 的 [Epoch Capabilities Index](https://epoch.ai/eci)。它评价的是模型本身，不是 NVIDIA 托管的版本。很多模型没有分数，应用会直接说明。如果你有自己的 Artificial Analysis key，它的指数会在你的电脑上并排显示。

### 为什么上下文窗口和模型卡不一样？

托管模型部署时的窗口可能比模型本身支持的小。公开来源之间也有矛盾：2026-12-31，`minimax-m3.1-flash` 的 NVIDIA 模型卡写 1,000,000 tokens，models.dev 写 262,144。应用会直接询问端点，并显示端点的回答。

### 测试会用掉多少请求？

在你启动测试之前，一个也没有。Test 按钮使用一个请求，支持工具调用的模型使用两个。自动测试在开启之前，页面会显示每天的请求数：五个 Agent 模型按标准间隔约为 360 个。所有请求共用一个限速，每分钟最多 39 个。计算方法见 [METHODOLOGY.zh-CN.md](METHODOLOGY.zh-CN.md)。

### build.nvidia.com 上的模型可以免费用于生产吗？

不可以。NVIDIA 的[试用条款](https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf)允许把托管的试用 API 用于测试和评估，不能用于生产。开始之前请先阅读条款，也请留意其中关于自动化测试的内容。

### 我的 key 或数据会被发送到别处吗？

你的 NVIDIA key 只会发给 NVIDIA。它从环境变量读取，从不保存。结果保存在你电脑上的数据库文件里，页面只响应来自本机的请求。

## 设置

模型、间隔和结果的保留时间在页面上选择。其他设置都是环境变量，除了 key 以外都有默认值。

| 变量 | 默认值 | 含义 |
|---|---|---|
| `NVIDIA_API_KEY` | 无 | 你的 key，测试时需要 |
| `ARTIFICIAL_ANALYSIS_API_KEY` | 无 | 可选的第二个智能分数，只在你的电脑上显示 |
| `PORT` | `4920` | 页面的端口 |
| `HOST` | `127.0.0.1` | 页面监听的地址：`127.0.0.1` 或 `localhost`，因此只有本机能打开 |
| `NIM_DATA_DIR` | `data` | 保存历史的文件夹 |
| `NIM_RPM` | `39` | 每分钟请求数，最多 39 |
| `REFRESH_HOURS` | `12` | 两次读取来源的间隔 |
| `IDLE_TIMEOUT_MS` | `60000` | 超过这个时间没有数据，请求就算失败 |
| `SLOW_TIMEOUT_MS` | `180000` | 你自己启动的测试会等这么久，因为有些模型确实很慢 |
| `HARD_TIMEOUT_MS` | `300000` | 单个请求的最长时间 |
| `MAX_429_RETRIES` | `2` | 收到“请求过多”后的重试次数 |
| `BACKOFF_429_MS` | `10000` | 收到“请求过多”后的首次等待时间，之后加倍 |

结论的规则在 [rules/presets.json](rules/presets.json) 里。可以在那里修改界限或增加预设。NVIDIA 已下架的模型在 [rules/retired.json](rules/retired.json) 里，日期是向 NVIDIA 查询时它给出的停用日期。

## 不支持的内容

- 只有用消息调用或提交文本做向量嵌入的模型才会被测量。有独立地址的模型只检查地址是否可用，因为每个的格式都不一样。
- 只能下载的模型只列出 NVIDIA 对它的说明，没有别的内容。
- 速度和可用率是从你的电脑测得的，在别处可能不同。
- 电脑休眠或应用关闭时，历史会有空档。

## 文档

- [METHODOLOGY.zh-CN.md](METHODOLOGY.zh-CN.md)：每项测试、计数方法和局限
- [DESIGN.zh-CN.md](DESIGN.zh-CN.md)：各部分如何协作
- [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md)：如何参与
- [CHANGELOG.zh-CN.md](CHANGELOG.zh-CN.md)：有什么更新

## 许可证和来源

代码采用 [MIT 许可证](LICENSE)。智能分数来自 Epoch AI 的“Capabilities & benchmarking”，[epoch.ai](https://epoch.ai/benchmarks)，采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。模型数据来自 NVIDIA 和 [models.dev](https://models.dev)。本项目为非官方项目，与 NVIDIA 没有关联。
