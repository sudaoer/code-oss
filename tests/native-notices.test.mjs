import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { licenseComments, linkedCrates, ripgrepInfo, spdlogNotices } from '../scripts/native/notices.mjs';

test('从实际头文件读取 spdlog 和 fmt 版本及原始声明', () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'native-notices-'));
  const spdlog = join(dir.path, '@vscode/spdlog/deps/spdlog');
  const include = join(spdlog, 'include/spdlog');
  const fmt = join(include, 'fmt/bundled');
  mkdirSync(fmt, { recursive: true });
  writeFileSync(join(spdlog, 'LICENSE'), 'Copyright A\nPermission A\n');
  writeFileSync(join(include, 'version.h'), '#define SPDLOG_VER_MAJOR 2\n#define SPDLOG_VER_MINOR 13\n#define SPDLOG_VER_PATCH 4\n');
  writeFileSync(join(fmt, 'base.h'), '#define FMT_VERSION 110203\n');
  writeFileSync(join(fmt, 'format.h'), '/* Copyright B\nPermission B */\nint main();');
  const [native, bundled] = spdlogNotices(dir.path);
  assert.match(native, /spdlog original 2\.13\.4 - MIT/);
  assert.match(native, /Copyright A\nPermission A/);
  assert.match(bundled, /fmt 11\.2\.3/);
  assert.match(bundled, /Copyright B\nPermission B/);
  assert.doesNotMatch(bundled, /int main/);
});

test('同一源码里保留多份署名并排除实现代码', () => {
  const source = [
    '/*', ' * Copyright A', ' * Permission A', ' */', 'void fn();',
    '/* Copyright B', 'Redistribution B', '    * condition', '*/',
    '// Copyright C', '// Permission C', '#include <lib.h>'
  ].join('\r\n');
  const result = licenseComments(source);
  assert.match(result, /Copyright A[\s\S]*Permission A[\s\S]*Copyright B[\s\S]*\* condition[\s\S]*Copyright C[\s\S]*Permission C/);
  assert.doesNotMatch(result, /void fn|#include/);
  assert.throws(() => licenseComments('/* Copyright */'), /许可正文/);
});

test('按两个目标的实际 rg 选择对应的 Rust 工具链和锁定依赖', () => {
  const sha = 'a'.repeat(40);
  const image = '16.2.1deadbeef10 (rev /rustc/' + sha + '/library/\0/other/unrelated-1.0.0/src/';
  const linux = ripgrepInfo(Buffer.from(image + '/rust/deps/foo-1.2.3/src/main.rs'));
  const win = ripgrepInfo(Buffer.from(image + 'msvc.1.90.0-ms-1\\registry\\src\\index\\pcre2-0.2.11\\src\\lib.rs'));
  assert.equal(linux.version, '16.2.1');
  assert.equal(linux.revision, 'deadbeef10');
  assert.equal(linux.rust, sha);
  assert.equal(win.rust, '1.90.0');
  const lock = ['foo-1.2.3', 'pcre2-0.2.11', 'pcre2-sys-0.2.10'].map(id => {
    const i = id.lastIndexOf('-');
    return '[[package]]\nname = "' + id.slice(0, i) + '"\nversion = "' + id.slice(i + 1) +
      '"\nchecksum = "' + 'b'.repeat(64) + '"\n';
  }).join('\n');
  assert.deepEqual(linkedCrates(linux.crates, [lock]).map(p => p.name), ['foo']);
  assert.deepEqual(linkedCrates(win.crates, [lock]).map(p => p.name), ['pcre2', 'pcre2-sys']);
  assert.throws(() => linkedCrates(linux.crates, [lock.replace('1.2.3', '1.2.4')]), /缺少/);
  assert.throws(() => ripgrepInfo(Buffer.from('rg')), /无法从 rg/);
});
