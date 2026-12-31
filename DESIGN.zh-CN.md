# 设计

[English](DESIGN.md)

NIM Model Finder 回答一个问题：这件事该用哪个 NVIDIA NIM 托管模型？其他一切都是这个答案的证据。

## 概览

```text
NVIDIA model list ─┐
NVIDIA model cards ┤                 ┌─ page (web/)
models.dev ────────┼─ facts ─┐       │
Epoch AI ──────────┘         ├─ view ─ rules ─┤
NIM API ── tests ── probes ──┘       │
                                     └─ command line, JSON
```

## 组成部分

| 文件 | 任务 |
|---|---|
| `src/config.ts` | 读取并检查环境变量 |
| `src/sources.ts` | 读取模型列表、模型卡、元数据和分数 |
| `src/card.ts` | 从模型卡文字中找出限制 |
| `src/identity.ts` | 判断哪些名称指同一个模型 |
| `src/zip.ts` | 读取 Epoch AI 的下载文件 |
| `src/db.ts` | 用 SQLite 保存宣称值、实测值、单次测试和变更 |
| `src/limiter.ts` | 保持请求之间的间隔，页面和命令行同时运行时也一样 |
| `src/nim.ts` | 发送请求、读取数据流并给结果命名 |
| `src/errors.ts` | 对托管 API 的报错文字分类 |
| `src/probes.ts` | 各项测试 |
| `src/monitor.ts` | 决定哪些测试到期并运行 |
| `src/view.ts` | 汇总一个模型的全部信息 |
| `src/rules.ts` | 把信息变成附带理由的结论 |
| `src/snippets.ts` | 模型的示例代码 |
| `src/server.ts` | 供本机使用的页面和 JSON API |
| `src/cli.ts` | 命令行 |

## 设计决定

- **没有总分。** 总分会掩盖模型胜出的原因。规则逐条检查，由最弱的一项决定。
- **未知就是未知。** 没有分数的模型排在最后。各来源对上下文窗口说法不一时，全部显示，测量之前使用最小的值。
- **匹配必须没有歧义。** 各来源的名称写法不同。如果可能指两个模型，就都不匹配，因为错误的分数比没有分数更糟。
- **一个来源要么完整使用，要么不用。** 来源读取失败时，保留上次的数值和日期。空的模型列表算作失败，以免一次小故障看起来像大规模下架。
- **请求之间间隔固定。** 不会出现突发请求，因为限额属于整个账号。
- **运行时没有软件包。** Node.js 可以直接运行 TypeScript，并内置 SQLite，所以没有构建步骤，会过时的东西也很少。
- **只限本机。** 测试会消耗你的额度，因此后端会拒绝其他主机名、其他网站和普通表单。

## 数据

历史保存在 `data/history.sqlite`。宣称值（`facts`）和实测值在不同的表里，每个值都有来源和时间。每一次测试都会保留，所以每个百分比都可以重新计算。

第一次读取某个来源是起点。从那以后，差异会写入 `changes`。

## 检查

`npm run check` 检查类型。`npm test` 用一个本地替身运行测试，它像真实 API 一样回答，包括已知的报错文字。测试不需要 key，也不消耗额度。其中一项测试会比较中英文文档。
