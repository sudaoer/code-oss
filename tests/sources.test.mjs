import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkFFmpegConfig, checksums, dependencies, dependencyRevision, elkSourceSpec, patchList, workspaceLock } from '../scripts/sources/collect.mjs';

const integrity = 'sha512-' + createHash('sha512').update('source').digest('base64');

test('按桌面与服务端的实际导入关系选择依赖，忽略包管理器及无关版本', () => {
  const lock = workspaceLock(`
lockfileVersion: '9.0'
packages: {}
---
importers:
  '.':
    dependencies:
      jschardet: {version: 3.1.4}
  extensions/mermaid-markdown-features:
    dependencies:
      mermaid: {version: 12.2.0}
packages:
  elkjs@0.7.0: {}
  elkjs@0.9.3: {resolution: {integrity: ${integrity}}}
  jschardet@3.1.4: {resolution: {integrity: ${integrity}}}
snapshots:
  mermaid@12.2.0:
    dependencies: {elkjs: 0.9.3}
`);
  assert.deepEqual(dependencies(lock, lock), [
    { name: 'jschardet', version: '3.1.4', integrity },
    { name: 'elkjs', version: '0.9.3', integrity }
  ]);
  const other = structuredClone(lock);
  other.packages['jschardet@3.1.4'].resolution.integrity = 'sha512-' + Buffer.alloc(64).toString('base64');
  assert.throws(() => dependencies(lock, other), /两端/);
  lock.patchedDependencies = { 'elkjs@0.9.3': 'custom.patch' };
  assert.throws(() => dependencies(lock, lock), /源码补丁/);
  assert.throws(() => workspaceLock('importers: ['));
});

test('解析 Electron 与 Chromium 的 DEPS 并阻止错误或歧义的修订', () => {
  const chromium = "  'chromium_version':\n    '150.0.7871.250',\n";
  assert.equal(dependencyRevision(chromium, 'chromium_version'), '150.0.7871.250');
  const hash = 'ab'.repeat(20);
  assert.equal(dependencyRevision(`"ffmpeg_revision": "${hash}",`, 'ffmpeg_revision'), hash);
  assert.throws(() => dependencyRevision(chromium + chromium, 'chromium_version'));
  assert.throws(() => dependencyRevision("'ffmpeg_revision': 'master'", 'ffmpeg_revision'));
  assert.throws(() => dependencyRevision(chromium, 'ffmpeg_revision'));
});

test('FFmpeg 只按 Electron 声明顺序应用补丁', () => {
  assert.deepEqual(patchList('z.patch\r\na.patch\n'), ['z.patch', 'a.patch']);
  for (const input of ['duplicate.patch\nduplicate.patch', '../x.patch', '/tmp/x.patch', 'x.patch.bak']) {
    assert.throws(() => patchList(input));
  }
});

test('按 elkjs 发布提交锁定 ELK 源码及许可，升级时重新核实', () => {
  const head = 'a8304cf79fde75bc2ab1a89d28320f53f8637436';
  const paths = ['core', 'graph', 'graph.json', 'alg.common', 'alg.disco', 'alg.force',
    'alg.layered', 'alg.mrtree', 'alg.rectpacking', 'alg.radial', 'alg.spore']
    .map(name => `plugins/org.eclipse.elk.${name}/src`);
  const gradle = paths.map(path => '"${elkRepo}/' + path + '"').join(',\n');
  const spec = elkSourceSpec('0.9.3', head, gradle);
  assert.equal(spec.commit, '9bc93474e1dc649450e8c97abb45d16b7c88e35b');
  assert.deepEqual(spec.paths, ['LICENSE.md', 'NOTICE.md', 'README.md', ...paths]);
  assert.throws(() => elkSourceSpec('0.9.4', head, gradle), /ELK 修订/);
  assert.throws(() => elkSourceSpec('0.9.3', 'a'.repeat(40), gradle), /ELK 修订/);
  assert.throws(() => elkSourceSpec('0.9.3', head, gradle.replace('alg.common', 'core')), /源码目录/);
});

test('核对 FFmpeg 的许可声明和 H.264、AAC 解码配置', () => {
  const text = `#define FFMPEG_LICENSE "LGPL version 2.1 or later"
#define CONFIG_GPL 0
#define CONFIG_NONFREE 0
#define CONFIG_VERSION3 0
`;
  const components = '#define CONFIG_H264_DECODER 1\n#define CONFIG_AAC_DECODER 1\n';
  checkFFmpegConfig(text, components);
  for (const name of ['GPL', 'NONFREE', 'VERSION3']) {
    assert.throws(() => checkFFmpegConfig(text.replace(`CONFIG_${name} 0`, `CONFIG_${name} 1`), components));
  }
  assert.throws(() => checkFFmpegConfig(text.replace('LGPL', 'GPL'), components));
  for (const codec of ['H264', 'AAC']) {
    assert.throws(() => checkFFmpegConfig(text, components.replace(`${codec}_DECODER 1`, `${codec}_DECODER 0`)), new RegExp(codec));
  }
});

test('对源码按相对路径提供校验值并阻止附带预编译工具', t => {
  const root = mkdtempSync(join(tmpdir(), 'code-oss-sources-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'source.js'), 'abc');
  assert.equal(checksums(root), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  source.js\n');
  writeFileSync(join(root, 'tool.jar'), 'test');
  assert.throws(() => checksums(root), /tool.jar/);
});
