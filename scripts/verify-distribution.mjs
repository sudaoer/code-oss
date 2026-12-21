import assert from 'node:assert/strict';
import { accessSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const [stage, root] = process.argv.slice(2);
assert(root && ['windows', 'server', 'native', 'reh'].includes(stage),
  '用法 node scripts/verify-distribution.mjs <windows|server|native|reh> <产物目录>');
const windows = stage === 'windows';
const app = windows ? 'resources/app/' : '';
const directories = windows ? ['resources', 'bin'] : ['node_modules', 'bin', 'extensions', 'out'];
const issues = new Map();
const dependency = /^@(?:microsoft|github|vscode)\/copilot(?:-|$)/i;

function report(file, reason) {
  if (!issues.has(reason)) issues.set(reason, file);
}

function checkPath(file) {
  if (/(?:^|\/)extensions\/(?:github\.)?copilot(?:-chat)?(?:-\d[^/]*)?(?:\/|$)/i.test(file)) {
    report(file, '内置 Copilot 扩展');
  }
  if (/(?:^|\/)@(?:vscode|github|microsoft)\/copilot(?:[-/]|$)/i.test(file)) {
    report(file, 'Copilot 运行依赖');
  }
  if (/(?:^|\/)agentHost\/node\/copilot\/extensionHost(?:\/|$)/i.test(file)) {
    report(file, 'Copilot 宿主入口');
  }
  if (/(?:^|\/)(?:copilot-shim|copilot-(?:launcher|runtime)(?:\.exe)?|copilot\.(?:exe|cmd|ps1|sh|bat))$/i.test(file) ||
      /(?:^|\/)bin\/(?:remote-cli\/)?copilot$/i.test(file)) {
    report(file, 'Copilot 启动命令或运行时');
  }
  if (/(?:^|\/)(?:OneAuth(?:Interop)?|MicrosoftAuthClientCore)\.dll$/i.test(file)) {
    report(file, 'OneAuth 原生模块');
  }
  if (windows && /\/@vscode\/sandbox-runtime\/vendor\/seccomp\/[^/]+\/apply-seccomp$/.test(file)) {
    report(file, 'Windows 包内的 Linux seccomp 程序');
  }
}

function checkFile(file, bytes) {
  const archive = file.endsWith('.asar');
  const binary = /\.(?:dll|node|exe|so)$|(?:^|\/)node$/i.test(file);
  const cache = file.includes('/node-compile-cache/');
  const manifest = /(?:^|\/)package\.json$/.test(file);
  const productFile = file === app + 'product.json';
  if (!archive && !binary && !cache && !manifest && !productFile &&
      !/(?:\.[cm]?js|\.map|\/nls\.[^.]+\.json)$/.test(file)) return;
  const data = bytes();
  if (archive) return checkAsar(file, data);

  if (productFile) {
    const product = JSON.parse(data);
    const defaults = [product.defaultChatAgent, product.builtInExtensions,
      product.builtInExtensionsEnabledWithAutoUpdates, product.trustedExtensionAuthAccess];
    if (product.defaultChatAgent?.extensionId || product.defaultChatAgent?.chatExtensionId || product.copilotVersions ||
        /copilot/i.test(JSON.stringify(defaults))) {
      report(file, 'Copilot 默认产品配置');
    }
  }
  if (manifest) {
    const pkg = JSON.parse(data);
    if (/^github\.copilot(?:-chat)?$/i.test(`${pkg.publisher}.${pkg.name}`)) {
      report(file, '内置 Copilot 扩展清单');
    }
    const dependencies = { ...pkg.dependencies, ...pkg.optionalDependencies };
    if (dependency.test(pkg.name) || Object.keys(dependencies).some(name => dependency.test(name))) {
      report(file, 'Copilot 运行依赖清单');
    }
    if (pkg.copilotRuntimeVersion || pkg.copilotCliVersion) report(file, 'Copilot 运行时版本');
  }
  // 扩展打包时可能内联 CAPI，检查独有声明和实现标识。
  if (data.includes('The use with Code-OSS is allowed for development purposes only') ||
      (data.includes('_buildAgentTaskURL') && data.includes('_prepareContentExclusionUrl'))) {
    report(file, '内联 Copilot API');
  }
  for (const marker of ['@vscode/copilot-api', '@microsoft/copilot-sdk', '@github/copilot-sdk']) {
    if (data.includes(marker)) report(file, marker);
  }
  if (data.includes('@github/copilot') && /["']@github\/copilot(?:-(?:win32|linux|darwin)-[\w-]+)?["'/]/.test(data.toString('latin1'))) {
    report(file, 'Copilot CLI 依赖');
  }
  if (binary) {
    for (const marker of ['OneAuthInterop.dll', 'MicrosoftAuthClientCore.dll', 'copilot-launcher.exe', 'copilot-runtime.exe']) {
      if (data.includes(marker) || data.includes(Buffer.from(marker, 'utf16le'))) report(file, marker);
    }
  }
}

// Electron 的两个 Pickle 依次保存头部长度、JSON 目录。文件偏移从数据区起算。
function checkAsar(file, data) {
  const invalid = `无法解析 ASAR 目录 ${file}`;
  assert(data.length >= 16 && data.readUInt32LE(0) === 4, invalid);
  const size = data.readUInt32LE(4);
  const length = data.readUInt32LE(12);
  const start = 8 + size;
  assert(start <= data.length && data.readUInt32LE(8) + 4 === size &&
    8 + Math.ceil(length / 4) * 4 === size, invalid);
  const header = JSON.parse(data.toString('utf8', 16, 16 + length));
  function visit(entries, parent) {
    assert(entries && typeof entries === 'object' && !Array.isArray(entries), invalid);
    for (const [name, entry] of Object.entries(entries)) {
      const key = parent + '/' + name;
      checkPath(key);
      if (entry.files) {
        visit(entry.files, key);
      } else if (entry.unpacked !== true && typeof entry.link !== 'string') {
        const offset = Number(entry.offset);
        const end = start + offset + entry.size;
        assert(/^\d+$/.test(entry.offset) && Number.isSafeInteger(offset) && Number.isSafeInteger(entry.size) &&
          entry.size >= 0 && end <= data.length, `ASAR 条目越界 ${key}`);
        checkFile(key, () => data.subarray(start + offset, end));
      }
    }
  }
  visit(header.files, file);
}

// 只遍历发行目录，ASAR 外置文件在 .asar.unpacked 下直接读取。
function walk(prefix = '') {
  for (const entry of readdirSync(join(root, prefix), { withFileTypes: true })) {
    const key = prefix + entry.name;
    if (!prefix && entry.isDirectory() && !directories.includes(key)) continue;
    checkPath(key);
    if (entry.isDirectory()) walk(key + '/');
    else if (entry.isFile()) checkFile(key, () => readFileSync(join(root, key)));
  }
}

const serverFiles = ['product.json', 'out/server-main.js'];
const nativeFiles = ['node', 'node_modules'];
const required = {
  windows: ['resources/app/product.json', 'resources/app/node_modules.asar'],
  server: serverFiles,
  native: nativeFiles,
  reh: [...serverFiles, ...nativeFiles]
};
for (const file of required[stage]) accessSync(join(root, file));
if (windows || stage === 'reh') {
  const license = join(root, app, 'LICENSE.txt');
  assert.match(readFileSync(license, 'utf8'), /MIT License/);
  const notices = readFileSync(join(root, app, 'ThirdPartyNotices.txt'), 'utf8');
  assert(notices.includes(readFileSync(join(import.meta.dirname, '../LICENSE'), 'utf8').trim()),
    '第三方声明缺少本发行版的 MIT 许可');
  const expected = [
    'ThirdPartyNoticeText.txt', 'spdlog original ', 'ripgrep ', 'jschardet ', 'elkjs ',
    process.env.RELEASE_TAG ? `/releases/download/${process.env.RELEASE_TAG}/code-oss-sources.tar.gz` : '/code-oss-sources.tar.gz'
  ];
  if (windows) {
    accessSync(join(root, 'LICENSE'));
    accessSync(join(root, 'LICENSES.chromium.html'));
    expected.push('Open Remote - SSH ', 'ffmpeg.dll');
  } else {
    accessSync(join(root, 'LICENSE.node.txt'));
  }
  for (const marker of expected) assert(notices.includes(marker), `第三方声明缺少 ${marker}`);
}
walk();
for (const [reason, file] of issues) console.error(`发现 ${reason}，位置 ${file}`);
if (issues.size) process.exitCode = 1;
else console.log(`${stage} 分发内容检查通过`);
