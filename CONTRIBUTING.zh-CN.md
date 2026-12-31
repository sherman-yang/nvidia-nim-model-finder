# 参与贡献

[English](CONTRIBUTING.md)

## 不写代码也可以

- 告诉我们哪个模型让你意外，以及你用它做什么。
- 报告应用不认识的托管 API 报错文字。模型页的“Latest problems”里可以看到它。
- 发布任何内容之前，请先删除 key 和私人数据。

## 五步完成第一个修改

1. 安装 Node.js 22.18 或更新版本。
2. 运行 `npm install`。只有类型检查需要它。
3. 完成修改并加上测试。测试不需要 key。
4. 运行 `npm run check` 和 `npm test`。
5. 提交 pull request，说明对用户有什么改变。

## 怎样的修改容易被接受

- 宣称值和实测值保持分开，任何数值都不估算。
- 新的测试要在 [METHODOLOGY.zh-CN.md](METHODOLOGY.zh-CN.md) 中说明计数方法和所需请求数。
- 中英文文档一起修改。`npm test` 会检查两者结构是否相同。
- 运行时不增加软件包。
