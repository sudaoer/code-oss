import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';

const curl = promisify(execFile);
const text = file => readFileSync(file, 'utf8');
const sha256 = data => createHash('sha256').update(data).digest('hex');
const rule = '-'.repeat(57);

function notice(name, source, content) {
  assert(content?.trim(), '未提取到许可原文 ' + name);
  return [rule, '', name, source, '', content.replaceAll('\r\n', '\n').trim()].join('\n');
}

async function download(url, path, digest) {
  const verified = file => !digest || sha256(readFileSync(file)) === digest;
  if (existsSync(path) && verified(path)) return path;
  const part = path + '.part';
  await curl('curl', ['-fsSL', '--proto', '=https', '--retry', '3', '--connect-timeout', '15',
    '--max-time', '150', '-o', part, url]);
  assert(verified(part), 'SHA-256 不匹配 ' + url);
  renameSync(part, path);
  return path;
}

function tar(file, action, ...members) {
  return execFileSync('tar', [action, basename(file), ...members],
    { cwd: dirname(file), encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
}

export function licenseComments(source) {
  const blocks = source.match(/\/\*[\s\S]*?\*\/|(?:^\/\/[^\n]*(?:\n|$))+/gm) ?? [];
  const found = blocks.filter(block => /copyright/i.test(block) && /permission|redistribution/i.test(block));
  assert(found.length, '源文件没有包含许可正文的版权声明');
  return found.map(block => block.replace(/^\/\*[-*]?|\*\/$/g, '')
    .replace(/^(?:\/\/| \*) ?/gm, '').trim()).join('\n\n');
}

export function spdlogNotices(modules) {
  const dir = join(modules, '@vscode/spdlog/deps/spdlog');
  const include = join(dir, 'include/spdlog');
  const header = text(join(include, 'version.h'));
  const version = ['MAJOR', 'MINOR', 'PATCH'].map(key => {
    const value = header.match(new RegExp('#define\\s+SPDLOG_VER_' + key + '\\s+(\\d+)'));
    assert(value, '无法确定 spdlog 版本');
    return value[1];
  }).join('.');
  const fmt = join(include, 'fmt/bundled');
  const fmtHeader = text(join(fmt, existsSync(join(fmt, 'base.h')) ? 'base.h' : 'core.h'));
  const code = Number(fmtHeader.match(/#define\s+FMT_VERSION\s+(\d+)/)?.[1]);
  assert(code, '无法确定 fmt 版本');
  const fmtVersion = [Math.floor(code / 10000), Math.floor(code / 100) % 100, code % 100].join('.');
  const url = 'https://github.com/gabime/spdlog/blob/v' + version + '/';
  return [
    notice('spdlog original ' + version + ' - MIT', url + 'LICENSE', text(join(dir, 'LICENSE'))),
    notice('fmt ' + fmtVersion, url + 'include/spdlog/fmt/bundled/format.h',
      licenseComments(text(join(fmt, 'format.h'))))
  ];
}

// Windows 的 MS Rust 工具链嵌有基础版本，Linux 发布包使用 rustc 的提交标识。
export function ripgrepInfo(bytes) {
  const image = bytes.toString('latin1').replaceAll('\\', '/');
  const build = image.match(/(\d+\.\d+\.\d+)([a-f0-9]{10}) \(rev /);
  const rust = image.match(/msvc\.(\d+\.\d+\.\d+)-ms-/)?.[1] ?? image.match(/\/rustc\/([a-f0-9]{40})\//)?.[1];
  assert(build && rust, '无法从 rg 识别 ripgrep 版本、提交或 Rust 工具链');
  const path = /\/(?:registry\/src\/[^/\s]+|rust\/deps)\/([\w-]+-\d+\.\d+\.\d+)\//g;
  const crates = new Set(Array.from(image.matchAll(path), match => match[1]));
  assert(crates.size, 'rg 不含可核对的 crate 版本');
  return { version: build[1], revision: build[2], rust, crates };
}

export function linkedCrates(crates, locks) {
  const packages = new Map();
  for (const lock of locks) {
    for (const block of lock.split(/^\[\[package\]\]\s*$/m).slice(1)) {
      const name = block.match(/^name = "([\w-]+)"$/m)?.[1];
      const version = block.match(/^version = "([\w.+-]+)"$/m)?.[1];
      const digest = block.match(/^checksum = "([0-9a-f]{64})"$/m)?.[1];
      if (name && version && digest) packages.set(name + '-' + version, { name, version, digest });
    }
  }
  // pcre2-sys 将 C 库静态编入启用了 PCRE2 的 rg。
  const ids = new Set(crates);
  if (Array.from(ids).some(key => /^pcre2-\d/.test(key))) {
    const key = Array.from(packages.keys()).find(id => id.startsWith('pcre2-sys-'));
    assert(key, 'Cargo.lock 未记录 pcre2-sys');
    ids.add(key);
  }
  return Array.from(ids).sort().map(key => {
    assert(packages.has(key), 'Cargo.lock 中缺少 rg 所用的 ' + key);
    return packages.get(key);
  });
}

async function crateNotice({ name, version, digest }, cache) {
  const id = name + '-' + version;
  const url = 'https://static.crates.io/crates/' + name + '/' + id + '.crate';
  const file = await download(url, join(cache, id + '.crate'), digest);
  const entries = tar(file, '-tf').split(/\r?\n/).filter(entry => entry.startsWith(id + '/'));
  const licenses = entries.filter(entry => /\/(?:LICENSE(?:[-.](?:MIT(?:\.md)?|WHATWG|UNICODE|txt|md))?|COPYRIGHT|NOTICE)$/i.test(entry));
  assert(licenses.length, 'crate 源包缺少可用的许可原文 ' + id);
  const parts = licenses.map(entry => tar(file, '-xOf', entry).trim());
  if (name === 'pcre2-sys') {
    for (const path of ['upstream/src/pcre2_compile.c', 'upstream/deps/sljit/sljit_src/sljitLir.c']) {
      parts.push(licenseComments(tar(file, '-xOf', id + '/' + path)));
    }
  }
  return notice(name + ' ' + version, url, parts.join('\n\n'));
}

async function ripgrepNotices(file, cache) {
  const { version, revision, rust, crates } = ripgrepInfo(readFileSync(file));
  const rgUrl = 'https://raw.githubusercontent.com/BurntSushi/ripgrep/' + revision + '/';
  const rustUrl = 'https://raw.githubusercontent.com/rust-lang/rust/' + rust + '/';
  const read = async url => text(await download(url, join(cache, sha256(url) + '.txt')));
  const [rgLock, rustLock, rgMIT, rustMIT] = await Promise.all([
    read(rgUrl + 'Cargo.lock'), read(rustUrl + 'library/Cargo.lock'),
    read(rgUrl + 'LICENSE-MIT'), read(rustUrl + 'LICENSE-MIT')
  ]);
  assert(rgLock.includes('name = "ripgrep"\nversion = "' + version + '"'), 'rg 与对应源码版本不一致');
  const entries = linkedCrates(crates, [rgLock, rustLock]);
  return [
    notice('ripgrep ' + version + ' - MIT', rgUrl + 'LICENSE-MIT', rgMIT),
    notice('Rust ' + rust + ' - MIT', rustUrl + 'LICENSE-MIT', rustMIT),
    ...await Promise.all(entries.map(entry => crateNotice(entry, cache)))
  ];
}

async function nodeNotices(version, cache) {
  assert(/^\d+\.\d+\.\d+$/.test(version), '无效的 Node.js 版本');
  const id = 'node-v' + version;
  const base = 'https://nodejs.org/dist/v' + version + '/';
  const { stdout } = await curl('curl', ['-fsSL', '--proto', '=https', '--retry', '3', base + 'SHASUMS256.txt']);
  const digest = stdout.split(/\r?\n/).find(line => line.endsWith('  ' + id + '.tar.xz'))?.split(' ')[0];
  assert(/^[a-f0-9]{64}$/.test(digest), '未找到对应的 Node.js 源码摘要');
  const archive = await download(base + id + '.tar.xz', join(cache, id + '-' + digest + '.tar.xz'), digest);
  const files = [
    'deps/nbytes/LICENSE', 'deps/nghttp2/lib/sfparse.c', 'deps/uv/src/inet.c', 'deps/uv/include/uv/tree.h',
    'deps/v8/LICENSE.strongtalk', 'deps/v8/LICENSE.fdlibm', 'deps/v8/src/base/ieee754.cc',
    'deps/v8/third_party/fp16/LICENSE', 'deps/v8/third_party/utf8-decoder/LICENSE',
    'deps/v8/third_party/rapidhash-v8/LICENSE', 'deps/acorn/acorn-walk/LICENSE',
    'deps/undici/src/lib/web/fetch/LICENSE'
  ];
  using dir = mkdtempDisposableSync(join(tmpdir(), 'node-notices-'));
  tar(archive, '-xf', '-C', dir.path, ...files.map(file => id + '/' + file));
  return files.map(file => {
    const body = text(join(dir.path, id, file));
    return notice('Node.js ' + version + ' / ' + file,
      'https://github.com/nodejs/node/blob/v' + version + '/' + file,
      /\.(?:c|cc|h)$/.test(file) ? licenseComments(body) : body);
  });
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    modules: { type: 'string' }, 'node-version': { type: 'string' },
    cache: { type: 'string', default: '.work/native-cache' },
    output: { type: 'string', default: '.work/native/ThirdPartyNotices.native.txt' }
  } });
  const modules = resolve(values.modules);
  const cache = resolve(values.cache);
  mkdirSync(cache, { recursive: true });
  const version = values['node-version'];
  const binary = join(modules, '@vscode/ripgrep-universal/bin', version ? 'linux-riscv64/rg' : 'win32-x64/rg.exe');
  const [rg, runtime] = await Promise.all([ripgrepNotices(binary, cache), version ? nodeNotices(version, cache) : []]);
  mkdirSync(dirname(values.output), { recursive: true });
  writeFileSync(values.output, [...spdlogNotices(modules), ...rg, ...runtime, rule].join('\n\n') + '\n');
}
