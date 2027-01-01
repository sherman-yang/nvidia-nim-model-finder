# 快速上手

[English](QUICKSTART.md)

五步，从零开始为你的 Agent 找到一个实测可用的 NVIDIA NIM 模型。

## 1. 启动应用

需要 [Node.js](https://nodejs.org) 22.18 或更新版本。

```bash
git clone https://github.com/sherman-yang/nvidia-nim-model-finder.git
cd nvidia-nim-model-finder
npm start
```

打开 `http://localhost:4920`。

## 2. 添加 NVIDIA key

1. 在 [build.nvidia.com/settings/api-keys](https://build.nvidia.com/settings/api-keys) 登录，没有账号可以在那里注册。key 用于开发是免费的。
2. 创建一个 key 并复制，它以 `nvapi-` 开头。
3. 点击应用右上角的**密钥**，粘贴 key，点击**保存**。应用会先验证，然后立即使用。

## 3. 测试模型

选择你的用途，例如**编程 Agent**，然后点击**测试这 N 个**。“当前状态”一列会显示哪些模型有回答、有多快。

如果还想检查工具调用，先在**测试项目**菜单里勾选。菜单会显示需要多少请求。

## 4. 找出持续可靠的模型

回答一次说明不了什么。点击**选择测试成功的 N 个**，再点击**开始**。让应用保持运行：得出结论需要 20 次检查，每 30 分钟检查一次时大约需要 10 小时。

## 5. 使用模型

点击模型的名称。它的页面上有**复制模型 ID** 按钮、全部测试结果，“使用示例”里还有可以直接复制的代码。

它帮你找到模型了吗？[给这个仓库点个 star](https://github.com/sherman-yang/nvidia-nim-model-finder)。GitHub 上的很多排名取决于 star，你的 star 能帮助有同样问题的人找到它。

## 可选：第二个智能分数

“AA 分数”一列需要 Artificial Analysis 的 key。它的免费方案仅限内部使用，适用于员工少于 150 人的组织，条款不允许再次公开这些分数。

1. 打开 [artificialanalysis.ai/data-api](https://artificialanalysis.ai/data-api)，选择免费的 API key。
2. 登录或注册，创建一个 key 并复制。
3. 和第一个 key 一样，在**密钥**中保存。

## 改在终端里设置 key

在 `npm start` 之前运行下面两行。页面上保存的 key 优先于终端里的。

```bash
export NVIDIA_API_KEY="nvapi-..."
export ARTIFICIAL_ANALYSIS_API_KEY="..."
```

## 遇到问题时

- **什么都不能测试：** 没有设置 key，请查看**密钥**。
- **模型超时：** 稍后再试，或换一个模型。在 NVIDIA 的列表里不代表它会回答。
- **自动测试已关闭：** 应用停止时，自动测试也会停止。请再次点击**开始**。

更多内容：[全部功能和设置](README.zh-CN.md)、[测试方法](METHODOLOGY.zh-CN.md)。
