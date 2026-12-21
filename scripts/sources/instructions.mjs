export function instructions({ tag, build, commit, ffmpeg, fish, jschardet, elkjs }) {
  return `# Code - OSS ${tag} 的开源组件源码

对应[上游源码](https://github.com/microsoft/vscode/tree/${commit})的配套构建标识为 \`${build}\`。根目录的 MIT 许可（\`LICENSE\`）适用于本发行版原创的说明和构建脚本。各组件按各自的许可提供，保留原作者的版权和修改记录。可在本目录运行 \`sha256sum -c SHA256SUMS\` 核对文件。\`sources.json\` 记录仓库、修订和依赖校验值。

## Windows 的 FFmpeg

[Electron ${ffmpeg.electron}](${ffmpeg.electronUrl}) 的 \`DEPS\` 选用 [Chromium ${ffmpeg.chromium}](${ffmpeg.chromiumUrl})，再由 \`chromium-DEPS\` 锁定 [FFmpeg 基线](${ffmpeg.url})。\`ffmpeg/\` 已按 \`electron/patches/ffmpeg/.patches\` 的顺序应用 ${ffmpeg.patches.length} 个 Electron 补丁。补丁保留原作者、日期和改动。许可见 \`ffmpeg/COPYING.LGPLv2.1\` 及 \`ffmpeg/LICENSE.md\`。

Windows x64 的 \`config.h\` 同目录下，\`config_components.h\` 启用了 H.264 和 AAC 解码器。相关专利许可需按分发地区和用途另行核查，参见 [FFmpeg 法律说明](https://ffmpeg.org/legal.html)。

使用 \`electron/docs/development/build-instructions-windows.md\` 和 \`build-instructions-gn.md\` 所述工具链，在独立构建目录中检出上述 Electron 修订，使用 gclient 同步其固定依赖。检查 \`src/third_party/ffmpeg\` 与这里已应用补丁的源码一致。修改库时使用本包的源码覆盖相应文件，不要重复应用补丁。

在 Chromium 的 \`src\` 目录下，创建 \`out/Release/args.gn\` 并写入

\`\`\`gn
import("//electron/build/args/release.gn")
target_cpu = "x64"
\`\`\`

执行 \`gn gen out/Release\` 和 \`ninja -C out/Release third_party/ffmpeg:ffmpeg\`。共享库选项及编解码配置来自 \`electron/build/args/\`、\`ffmpeg/BUILD.gn\` 和 \`ffmpeg/${ffmpeg.config}\`。本发行版直接使用 Electron Windows x64 发行包内的库。此处提供其公开源码与配置，未声明能复现相同字节。可在已关闭客户端的副本中用接口兼容的修改版替换与主程序同目录的 \`ffmpeg.dll\`，重启后测试。

## 两端的 jschardet

\`jschardet/\` 包含 [jschardet ${jschardet.version}](${jschardet.url}) 的源文件、依赖锁和构建脚本。许可为 LGPL 2.1 或后续版本，见 \`LICENSE\`、\`CONTRIBUTORS\` 及源文件头。安装 Node.js、npm 和 Java 后，在该目录依次执行 \`npm ci\`、\`npm run dist\`，构建步骤见 \`package.json\`。源码归档没有 Git 历史，可略过用于比较历史包大小的 \`show-size-changes.sh\` 步骤。

服务端在 \`node_modules/jschardet/dist/jschardet.min.js\` 加载该库。Windows 在 \`resources/app/node_modules.asar\` 内的 \`jschardet/dist/jschardet.min.js\` 加载。测试修改版时请保留备份，停止程序，在副本中替换接口兼容的 JS 文件。Windows 需使用 Electron ASAR 工具解包和重建归档，同时保留原有未打包文件及其布局。

## Mermaid 图表中的 elkjs

\`elkjs/\` 提供 [elkjs ${elkjs.version}](${elkjs.url}) 的源码、构建配置、测试和上游 JS 产物。相邻的 \`elk/\` 提供 [Eclipse Layout Kernel 源码](${elkjs.elkUrl})，包含 \`build.gradle\` 引用的全部 11 个源码目录。两者采用 EPL 2.0，见各自的 \`LICENSE.md\` 和 \`elk/NOTICE.md\`。

[上游发布说明](https://github.com/kieler/elkjs/releases/tag/${elkjs.version})列出 ELK 0.9.1 和额外修复 [#955](https://github.com/eclipse-elk/elk/pull/955)。所选修订在这 11 个目录内与 0.9.1 仅相差该修复涉及的两个文件。上游未公布当时检出的 ELK 提交，\`sources.json\` 的 \`elkjs.elkUrl\` 记录本包重建使用的修订。

在源码包副本中使用 JDK 17、Gradle 7.2、Node.js 24、npm 和 POSIX shell。原构建引用的元编译器 \`0.10.0-SNAPSHOT\` 已无法从原仓库下载，随附的初始化脚本在重建时使用 Maven Central 的 \`0.10.0\`。上游未提供 npm 依赖锁，以下命令按发布提交时间筛选依赖。

\`\`\`sh
cd elkjs
npm install --ignore-scripts --before=2024-04-16T08:20:41Z
gradle -I ../elkjs.init.gradle lib
diff -u lib/elk-worker.js build/js/elk-worker.js || test $? -eq 1
npm run js
npm test
\`\`\`

\`npm run js\` 会覆盖 \`lib/\` 中的上游产物。重建时 GWT 生成的匿名函数编号和声明顺序可能不同，\`diff\` 发现差异时返回 1。发行版使用锁定的 npm 包，采集源码时已逐字节核对其中的 \`lib/elk.bundled.js\` 与 elkjs 提交中的同名文件。

## 终端补全中的 fish 帮助

\`fish/terminal-suggest/\` 提供上游使用的帮助缓存、提取脚本及相关代码。\`fish/registered/\` 来自[组件登记提交](${fish.registered})，\`fish/version/\` 来自[登记版本 ${fish.version} 的标签](${fish.tagged})。${fish.registered === fish.tagged ? '两项指向相同提交。' : '两条记录指向不同提交，均保留供比对，无法仅凭登记确定每条帮助的生成环境。'}各自的 \`COPYING\`、\`doc_src/license.rst\` 和 \`debian/copyright\` 说明 GPL 第 2 版及另有许可的文件。可在相应版本的 fish 环境中按 [terminal-suggest 的上游脚本](https://github.com/microsoft/vscode/tree/${commit}/extensions/terminal-suggest/scripts)重新提取帮助并对照缓存。
`;
}
