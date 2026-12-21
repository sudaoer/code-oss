import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assetNotices } from './notices/assets.mjs';
import { npmNotices } from './notices/npm.mjs';

const read = file => readFileSync(file, 'utf8').trim();
const rule = '-'.repeat(57);
const nativeNotice = 'ThirdPartyNotices.native.txt';

// esbuild 还会生成其他平台的扩展和中间文件，只收录实际进入产物的输出。
export function bundledDirectories(root, app, logs) {
  const dirs = new Set();
  const outputs = new Set();
  for (const file of readdirSync(logs)) {
    for (const row of read(join(logs, file)).split('\n')) {
      const [output, ...inputs] = JSON.parse(row);
      const name = output.replace(/^out-vscode(?:-reh)?-min\//, 'out/').replace(/^\.build\//, '');
      if (!/^(extensions|out)\//.test(name) || !existsSync(join(app, name))) continue;
      outputs.add(name);
      for (const input of inputs) {
        assert(!input.split('/').includes('..') && /(^|\/)node_modules\//.test(input), `无效的打包输入 ${input}`);
        dirs.add(realpathSync(join(root, input)));
      }
    }
  }
  for (const target of ['extensions/', 'out/']) {
    assert([...outputs].some(name => name.startsWith(target)), `缺少 ${target} 的 esbuild 依赖记录`);
  }
  console.log(`已匹配 ${outputs.size} 个成品文件中的 ${dirs.size} 个 npm 依赖目录`);
  return dirs;
}

// 原生任务安装的目录使用 pnpm 的 hoisted 布局，同时收集嵌套的不同版本。
export function installedDirectories(parent) {
  const dirs = [];
  function visit(modules) {
    if (!existsSync(modules)) return;
    for (const entry of readdirSync(modules, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const dir = join(modules, entry.name);
      if (entry.name.startsWith('@')) visit(dir);
      else {
        dirs.push(dir);
        visit(join(dir, 'node_modules'));
      }
    }
  }
  visit(join(parent, 'node_modules'));
  return dirs;
}

function baseNotices(root, app) {
  let notices = read(join(root, 'ThirdPartyNotices.txt'));
  // 核心、Markdown 和 Mermaid 的内联 DOMPurify 版本可能不同。
  const versions = new Set();
  for (const dir of ['out', 'extensions']) {
    for (const file of readdirSync(join(app, dir), { recursive: true, withFileTypes: true })) {
      if (!file.isFile() || !file.name.endsWith('.js')) continue;
      const bytes = readFileSync(join(file.parentPath, file.name));
      if (!bytes.includes('@license DOMPurify')) continue;
      for (const match of bytes.toString().matchAll(/@license DOMPurify (\d+\.\d+\.\d+)/g)) versions.add(match[1]);
    }
  }
  if (versions.size) {
    notices = notices.replace(/^dompurify [\d.]+ - Apache 2\.0$/im,
      `DOMPurify ${[...versions].sort().join('、')} - Apache 2.0\nCopyright 2015 Mario Heiderich`);
  }
  const manifest = join(app, 'out/vs/workbench/contrib/terminal/common/scripts/psreadline/PSReadLine.psd1');
  if (existsSync(manifest)) {
    const metadata = read(manifest);
    const version = metadata.match(/^ModuleVersion\s*=\s*'([\d.]+)'/m)?.[1];
    const pre = metadata.match(/\bPrerelease\s*=\s*'([\w.-]+)'/)?.[1];
    if (version) notices = notices.replace(/^PSReadLine [\d.-]+\w*$/m, `PSReadLine ${version}${pre ? '-' + pre : ''}`);
  }
  return notices;
}

async function collect(platform, app) {
  const { VSCODE_DIR, GITHUB_REPOSITORY: repository, RELEASE_TAG: tag } = process.env;
  const root = realpathSync(VSCODE_DIR);
  if (platform === 'native') {
    const dirs = installedDirectories(app);
    assert(dirs.length, '未找到服务端运行依赖');
    const licenses = await npmNotices(root, dirs);
    appendFileSync(join(app, nativeNotice), '\n' + licenses + '\n');
    return;
  }
  const windows = platform === 'windows';
  assert((windows || platform === 'linux') && tag && repository);
  const dirs = bundledDirectories(root, app, '.work/bundles');
  const { getProductionDependencies } = await import(pathToFileURL(join(root, 'build/lib/dependencies.ts')));
  for (const workspace of windows ? ['', 'extensions'] : ['extensions']) {
    for (const { source } of getProductionDependencies(join(root, workspace))) dirs.add(source);
  }

  // 扩展独立打包的运行依赖要从安装目录取得完整许可，产物中可能只保留部分文件。
  for (const ext of readdirSync(join(app, 'extensions'))) {
    for (const dir of installedDirectories(join(app, 'extensions', ext))) {
      const { name } = JSON.parse(read(join(dir, 'package.json')));
      dirs.add(realpathSync(join(root, 'extensions', ext, 'node_modules', name)));
    }
  }

  const sections = [baseNotices(root, app), rule,
    'Code - OSS 远程开发版（本仓库的原创改动）\n' + read(join(import.meta.dirname, '../LICENSE')),
    rule, assetNotices({ platform, root, tag, repository })];
  if (windows) {
    const ssh = join(app, 'extensions/jeanp413.open-remote-ssh');
    const { version } = JSON.parse(read(join(ssh, 'package.json')));
    assert.match(version, /^\d+\.\d+\.\d+$/);
    const notices = read(join(import.meta.dirname, `notices/open-remote-ssh-${version}.txt`));
    sections.push(rule, notices, read(join('.work/native', nativeNotice)));
  }
  sections.push(await npmNotices(root, dirs));
  writeFileSync(join(app, 'ThirdPartyNotices.txt'), sections.join('\n\n') + '\n');
}

if (import.meta.main) await collect(process.argv[2], resolve(process.argv[3]));
