# Code - OSS 远程开发版

在 Windows x64 桌面上用 SSH 连接 Linux riscv64 主机。客户端与远端扩展宿主从同一份 [Code - OSS 源码](https://github.com/microsoft/vscode) 构建，按版本配套发布。此为非官方发行版。

**[下载 Windows x64 ZIP](https://github.com/sudaoer/code-oss/releases/latest/download/code-oss-win32-x64.zip)** · [全部版本和校验值](https://github.com/sudaoer/code-oss/releases) · [构建进度](https://github.com/sudaoer/code-oss/actions)

## 开始使用

1. 在 Windows 上确认 `Get-Command ssh.exe, scp.exe` 能找到 OpenSSH 客户端，并用 `ssh 主机别名` 测试登录。SSH 主机配置可放在 `%USERPROFILE%\.ssh\config`。
2. 将 ZIP 完整解压到新目录，运行 `Code - OSS.exe`。
3. 按 `Ctrl+Shift+P`，执行 `Remote-SSH: Connect to Host...`，选择主机。内置的 [Open Remote - SSH](https://github.com/jeanp413/open-remote-ssh) 会安装匹配的服务端。打开远端文件夹即可编辑、搜索和使用终端。

Windows 客户端默认通过原生 OpenSSH 连接，在本机下载服务端并通过 SCP 传输。远端需要 Bash、tar、gzip 和允许文件传输及 TCP 转发的 SSH 服务。默认安装目录为 `~/.vscode-server-oss`，远端无需访问 GitHub 或预装 Node.js。

扩展面板使用 [Open VSX](https://open-vsx.org/)。要安装本地插件，在扩展面板的更多操作中选择 `Install from VSIX...`。含原生程序的远端扩展需支持 Linux riscv64。

## 更新和回退

关闭客户端，将新版 ZIP 解压到新目录再启动。设置和已安装的扩展保留在用户目录。首次连接新版会安装对应的远端服务，旧版仍可从原目录启动。若仅需恢复旧版，可从[历史发布](https://github.com/sudaoer/code-oss/releases)下载对应的客户端。

Windows 可执行文件未签名。可在下载目录中用 PowerShell 计算 ZIP 的 SHA-256，与同一发布页的 `SHA256SUMS` 核对。

```powershell
Get-FileHash -Algorithm SHA256 .\code-oss-win32-x64.zip
```

## 兼容性

- 远端面向 RV64GC 和 glibc，无需 RVV。1.151.1 包使用的最高版本符号为 `GLIBC_2.38` 和 `GLIBCXX_3.4.32`。已验证 Ubuntu 24.04 riscv64 虚拟机和 K3 的 Bianbu 4.0.9。
- 远端 Node.js 使用 [RISC-V 社区构建](https://unofficial-builds.nodejs.org/)。上游指定的 24.22.3 在 RISC-V 上有[已知的运行时故障](https://github.com/nodejs/node/issues/67940)，此版本改用 24.23.0，服务端用标量 HTTP 解析器。
- 当前上游 Copilot SDK 没有适用的 Linux riscv64 原生运行时。依赖它的远端功能不可用。

## 构建与发布

从 1.151.1 起，GitHub Actions 跟踪[官方稳定版列表](https://update.code.visualstudio.com/api/releases/stable)和同名 Git 标签。每次检查都会补查遗漏的正式版和补丁版。正常目标为两者均可用后 24 小时内发布，包含排队和测试时间。稳定版列表没有逐项时间戳，报告使用上游 GitHub Release 的发布时间，缺失时注明采用观测时间。

| 工作流 | 用途 |
| --- | --- |
| [跟踪上游稳定版](https://github.com/sudaoer/code-oss/actions/workflows/watch.yml) | 每 20 分钟安排一次检查，实际运行可能受 GitHub 排队影响。失败时在摘要查看阶段和日志，填入 `retry_version` 可重试指定版本。 |
| [配套构建](https://github.com/sudaoer/code-oss/actions/workflows/build.yml) | 锁定源码后并行编译 Windows 客户端、远端扩展宿主和 RISC-V 原生模块。两端分别在 Windows 和关闭 RVV 的 QEMU 内测试。手动运行默认仅生成候选包。 |
| [发布配套版本](https://github.com/sudaoer/code-oss/actions/workflows/publish.yml) | 自动跟版在两端通过后触发。手动发布时填入成功构建的 `build_run`。校验两端版本、下载地址和测试摘要，在同一份草稿中核对上传文件后公开。 |

标签形如 `v1.151.1-r1`。同版重新发行时递增 `revision`。补发旧版不会覆盖最新版指向。每版提供 `build-info.json` 和 `SHA256SUMS`。

首版和关键变更另做 K3 实机验收。将配套 ZIP 和服务端 tar.gz 放入 `dist`，在 Windows 项目根目录执行 `node scripts/k3/test.mjs k3`。将旧版配套包放入 `dist/previous` 后加 `--upgrade` 验证升级与回退。发布后加 `--published` 使用实际下载地址。测试使用独立的用户配置和远端临时目录。详细验收范围见[首版需求](REQUIREMENTS.md)。
