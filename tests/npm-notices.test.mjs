import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { npmNotices } from '../scripts/notices/npm.mjs';

const terms = 'Copyright 2026 Example\nPermission is hereby granted to use and redistribute this package.';

function fixture(root, overrides = []) {
  writeFileSync(join(root, 'cglicenses.json'), '// 上游手工声明\n' + JSON.stringify(overrides));
  let counter = 0;
  return (name, files, version = '1.0.0', license = 'MIT') => {
    const dir = join(root, 'package-' + ++counter);
    mkdirSync(dir);
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version, license }));
    for (const [file, contents] of Object.entries(files)) writeFileSync(join(dir, file), contents);
    return dir;
  };
}

test('按名称和版本合并声明，保留完整的 TypeScript 许可、署名和第三方通知', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'npm-licenses-'));
  const pkg = fixture(dir.path, [{ name: 'typescript', prependLicenseText: ['Microsoft Corporation'] }]);
  const a = pkg('typescript', { 'LICENSE.txt': terms, 'ThirdPartyNoticeText.txt': '第三方署名' });
  const b = pkg('typescript', { 'LICENSE.txt': terms });
  const c = pkg('typescript', { 'LICENSE.txt': terms, 'ThirdPartyNoticeText.txt': '新版说明' }, '2.0.0');
  const result = await npmNotices(dir.path, [a, c, b, a]);
  assert.equal(result, await npmNotices(dir.path, [b, a, c]));
  assert.equal(result.match(/typescript 1\.0\.0 - MIT/g).length, 1);
  assert.match(result, /typescript 2\.0\.0 - MIT/);
  assert.match(result, /Microsoft Corporation[\s\S]*LICENSE\.txt[\s\S]*ThirdPartyNoticeText\.txt[\s\S]*第三方署名/);
  await assert.rejects(npmNotices(dir.path, [b]), /typescript.*ThirdPartyNoticeText/);
});

test('仅对匹配的组件及版本补全上游许可，已有原文无需联网', async t => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'npm-licenses-'));
  const url = 'https://raw.githubusercontent.com/example/package/main/LICENSE';
  const pkg = fixture(dir.path, [
    { name: 'pkg', version: '1.0.0', fullLicenseText: [terms, '第一版'] },
    { name: 'pkg', version: '2.0.0', licenseDetail: [terms, '第二版'] },
    { name: 'pkg', version: '3.0.0', fullLicenseTextUri: url },
    { name: 'absent', fullLicenseTextUri: url }
  ]);
  const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('意外请求'); });
  const result = await npmNotices(dir.path, [
    pkg('pkg', {}), pkg('pkg', {}, '2.0.0'),
    pkg('pkg', { 'LICENSE-MIT.txt': terms, 'LICENSE-CODE': terms + '\n代码',
      'NOTICE': '项目通知', 'AUTHORS': '原作者', 'license-update.mjs': '构建脚本' }, '3.0.0')
  ]);
  assert.match(result, /第一版[\s\S]*第二版[\s\S]*原作者[\s\S]*代码[\s\S]*项目通知/);
  assert.doesNotMatch(result, /构建脚本|absent|意外请求/);
  assert.equal(network.mock.callCount(), 0);
});

test('缺失正文的组件共用同一公开请求，超时可重试', async t => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'npm-licenses-'));
  const uri = 'https://raw.githubusercontent.com/example/package/main/LICENSE';
  const pkg = fixture(dir.path, ['a', 'b'].map(name => ({ name, fullLicenseTextUri: uri })));
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    assert.equal(String(url), uri);
    assert(signal instanceof AbortSignal);
    if (++attempts === 1) throw new DOMException('超时', 'TimeoutError');
    return new Response(terms);
  });
  const result = await npmNotices(dir.path, [pkg('a', {}), pkg('b', {})]);
  assert.equal(attempts, 2);
  assert.equal(result.split(terms).length - 1, 2);
});

test('没有正文、只有署名或受限组件都阻止打包', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'npm-licenses-'));
  const pkg = fixture(dir.path, [{ name: 'stub', prependLicenseText: ['Copyright 2026 Example'] }]);
  for (const files of [{}, { LICENSE: 'MIT' }, { NOTICE: terms }, { LICENSE: 'Copyright Example' },
    { LICENSE: 'Licensed under the MIT license. See https://example.com/LICENSE' }]) {
    await assert.rejects(npmNotices(dir.path, [pkg('stub', files)]), /stub@1\.0\.0.*许可正文/);
  }
  for (const name of ['@github/copilot', '@microsoft/copilot-sdk-win32-x64', '@vscode/copilot-api']) {
    await assert.rejects(npmNotices(dir.path, [pkg(name, { LICENSE: terms })]), /禁止分发/);
  }
  const restricted = pkg('@microsoft/component', { LICENSE: 'MICROSOFT SOFTWARE LICENSE TERMS\n' + terms });
  await assert.rejects(npmNotices(dir.path, [restricted]), /禁止分发/);
});

test('保留实际版本自带的许可和包作者，缺失时优先使用匹配版本的上游正文', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'npm-licenses-'));
  const pkg = fixture(dir.path, [
    { name: 'shared', version: '1.0.0', licenseDetail: [terms, '匹配的覆写'] },
    { name: 'shared', fullLicenseText: [terms, '通用覆写'] }
  ]);
  const older = pkg('shared', { LICENSE: 'Copyright Original' });
  const newer = pkg('shared', { LICENSE: terms + '\n随包正文' }, '2.0.0');
  writeFileSync(join(newer, 'package.json'), JSON.stringify({ name: 'shared', version: '2.0.0', author: { name: '示例作者' } }));
  const result = await npmNotices(dir.path, [newer, older]);
  assert.match(result, /匹配的覆写/);
  assert.match(result, /Copyright Original/);
  assert.match(result, /示例作者[\s\S]*随包正文/);
  assert.doesNotMatch(result, /通用覆写/);
});
