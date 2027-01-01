# Security policy

[中文](SECURITY.zh-CN.md)

## Which versions get fixes

Only the newest version of NIM Model Finder gets fixes. Run `git pull` in its folder to update.

## Report a security problem

Please do not open a public issue. [Report it privately on GitHub](https://github.com/sherman-yang/nvidia-nim-model-finder/security/advisories/new), in any language. Say:

- what goes wrong, for example a website that can start tests, or a key that is sent to the wrong place,
- the steps that show it,
- your versions of NIM Model Finder and Node.js, and your operating system.

Leave out your API key and account ID. If a key may have leaked, revoke it first at [build.nvidia.com](https://build.nvidia.com/settings/api-keys).

How keys are kept and who may call the local server is described in [DESIGN.md](DESIGN.md).
