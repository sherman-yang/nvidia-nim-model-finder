# 参与贡献

[English](CONTRIBUTING.md)

不写代码也能帮忙：一个想法、一个问题或一个错误的结果同样有用。可以用任何语言。

## 不写代码也可以

- 告诉我哪个模型让你意外，以及你用它做什么。
- [提出想法](https://github.com/sherman-yang/nvidia-nim-model-finder/issues/new?template=idea.yml)，并说明你最近一次什么时候需要它，这比现成的方案更有帮助。
- [报告问题](https://github.com/sherman-yang/nvidia-nim-model-finder/issues/new?template=problem.yml)。
- 报告应用不认识的托管 API 报错文字。模型页的“最近的问题”里可以看到它。
- 发布任何内容之前，请先删除 key 和私人数据。

## 五步完成第一个修改

1. 选一个让你不满意的地方。较大的改动请先提 issue，免得白费功夫。
2. fork 这个 repo，安装 Node.js 22.18 或更新版本，然后运行 `npm install`。只有类型检查需要它。
3. 完成修改并加上测试。测试不需要 key。
4. 运行 `npm run check` 和 `npm test`。GitHub 会对每个 pull request 再运行一遍。
5. 提交 pull request，说明对用户有什么改变。

## 怎样的修改容易被接受

- 宣称值和实测值保持分开，任何数值都不估算。
- 新的测试要在 [METHODOLOGY.zh-CN.md](METHODOLOGY.zh-CN.md) 中说明计数方法和所需请求数。
- 中英文文档一起修改。`npm test` 会检查两者结构是否相同。
- 页面上的文字在 `web/zh.js` 中有中文版本，`npm test` 会指出缺少的文字。如果你不懂中文，请在 pull request 中说明。
- 运行时不增加软件包。
