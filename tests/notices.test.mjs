import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { bundledDirectories, installedDirectories } from '../scripts/notices.mjs';

test('内联声明按成品区分平台，包含扩展媒体，忽略未随包的构建输出', () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'oss-bundles-'));
  const root = realpathSync(temp.path);
  const logs = join(root, 'records');
  const main = 'node_modules/minimist';
  const media = 'node_modules/.pnpm/mermaid@1/node_modules/mermaid';
  const app = join(root, 'app');
  for (const dir of ['app/out', 'app/extensions/sample', 'records', main, media]) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  writeFileSync(join(app, 'out/cli.js'), '');
  writeFileSync(join(app, 'extensions/sample/webview.js'), '');
  const log = join(logs, 'worker.jsonl');
  writeFileSync(log, JSON.stringify(['.build/extensions/sample/webview.js', media]));
  assert.throws(() => bundledDirectories(root, app, logs), /缺少 out/);
  for (const folder of ['out-vscode-min', 'out-vscode-reh-min']) {
    writeFileSync(log, [
      [folder + '/cli.js', main],
      ['extensions/other/extension.js', 'node_modules/other'],
      ['extensions/sample/webview.js', media, main]
    ].map(row => JSON.stringify(row)).join('\n'));
    assert.deepEqual(bundledDirectories(root, app, logs), new Set([join(root, main), join(root, media)]));
  }
});

test('原生依赖扫描保留嵌套版本及作用域，跳过 pnpm 元数据', () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'oss-modules-'));
  const packages = ['one', '@scope/two', '@scope/two/node_modules/one'];
  const paths = packages.map(name => join(temp.path, 'node_modules', name));
  for (const path of [...paths, join(temp.path, 'node_modules/.bin')]) mkdirSync(path, { recursive: true });
  assert.deepEqual(installedDirectories(temp.path).sort(), paths.sort());
});
