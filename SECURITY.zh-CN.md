# 安全政策

[English](SECURITY.md)

## 哪些版本会得到修复

只有最新版本的 NIM Model Finder 会得到修复。在它的文件夹里运行 `git pull` 即可更新。

## 报告安全问题

请不要公开提交 issue。请[在 GitHub 上私下报告](https://github.com/sherman-yang/nvidia-nim-model-finder/security/advisories/new)，任何语言都可以。请说明：

- 出了什么问题，例如某个网站能启动测试，或 key 被发送到错误的地方；
- 能重现问题的步骤；
- NIM Model Finder 和 Node.js 的版本，以及你的操作系统。

请不要写出你的 API key 和账号 ID。如果 key 可能已经泄露，请先在 [build.nvidia.com](https://build.nvidia.com/settings/api-keys) 吊销它。

key 如何保存、谁可以访问本地服务器，见 [DESIGN.zh-CN.md](DESIGN.zh-CN.md)。
