# Code - OSS 首版需求

在 Windows x64 上解压 Code - OSS，选择 SSH 主机，就能在 Linux riscv64 上开发。客户端和服务端由同一仓库配套发布，直接跟随 [microsoft/vscode](https://github.com/microsoft/vscode) 的稳定版。

## 交付与使用

| 交付物 | 要求 |
| --- | --- |
| Windows x64 客户端 | 提供 ZIP，解压即用。用户下载新版替换程序目录，原有设置和已安装扩展保留。 |
| Linux riscv64 远端服务 | 由 SSH 扩展自动安装远端扩展宿主包（REH）。面向通用 RV64GC 和 glibc，随包提供匹配的 Node.js 和原生依赖，不要求向量指令（RVV）。 |

- 客户端内置 [Open Remote - SSH](https://github.com/jeanp413/open-remote-ssh)，预设本仓库的服务端下载地址。默认使用 Windows 的原生 OpenSSH，由客户端下载安装包并通过 SCP 传送到远端。首次连接无需手动安装服务端，远端无需访问 GitHub。
- 两端从同一上游提交构建，按构建标识严格匹配。首次连接自动安装对应版本，重连复用已安装版本。更换客户端版本后自动选择匹配的服务端，旧客户端仍能连接对应的旧版。
- 默认使用 [Open VSX](https://open-vsx.org/)，支持从本地 VSIX 安装扩展。需要在远端运行的扩展由远端扩展宿主执行。

## 跟版与发布

1. 以[官方稳定版列表](https://update.code.visualstudio.com/api/releases/stable)和 [microsoft/vscode 同名标签](https://github.com/microsoft/vscode/tags)确认版本，锁定标签对应的源码提交。每个正式版和补丁版都要自动构建、验证和发布。
2. 正常情况下，从官方稳定版和同名标签均可用起，到 Windows ZIP 和 Linux 服务端包在同一 GitHub Release 中均可下载，目标为 **24 小时以内**。监测和排队耗时计入总时长。
3. 每次检查补齐遗漏版本。连续发布多个版本时逐个处理，旧版补发不改变最新版指向。任一端验证失败时保留上一套可用版本。
4. 超时或失败时，按版本显示当前阶段、阻塞原因和日志入口，支持指定版本重试并补发。记录上游版本、源码提交、上游可用时间、两端产物校验值、验证结果和配套发布时间，便于核对。

## 验收

| 时机 | 验收场景 |
| --- | --- |
| 每版自动测试 Windows x64 | 从 ZIP 解压启动，验证内置 SSH 扩展可用、下载地址指向配套包，替换客户端后设置和扩展保留。 |
| 每版自动测试 RISC-V 虚拟机 | 在关闭 RVV 的 QEMU 中安装并运行发布候选包，验证文件读写与变更监听、全局搜索、交互终端和远端扩展激活。 |
| 首版及关键变更另做 K3 / Bianbu 实测 | 从 Windows 通过 SSH 首次连接，打开远端目录，编辑保存、搜索、运行终端命令，验证 Open VSX 和本地 VSIX 安装、远端扩展运行、断线重连。 |

版本匹配需覆盖两种情况。当客户端升级再切回旧版时，两次连接都应选中各自的服务端。若下载到的服务端构建标识不匹配，应明确报错并拒绝连接。

## 实测边界

首版记录通过验证的内核和 glibc 版本。含原生二进制的第三方扩展需按扩展及版本确认 riscv64 支持情况。

## 设计依据

- 参考 [sudaoer/codex-riscv64](https://github.com/sudaoer/codex-riscv64) 的上游监测、候选包验证和自动发布流程。本项目按每个稳定版分别记录进度。
- [Open Remote - SSH 的架构识别](https://github.com/jeanp413/open-remote-ssh/blob/v0.6.2/src/serverSetup.ts#L150-L170)和[服务端安装脚本](https://github.com/jeanp413/open-remote-ssh/blob/v0.6.2/src/scripts/server-setup.sh#L158-L179)支持按架构和构建标识选择安装包。[上游握手逻辑](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/server/node/remoteExtensionHostAgentServer.ts#L351-L358)会核对两端提交标识。
