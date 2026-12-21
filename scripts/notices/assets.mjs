import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

const separator = '-'.repeat(57);
const body = id => readFileSync(join(import.meta.dirname, `assets-${id}.txt`), 'utf8').trimEnd();

// @vscode/tree-sitter-wasm 的构建脚本固定核心与部分语法，其余语法由该项目的锁文件确定。
// https://github.com/microsoft/vscode-tree-sitter-wasm/tree/85179d5c9277a862b6111b21e5e3e249e260bdc1
const treeSitter = [
  ['tree-sitter', 'v0.25.10', 'Copyright (c) 2018-2024 Max Brunsfeld'],
  ['tree-sitter-bash', 'v0.25.0', 'Copyright (c) 2017 Max Brunsfeld'],
  ['tree-sitter-c-sharp', '485f0bae0274ac9114797fc10db6f7034e4086e3', 'Copyright (c) 2014-2023 Max Brunsfeld, Damien Guard, Amaan Qureshi, and contributors.'],
  ['tree-sitter-cpp', '12bd6f7e96080d2e70ec51d4068f2f66120dde35', 'Copyright (c) 2014 Max Brunsfeld'],
  ['tree-sitter-css', 'v0.25.0', 'Copyright (c) 2018 Max Brunsfeld'],
  ['tree-sitter-go', 'v0.25.0', 'Copyright (c) 2014 Max Brunsfeld'],
  ['tree-sitter-java', 'v0.23.5', 'Copyright (c) 2017 Ayman Nadeem'],
  ['tree-sitter-javascript', 'v0.25.0', 'Copyright (c) 2014 Max Brunsfeld'],
  ['tree-sitter-php', 'v0.24.2', 'Copyright (c) 2017 Josh Vera, GitHub\nCopyright (c) 2019 Max Brunsfeld, Amaan Qureshi, Christian Frøystad, Caleb White'],
  ['tree-sitter-powershell', '9379c77984af1f3d3d7e3cc5e897de3496725280', 'Copyright (c) 2023 Airbus CERT', 'airbus-cert'],
  ['tree-sitter-python', 'v0.25.0', 'Copyright (c) 2016 Max Brunsfeld'],
  ['tree-sitter-regex', 'v0.25.0', 'Copyright (c) 2014 Max Brunsfeld'],
  ['tree-sitter-ruby', 'v0.23.1', 'Copyright (c) 2016 Rob Rix'],
  ['tree-sitter-rust', '261b20226c04ef601adbdf185a800512a5f66291', 'Copyright (c) 2017 Maxim Sokolov'],
  ['tree-sitter-typescript', 'v0.23.2', 'Copyright (c) 2017 Max Brunsfeld']
];

// 从相关归档中核对原始署名，共用相同的 MIT 许可正文。
const credits = [
  ['Guesslang（语言识别模型的上游项目）', 'https://github.com/yoeo/guesslang/blob/1aad0f1ef150c7f8aa61c853a3e699f21815c06b/LICENSE', 'Copyright (c) 2021 Y. SOMDA'],
  ['Emojibase（Git 表情短码）', 'https://github.com/milesj/emojibase/blob/22f9c5721b28659a68c4cb103e669915064242fe/LICENSE', 'Copyright (c) 2017-2019 Miles Johnson'],
  ['gitmoji（Git 表情短码）', 'https://github.com/carloscuesta/gitmoji/blob/168b2a02c8bf7570e85606c404d0609a513877c4/LICENSE', 'Copyright (c) 2016-2022 Carlos Cuesta'],
  ['QuickJS（Dev Containers）', 'https://github.com/bellard/quickjs/blob/37bd4ae62db064984a5956ab534920dfa21e3c5d/LICENSE', 'Copyright (c) 2017-2021 Fabrice Bellard\nCopyright (c) 2017-2021 Charlie Gordon'],
  ['quickjs-emscripten（Dev Containers）', 'https://unpkg.com/@tootallnate/quickjs-emscripten@0.23.0/LICENSE', 'quickjs-emscripten copyright (c) 2019 Jake Teton-Landis'],
  ['llhttp（Undici）', 'https://github.com/nodejs/llhttp/blob/23a8c585f3b7376c588181645e5742ad4ded892c/LICENSE', 'Copyright © 2018 Fedor Indutny'],
  ['sixel（终端图片）', 'https://unpkg.com/sixel@0.16.0/LICENSE', 'Copyright (c) 2019, Joerg Breitbart'],
  ['inwasm-runtime（终端图片）', 'https://unpkg.com/inwasm-runtime@0.1.2/LICENSE', 'Copyright (c) 2022, 2026 Joerg Breitbart'],
  ['xterm-wasm-parts（终端图片）', 'https://unpkg.com/xterm-wasm-parts@0.4.1/LICENSE', 'Copyright (c) 2023-2026, The xterm.js authors (https://github.com/xtermjs/xterm.js)']
];

const crates = [
  ['console_error_panic_hook', '0.1.7', 'Copyright (c) 2018 Nick Fitzgerald'],
  ['dlmalloc', '0.2.6', 'Copyright (c) 2014 Alex Crichton'],
  ['dlmalloc', '0.2.14', 'Copyright (c) 2014 Alex Crichton'],
  ['hashbrown', '0.17.1', "Copyright (c) 2016 Amanieu d'Antras"],
  ['js-sys', '0.3.107', 'Copyright (c) 2014 Alex Crichton'],
  ['petgraph', '0.6.4', 'Copyright (c) 2015'],
  ['serde_json', '1.0.108', ''],
  ['typed-arena', '2.0.2', 'Copyright (c) 2018 The typed-arena developers']
];

function installed(root, name, directory = '') {
  const manifest = join(root, directory, 'node_modules', name, 'package.json');
  return existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')).version : '';
}

function modelCredits(root) {
  const dir = join(root, 'node_modules/@vscode/vscode-languagedetection/dist/lib');
  const lines = new Set();
  if (existsSync(dir)) {
    for (const file of readdirSync(dir).filter(f => f.endsWith('.LICENSE.txt'))) {
      const notice = readFileSync(join(dir, file), 'utf8');
      for (const line of notice.match(/Copyright [^\r\n]*Google[^\r\n]*/g) ?? []) lines.add(line.trim());
    }
  }
  return [...lines].sort().join('\n');
}

export function assetNotices({ platform, repository, tag, root }) {
  const windows = platform === 'windows';
  const sources = `https://github.com/${repository}/releases/download/${tag}/code-oss-sources.tar.gz`;
  const version = (name, directory) => installed(root, name, directory) || installed(root, name, 'node_modules/.pnpm');
  const title = (name, directory) => [name, version(name, directory)].filter(Boolean).join(' ');
  const sections = [];
  const add = (...lines) => sections.push(lines.filter(Boolean).join('\n'));

  const fish = JSON.parse(readFileSync(join(root, 'extensions/terminal-suggest/cgmanifest.json'), 'utf8'))
    .registrations.find(r => r.component.git?.repositoryUrl === 'https://github.com/fish-shell/fish-shell');
  if (fish) {
    add('fish-shell（终端补全帮助文字） - GPL-2.0-only',
      `https://github.com/fish-shell/fish-shell/tree/${fish.component.git.commitHash}`,
      'Copyright (C) 2005-2009 Axel Liljencrantz\nCopyright (C) 2009- fish-shell contributors',
      `终端补全扩展整理了 fish 命令帮助资料。上游登记的版本为 ${fish.version}，登记提交和版本标签在源码包中分别提供。`,
      '源码包中的 code-oss-sources/fish/ 包含 registered/、version/ 和终端补全生成材料 terminal-suggest/。', sources, '\n' + body('gpl-2.0'));
  }

  add(`${title('jschardet')} - LGPL-2.1-or-later`, 'https://github.com/aadsm/jschardet',
    '本软件使用独立的 jschardet 库。可按该库许可修改及调试。源码、许可及构建材料见 code-oss-sources/jschardet/，替换方法见源码包 README.md。', sources);
  const mermaid = 'extensions/mermaid-markdown-features';
  add(`${title('elkjs')} - EPL-2.0`, 'https://github.com/kieler/elkjs',
    'Copyright (c) 2017 Kiel University and others.\nCopyright (c) 2021 Kiel University and others.',
    `${title('mermaid', mermaid)} 图表使用 elkjs 布局库。许可正文见 ${mermaid}/ThirdPartyNotices.txt，源码和构建材料见 code-oss-sources/ 下的 elkjs/ 和 elk/（Eclipse Layout Kernel）。`, sources);
  add(`${title('@iconify-json/logos', mermaid)} - CC0-1.0`, 'https://github.com/gilbarbara/logos/blob/master/LICENSE.txt',
    'Gil Barbara 提供的图标集用于 Mermaid 图表。品牌及商标权归各自权利人。');

  if (windows) {
    add('FFmpeg - LGPL-2.1-or-later', 'https://ffmpeg.org/',
      '客户端使用与主程序同目录的 ffmpeg.dll 动态库。许可正文见同目录的 LICENSES.chromium.html。',
      '源码见 code-oss-sources/ffmpeg/，补丁和构建配置见 code-oss-sources/electron/。可依许可修改该库并调试修改。请关闭客户端，在副本中以接口兼容的修改版替换 ffmpeg.dll 后重启。构建和替换步骤见源码包 README.md。', sources);
    add(`${title('@novnc/novnc')} - MPL-2.0（核心）`, 'https://www.mozilla.org/MPL/2.0/',
      'noVNC 核心源码随附于 resources/app/node_modules.asar 中的 @novnc/novnc/core/。独立第三方文件适用各自声明。',
      version('@novnc/novnc') ? `https://github.com/novnc/noVNC/tree/v${version('@novnc/novnc')}` : 'https://github.com/novnc/noVNC');
  }
  const editor = join(root, 'extensions/markdown-language-features/node_modules/@vscode/markdown-editor');
  const icons = [
    windows && installed(root, '@vscode/codicons'),
    installed(root, '@vscode/codicons', mermaid),
    existsSync(editor) && installed(join(realpathSync(editor), '../../..'), '@vscode/codicons')
  ].filter(Boolean);
  add(`@vscode/codicons ${[...new Set(icons)].join('、')}`.trim() + ' - CC-BY-4.0（图形和字体）',
    'https://github.com/microsoft/vscode-codicons', 'Microsoft Corporation 和 Codicons 贡献者。',
    '本发行版在界面和预览中使用图标及字体，部分内容经压缩或嵌入。代码另按 MIT 许可。', 'https://creativecommons.org/licenses/by/4.0/');
  add(`${title('katex')}（下列 KaTeX 字体、Space.ttx 和 xbbold.mf） - OFL-1.1`,
    'https://openfontlicense.org/open-font-license-official-text/', '\n' + body('ofl-1.1'));
  add(body('bsd'));

  const rules = readFileSync(join(root, 'build/.moduleignore'), 'utf8').split(/\r?\n/);
  const grammar = name => !windows || name === 'tree-sitter' ||
    !rules.includes('@vscode/tree-sitter-wasm/wasm/tree-sitter-*.wasm') ||
    rules.includes(`!@vscode/tree-sitter-wasm/wasm/${name}.wasm`);
  const modules = treeSitter.filter(([name]) => grammar(name)).map(([name, ref, copyright, org = 'tree-sitter']) =>
    [name === 'tree-sitter-typescript' && grammar('tree-sitter-tsx') ? name + ' / tree-sitter-tsx' : name,
      `https://github.com/${org}/${name}/blob/${ref}/LICENSE`, copyright]);
  const wasm = crates.map(([name, ver, copyright]) => [name, `https://crates.io/crates/${name}/${ver}`, copyright]);
  const resources = [...credits];
  const profile = JSON.parse(readFileSync(join(root, 'product.json'), 'utf8')).builtInExtensions
    .find(item => item.name === 'ms-vscode.vscode-js-profile-table');
  if (profile) {
    const ref = profile.version === '1.0.11' ? 'a7b89ee1edc21c9e7de92d153a813c235efe7bde' : 'v' + profile.version;
    resources.push([profile.name + ' ' + profile.version, profile.repo + '/blob/' + ref + '/LICENSE', 'Copyright (c) Microsoft Corporation.']);
  }
  if (windows) {
    resources.push(['Colorsublime Themes', 'https://github.com/Colorsublime/Colorsublime-Themes/blob/35bb2455a2167d5c55afdd537caf71f39ae15723/LICENSE',
      'Copyright (c) 2015 Colorsublime.com']);
  }
  const creditsText = list => list.map(row => row.filter(Boolean).join('\n')).join('\n\n');
  add('资源与嵌入代码 - MIT', '以下各项目的代码适用本节末尾的 MIT 许可。', '\n' + creditsText(resources),
    `\n${title('@vscode/tree-sitter-wasm')} 的解析器与语法模块\n` + creditsText(modules),
    '\nDiff、Chromehash 和堆分析 WebAssembly 中的 Rust 组件\n' + creditsText(wasm), '\n' + body('mit'));

  const apache = [`${title('@iconify-json/mdi', mermaid)}（Mermaid 图标，Pictogrammers）\nhttps://github.com/Templarian/MaterialDesign/blob/master/LICENSE`,
    'elkjs/lib/elk.bundled.js 中的 Google 代码\nCopyright 2020 Google LLC'];
  const google = modelCredits(root);
  if (google) apache.push(`${title('@vscode/vscode-languagedetection')} 的 Google 代码\n${google}`);
  if (grammar('tree-sitter-ini')) {
    apache.push('tree-sitter-ini（Justin M. Keyes）\nhttps://github.com/justinmk/tree-sitter-ini/blob/f0285fe577ad298ad79f8633e643ad60646e3027/LICENSE');
  }
  if (windows) apache.push(`${title('pdfjs-dist', 'extensions/pdf-preview')}（PDF.js 预览资源）\nhttps://github.com/mozilla/pdf.js`);
  add('语法、预览资源和嵌入代码 - Apache-2.0', ...apache, '\n' + body('apache-2.0'));
  return sections.join('\n\n' + separator + '\n\n');
}
