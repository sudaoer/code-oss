# Code - OSS 远程开发版

在 Windows x64 桌面上用 SSH 连接 Linux riscv64 主机。客户端与远端扩展宿主从同一份 [Code - OSS 源码](https://github.com/microsoft/vscode) 构建，按版本配套发布。此为非官方发行版。

**Windows x64** · [用户级安装包](https://github.com/sudaoer/code-oss/releases/latest/download/code-oss-win32-x64-user-setup.exe) · [系统级安装包](https://github.com/sudaoer/code-oss/releases/latest/download/code-oss-win32-x64-system-setup.exe) · [ZIP](https://github.com/sudaoer/code-oss/releases/latest/download/code-oss-win32-x64.zip) · [全部版本和校验值](https://github.com/sudaoer/code-oss/releases) · [构建进度](https://github.com/sudaoer/code-oss/actions)

## 开始使用

1. 在 Windows 上确认 `Get-Command ssh.exe, scp.exe` 能找到 OpenSSH 客户端，并用 `ssh 主机别名` 测试登录。SSH 主机配置可放在 `%USERPROFILE%\.ssh\config`。
2. 仅自己使用时，运行用户级安装包，无需管理员权限。为所有用户安装时，运行系统级安装包，需要管理员权限。安装后从开始菜单启动 Code - OSS。也可将 ZIP 完整解压到新目录，运行 `Code - OSS.exe`。
3. 按 `Ctrl+Shift+P`，执行 `Remote-SSH: Connect to Host...`，选择主机。内置的 [Open Remote - SSH](https://github.com/jeanp413/open-remote-ssh) 会安装匹配的服务端。打开远端文件夹即可编辑、搜索和使用终端。

Windows 客户端默认通过原生 OpenSSH 连接，在本机下载服务端并通过 SCP 传输。远端需要 Bash、tar、gzip 和允许文件传输及 TCP 转发的 SSH 服务。默认安装目录为 `~/.vscode-server-oss`，远端无需访问 GitHub 或预装 Node.js。

扩展面板使用 [Open VSX](https://open-vsx.org/)。要安装本地插件，在扩展面板的更多操作中选择 `Install from VSIX...`。含原生程序的远端扩展需支持 Linux riscv64。

## 更新和回退

关闭客户端，下载与原安装范围相同的新版安装包并覆盖安装。ZIP 用户将新版解压到新目录即可，旧版仍可从原目录启动。设置和已安装的扩展保留在用户目录。首次连接新版会安装对应的远端服务。需要回退时，可从[历史发布](https://github.com/sudaoer/code-oss/releases)下载对应的客户端。

Windows 客户端和安装包未签名。可在下载目录中用 PowerShell 计算所下载文件的 SHA-256，与同一发布页的 `SHA256SUMS` 核对。

```powershell
Get-FileHash -Algorithm SHA256 .\code-oss-win32-x64*.exe, .\code-oss-win32-x64*.zip
```

## 兼容性

- 远端面向 RV64GC 和 glibc，无需 RVV。1.151.1 包使用的最高版本符号为 `GLIBC_2.38` 和 `GLIBCXX_3.4.32`。已验证 Ubuntu 24.04 riscv64 虚拟机和 K3 的 Bianbu 4.0.9。
- 远端 Node.js 使用 [RISC-V 社区构建](https://unofficial-builds.nodejs.org/)。上游指定的 24.22.3 在 RISC-V 上有[已知的运行时故障](https://github.com/nodejs/node/issues/67940)，此版本改用 24.23.0，服务端用标量 HTTP 解析器。
- 从 `v1.151.1-r3` 起，两端不再内置 GitHub Copilot 扩展、SDK、CLI 和专用 API。默认隐藏内置 Copilot 功能，保留 GitHub 和 Microsoft 身份验证扩展。升级不会删除用户自行安装的扩展。

## 源码与许可

本仓库中作者有权许可的原创内容（包括构建脚本、文档和补丁中的原创改动）采用 [MIT 许可](LICENSE)。补丁中的上游代码、第三方组件和资源仍适用各自的许可。按当前脚本构建的客户端和服务端均在 `ThirdPartyNotices.txt` 中附上本仓库的许可正文。

Windows ZIP 根目录的 `LICENSE` 和 `LICENSES.chromium.html` 分别属于 Electron 和 Chromium。Code - OSS 的 MIT 许可和第三方声明位于 `resources/app/LICENSE.txt`、`resources/app/ThirdPartyNotices.txt`。Linux 服务端将这两个文本放在顶层，另附 `LICENSE.node.txt`。扩展目录内的独立许可和声明同样适用。

Windows 客户端使用 Electron 随附的 FFmpeg 动态库（LGPL 2.1 或后续版本），保留 H.264 和 AAC 解码支持。相关专利许可需按分发地区和用途另行核查，参见 [FFmpeg 法律说明](https://ffmpeg.org/legal.html)。

新版发布页的 `code-oss-sources.tar.gz` 提供 FFmpeg 及 Electron 补丁、jschardet、elkjs、Eclipse Layout Kernel（ELK）源码、fish 帮助资料和相关构建说明。解压后查看 `README.md`、`sources.json` 和逐文件校验值。编辑器来源见同版 `build-info.json` 的 `commit`，本仓库的构建代码对应 `downstream`。

`v1.151.1-r4` 原源码包缺少 elkjs 0.9.3 构建所需的 ELK 源码。可将[重建验证使用的 ELK 修订](https://github.com/eclipse-elk/elk/tree/9bc93474e1dc649450e8c97abb45d16b7c88e35b)检出到与 `elkjs/` 同级的 `elk/`，在 `elkjs/` 下用 JDK 17 和 Gradle 7.2 执行 `gradle -I ../elkjs.init.gradle lib`，其中[初始化脚本](scripts/sources/elkjs.init.gradle)放在两个目录的上一级。

## 构建与发布

从 1.151.1 起，GitHub Actions 跟踪[官方稳定版列表](https://update.code.visualstudio.com/api/releases/stable)和同名 Git 标签。每次检查都会补查遗漏的正式版和补丁版。正常目标为两者均可用后 24 小时内发布，包含排队和测试时间。稳定版列表没有逐项时间戳，报告使用上游 GitHub Release 的发布时间，缺失时注明采用观测时间。

| 工作流 | 用途 |
| --- | --- |
| [跟踪上游稳定版](https://github.com/sudaoer/code-oss/actions/workflows/watch.yml) | 每 20 分钟安排一次检查，实际运行可能受 GitHub 排队影响。失败时在摘要查看阶段和日志，填入 `retry_version` 可重试指定版本。 |
| [配套构建](https://github.com/sudaoer/code-oss/actions/workflows/build.yml) | 锁定源码后并行构建 Windows 客户端、远端扩展宿主、RISC-V 原生模块和开源组件源码包。Windows 从同一份客户端生成 ZIP 和两个安装包，分别验证 ZIP 替换和两种范围的安装、同版覆盖与卸载。远端在关闭 RVV 的 QEMU 内测试。手动运行默认仅生成候选包。 |
| [发布配套版本](https://github.com/sudaoer/code-oss/actions/workflows/publish.yml) | 自动跟版在两端通过后触发。手动发布时填入成功构建的 `build_run`。校验两端版本、下载地址和测试摘要，在同一份草稿中核对上传文件后公开。 |

标签形如 `v1.151.1-r1`。同版重新发行时递增 `revision`。补发旧版不会覆盖最新版指向。每版提供 `build-info.json` 和 `SHA256SUMS`。

构建前在临时检出目录中移除 Copilot 工作区及专用依赖，沿 pnpm 锁文件保留其他工作区仍引用的包，再用 `--frozen-lockfile` 安装。构建时从生产依赖、esbuild 实际输入、上游许可补充规则和原生组件收集声明。若遇到无法识别的上游入口、缺少许可正文或产物仍含 Copilot 运行依赖，工作流会停止并报告具体位置。下游脚本测试使用 Node.js 24，依次执行 `npm ci --ignore-scripts` 和 `npm test`。

首版和关键变更另做 K3 实机验收。将配套 ZIP 和服务端 tar.gz 放入 `dist`，在 Windows 项目根目录执行 `node scripts/k3/test.mjs k3`。将旧版配套包放入 `dist/previous` 后加 `--upgrade` 验证升级与回退。发布后加 `--published` 使用实际下载地址。测试使用独立的用户配置和远端临时目录。详细验收范围见[首版需求](REQUIREMENTS.md)。
