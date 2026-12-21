import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { parseAllDocuments } from 'yaml';
import { buildId, releasePattern, versionPattern } from '../upstream.mjs';
import { instructions } from './instructions.mjs';

const run = promisify(execFile);
const read = path => readFileSync(path, 'utf8');
const json = path => JSON.parse(read(path));
const sha = /^[a-f0-9]{40}$/;
const github = 'https://github.com';
const gitiles = 'https://chromium.googlesource.com/chromium';

// pnpm 12 将包管理器和工作区分别写进同一文件的两个 YAML 文档。
export function workspaceLock(text) {
  const docs = parseAllDocuments(text);
  for (const doc of docs) if (doc.errors.length) throw doc.errors[0];
  const lock = docs.at(-1)?.toJS();
  assert.ok(lock?.importers?.['.'] && lock.packages && lock.snapshots, '找不到工作区依赖锁');
  return lock;
}

export function dependencies(desktop, server) {
  const chardet = desktop.importers['.'].dependencies.jschardet.version;
  const mermaid = desktop.importers['extensions/mermaid-markdown-features'].dependencies.mermaid.version;
  const elk = desktop.snapshots[`mermaid@${mermaid}`].dependencies.elkjs;
  const locked = (name, version, lock) => {
    assert.match(version, versionPattern);
    const key = `${name}@${version}`;
    assert.ok(!lock.patchedDependencies?.[name] && !lock.patchedDependencies?.[key], `请核查 ${name} 源码补丁`);
    const integrity = lock.packages[key].resolution.integrity;
    assert.match(integrity, /^sha512-[A-Za-z0-9+/]{86}==$/);
    return { name, version, integrity };
  };
  const lib = locked('jschardet', chardet, desktop);
  assert.deepEqual(lib, locked('jschardet', server.importers['.'].dependencies.jschardet.version, server),
    '两端 jschardet 版本或校验值不一致');
  return [lib, locked('elkjs', elk, desktop)];
}

export function dependencyRevision(deps, field) {
  const entries = [...deps.matchAll(new RegExp(`^\\s*['"]${field}['"]\\s*:\\s*['"]([^'"]+)['"]`, 'gm'))];
  assert.equal(entries.length, 1, `无法唯一解析 DEPS 的 ${field}`);
  const revision = entries[0][1];
  assert.match(revision, field === 'chromium_version' ? /^\d+\.\d+\.\d+\.\d+$/ : sha);
  return revision;
}

export function patchList(text) {
  const patches = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  assert.ok(new Set(patches).size === patches.length && patches.every(p => /^[\w-][\w.-]*\.patch$/.test(p)),
    'FFmpeg 补丁清单有重复项或无效路径');
  return patches;
}

export function checkFFmpegConfig(text, components) {
  assert.match(text, /^#define FFMPEG_LICENSE "LGPL version 2\.1 or later"\s*$/m);
  for (const option of ['GPL', 'VERSION3', 'NONFREE']) {
    assert.match(text, new RegExp(`^#define CONFIG_${option} 0\\s*$`, 'm'));
  }
  for (const codec of ['H264', 'AAC']) {
    assert.match(components, new RegExp(`^#define CONFIG_${codec}_DECODER 1\\s*$`, 'm'),
      `Windows FFmpeg 未启用 ${codec} 解码器`);
  }
}

export function elkSourceSpec(version, gitHead, gradle) {
  assert.ok(version === '0.9.3' && gitHead === 'a8304cf79fde75bc2ab1a89d28320f53f8637436',
    `请核实 elkjs ${version} 对应的 ELK 修订`);
  const sources = [...gradle.matchAll(/"\$\{elkRepo\}\/(plugins\/org\.eclipse\.elk\.[a-z.]+\/src)"/g)].map(m => m[1]);
  assert.equal(new Set(sources).size, 11, 'elkjs 的 ELK 源码目录不完整');
  return {
    commit: '9bc93474e1dc649450e8c97abb45d16b7c88e35b',
    paths: ['LICENSE.md', 'NOTICE.md', 'README.md', ...sources]
  };
}

async function retry(task) {
  for (let n = 1; ; n++) {
    try { return await task(); }
    catch (error) {
      if (n === 3) throw error;
      console.warn(`第 ${n} 次获取源码失败，将重试（${error.message}）`);
      await delay(2000 * n);
    }
  }
}

const git = async (dir, ...args) => (await run('git', ['-C', dir, '-c', 'core.autocrlf=false', ...args],
  { timeout: 180_000, maxBuffer: 8 * 1024 * 1024 })).stdout.trim();

// 每个仓库只取一个版本，检出所需源码，不执行第三方安装脚本。
async function checkout(path, repo, ref, paths) {
  mkdirSync(path, { recursive: true });
  await git(path, 'init', '--quiet');
  await git(path, 'remote', 'add', 'origin', repo);
  const filters = repo === `${github}/electron/electron` ? ['--filter=blob:none'] : [];
  await retry(() => git(path, 'fetch', '--quiet', '--no-tags', '--depth=1', ...filters, 'origin', ref));
  const commit = await git(path, 'rev-parse', 'FETCH_HEAD^{commit}');
  assert.match(commit, sha);
  if (sha.test(ref)) assert.equal(commit, ref);
  await retry(() => git(path, 'checkout', '--quiet', commit, '--', ...paths));
  console.log(`${repo} @ ${commit}`);
  return commit;
}

async function download(url) {
  return retry(async () => {
    const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`${url} 返回 HTTP ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  });
}

async function npmSource(root, { name, version, integrity }) {
  const chardet = name === 'jschardet';
  const repo = `${github}/${chardet ? 'aadsm/jschardet' : 'kieler/elkjs'}`;
  const registry = `https://registry.npmjs.org/${name}`;
  const meta = JSON.parse(await download(`${registry}/${version}`));
  assert.equal(meta.dist.integrity, integrity);
  assert.match(meta.gitHead, sha);
  const dir = join(root, name);
  const paths = chardet
    ? ['LICENSE', 'CONTRIBUTORS', 'index.js', 'index.d.ts', 'scripts', 'package-lock.json']
    : ['LICENSE.md', 'typings', 'test/mocha', 'build.gradle', 'gradle.properties', 'gradle/wrapper/gradle-wrapper.properties', '.babelrc', 'lib/elk-worker.js'];
  const file = chardet ? 'dist/jschardet.min.js' : 'lib/elk.bundled.js';
  const archive = await download(`${registry}/-/${name}-${version}.tgz`);
  assert.equal('sha512-' + createHash('sha512').update(archive).digest('base64'), integrity);
  await checkout(dir, repo, meta.gitHead, ['src', 'package.json', 'README.md', file, ...paths]);
  assert.equal(json(join(dir, 'package.json')).version, version);
  const tarball = join(dirname(root), name + '.tgz');
  writeFileSync(tarball, archive);
  const { stdout } = await run('tar', ['-xzOf', tarball, `package/${file}`],
    { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 });
  assert.ok(stdout.equals(readFileSync(join(dir, file))), `${file} 与锁定版本不一致`);
  const info = { version, url: `${repo}/tree/${meta.gitHead}`, integrity };
  if (!chardet) {
    const elk = `${github}/eclipse-elk/elk`;
    const { commit, paths } = elkSourceSpec(version, meta.gitHead, read(join(dir, 'build.gradle')));
    await checkout(join(root, 'elk'), elk, commit, paths);
    copyFileSync(join(import.meta.dirname, 'elkjs.init.gradle'), join(root, 'elkjs.init.gradle'));
    info.elkUrl = `${elk}/tree/${commit}`;
  }
  return info;
}

async function fishSource(root, vscode) {
  const terminal = join(vscode, 'extensions/terminal-suggest');
  const repo = `${github}/fish-shell/fish-shell`;
  const entry = json(join(terminal, 'cgmanifest.json')).registrations.find(r => r.component.git?.repositoryUrl === repo);
  const hash = entry.component.git.commitHash;
  assert.match(hash, sha);
  assert.match(entry.version, versionPattern);
  const paths = ['COPYING', 'debian/copyright', 'doc_src/cmds', 'doc_src/license.rst', 'doc_src/conf.py',
    'doc_src/fish_indent_lexer.py', 'doc_src/fish_synopsis.py', 'cmake/Docs.cmake'];
  const dir = join(root, 'fish');
  await checkout(join(dir, 'registered'), repo, hash, paths);
  const tag = await checkout(join(dir, 'version'), repo, `refs/tags/${entry.version}`, paths);
  const cache = join(dir, 'terminal-suggest');
  for (const path of ['scripts/pullFishBuiltins.ts', 'scripts/terminalScriptHelpers.ts', 'src/shell/fishBuiltinsCache.ts',
    'src/shell/fish.ts', 'package.json', 'esbuild.mts', 'cgmanifest.json', 'ThirdPartyNotices.txt']) {
    mkdirSync(dirname(join(cache, path)), { recursive: true });
    copyFileSync(join(terminal, path), join(cache, path));
  }
  copyFileSync(join(vscode, 'LICENSE.txt'), join(cache, 'LICENSE.txt'));
  return { version: entry.version, registered: `${repo}/tree/${hash}`, tagged: `${repo}/tree/${tag}` };
}

async function ffmpegSource(root, electron) {
  const dir = join(root, 'electron');
  const repo = `${github}/electron/electron`;
  const head = await checkout(dir, repo, `refs/tags/v${electron}`, [
    'LICENSE', 'DEPS', 'patches/ffmpeg', 'patches/config.json', 'build/args/all.gn', 'build/args/release.gn',
    'docs/development/build-instructions-gn.md', 'docs/development/build-instructions-windows.md'
  ]);
  const chromium = dependencyRevision(read(join(dir, 'DEPS')), 'chromium_version');
  // Gitiles 的 JSON 响应首行是防止跨站脚本包含的前缀。
  const tag = await download(`${gitiles}/src/+/refs/tags/${chromium}?format=JSON`);
  const { commit } = JSON.parse(tag.toString().replace(/^\)\]\}'\r?\n/, ''));
  assert.match(commit, sha);
  const src = `${gitiles}/src/+/${commit}`;
  const deps = Buffer.from((await download(src + '/DEPS?format=TEXT')).toString(), 'base64').toString();
  const hash = dependencyRevision(deps, 'ffmpeg_revision');
  writeFileSync(join(root, 'chromium-DEPS'), deps);
  const ffmpeg = join(root, 'ffmpeg');
  const origin = `${gitiles}/third_party/ffmpeg`;
  await checkout(ffmpeg, origin + '.git', hash, ['.']);
  const configEntry = json(join(dir, 'patches/config.json')).find(p => p.repo === 'src/third_party/ffmpeg');
  assert.equal(configEntry?.patch_dir, 'src/electron/patches/ffmpeg');
  const patchDir = join(dir, 'patches/ffmpeg');
  const patches = patchList(read(join(patchDir, '.patches')));
  for (const patch of patches) {
    await git(ffmpeg, 'apply', '--index', '--whitespace=nowarn', join(patchDir, patch));
  }
  const branding = read(join(dir, 'build/args/all.gn')).match(/^ffmpeg_branding\s*=\s*"(\w+)"/m)?.[1];
  assert.ok(branding && /^is_component_ffmpeg\s*=\s*true/m.test(read(join(dir, 'build/args/release.gn'))),
    '请核查 Electron 的 FFmpeg 链接方式和编解码配置');
  const configDir = `chromium/config/${branding}/win/x64`;
  const config = `${configDir}/config.h`;
  checkFFmpegConfig(read(join(ffmpeg, config)), read(join(ffmpeg, configDir, 'config_components.h')));
  return { electron, electronUrl: `${repo}/tree/${head}`, chromium, chromiumUrl: src,
    url: `${origin}/+/${hash}`, patches, config, tree: await git(ffmpeg, 'write-tree') };
}

export function checksums(root) {
  const sums = [];
  for (const file of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (file.isDirectory()) continue;
    const path = join(file.parentPath, file.name);
    const name = relative(root, path).replaceAll('\\', '/');
    assert.ok(file.isFile() && !/\.(exe|dll|node|jar|wasm|so|zip|tgz)$|(?:^|\/)\.git\/|copilot/i.test(name),
      `源码包包含非预期文件 ${name}`);
    const hash = createHash('sha256').update(readFileSync(path)).digest('hex');
    sums.push(`${hash}  ${name}\n`);
  }
  return sums.sort().join('');
}

async function collect() {
  const { VSCODE_DIR, RELEASE_TAG: tag, BUILD_SOURCEVERSION: build } = process.env;
  const vscode = resolve(VSCODE_DIR);
  const commit = await git(vscode, 'rev-parse', 'HEAD');
  assert.equal(build, buildId(commit, tag));
  const pkg = json(join(vscode, 'package.json'));
  assert.equal(pkg.version, tag.match(releasePattern)[1]);
  assert.equal(pkg.nativeBuild.runtime, 'electron');
  assert.match(pkg.nativeBuild.target, versionPattern);
  const modules = dependencies(...['pnpm-lock.yaml', 'remote/pnpm-lock.yaml'].map(f => workspaceLock(read(join(vscode, f)))));
  const name = 'code-oss-sources';
  mkdirSync('.work', { recursive: true });
  const temp = mkdtempSync(resolve('.work/sources-'));
  const root = join(temp, name);
  try {
    const tasks = await Promise.allSettled([ffmpegSource(root, pkg.nativeBuild.target), fishSource(root, vscode),
      ...modules.map(module => npmSource(root, module))]);
    const [ffmpeg, fish, jschardet, elkjs] = tasks.map(task => {
      if (task.status === 'rejected') throw task.reason;
      return task.value;
    });
    const info = { tag, build, commit, ffmpeg, fish, jschardet, elkjs };
    for (const dir of ['electron', 'ffmpeg', 'fish/registered', 'fish/version', 'jschardet', 'elkjs', 'elk']) {
      rmSync(join(root, dir, '.git'), { recursive: true });
    }
    copyFileSync(join(import.meta.dirname, '../../LICENSE'), join(root, 'LICENSE'));
    writeFileSync(join(root, 'sources.json'), JSON.stringify(info, null, 2) + '\n');
    writeFileSync(join(root, 'README.md'), instructions(info));
    writeFileSync(join(root, 'SHA256SUMS'), checksums(root));
    mkdirSync('dist', { recursive: true });
    await run('tar', ['--sort=name', '--mtime=@0', '--owner=0', '--group=0', '--numeric-owner',
      '-czf', `dist/${name}.tar.gz`, '-C', temp, name]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (import.meta.main) await collect();
