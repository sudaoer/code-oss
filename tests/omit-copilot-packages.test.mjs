import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parse, parseAllDocuments, stringify } from 'yaml';
import { omitCopilotPackages } from '../scripts/omit-copilot-packages.mjs';

const pnpm = { lockfileVersion: '9.0', importers: { '.': { packageManagerDependencies: { pnpm: '12.26.0' } } } };
const sdk = '@microsoft/copilot-sdk';
const api = '@vscode/copilot-api';
const app = { version: '1.0.0', specifier: '^1.0.0' };

function fixture(dir, extra = {}) {
  const manifest = {
    scripts: { compile: 'npm-run-all2 -lp compile-client compile-copilot', 'compile-copilot': 'pnpm -C extensions/copilot run compile' },
    copilotRuntimeVersion: '1.0.0',
    dependencies: { [sdk]: '^1.0.0', [api]: '^1.0.0' },
    optionalDependencies: { '@github/copilot': '^1.0.0' },
    devDependencies: { tool: '^1.0.0' }
  };
  const workspace = {
    packages: ['extensions/git', 'extensions/copilot', 'extensions/copilot/chat-lib'],
    minimumReleaseAgeExclude: ['@github/copilot*', '@microsoft/copilot-sdk*', '@vscode/*'],
    allowBuilds: { 'koffi@3.2.1': false, 'tool@1.0.0': true },
    overrides: { koffi: '3.2.1', shared: '2.0.0' }
  };
  const snapshots = {
    '@microsoft/copilot-sdk@1.0.0': { dependencies: { koffi: '3.2.1', shared: '2.0.0' },
      optionalDependencies: { '@microsoft/copilot-sdk-win32-x64': '1.0.0' } },
    '@microsoft/copilot-sdk-win32-x64@1.0.0': {},
    '@vscode/copilot-api@1.0.0': {},
    '@github/copilot@1.0.0': {},
    'koffi@3.2.1': { optionalDependencies: { '@koromix/koffi-linux-riscv64': '3.2.1' } },
    '@koromix/koffi-linux-riscv64@3.2.1': {},
    'tool@1.0.0': { dependencies: { sharedAlias: 'shared@2.0.0', ...extra } },
    'shared@2.0.0': {},
    'private@1.0.0': {},
    'git@1.0.0(shared@2.0.0)': { dependencies: { shared: '2.0.0' } }
  };
  const lock = {
    lockfileVersion: '9.0', overrides: workspace.overrides, pnpmfileChecksum: 'sha256-example',
    importers: {
      '.': { dependencies: { [sdk]: app, [api]: app }, optionalDependencies: { '@github/copilot': app }, devDependencies: { tool: app } },
      'extensions/copilot': { dependencies: { private: app } },
      'extensions/copilot/chat-lib': { dependencies: { [api]: app } },
      'extensions/git': { dependencies: { git: { ...app, version: '1.0.0(shared@2.0.0)' } } }
    },
    packages: Object.fromEntries(Object.keys(snapshots).map(id => [id.split('(')[0], { resolution: { integrity: id } }])),
    snapshots
  };
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest));
  writeFileSync(join(dir, 'pnpm-workspace.yaml'), stringify(workspace));
  writeFileSync(join(dir, 'pnpm-lock.yaml'), [pnpm, lock].map(doc => '---\n' + stringify(doc, { aliasDuplicateObjects: false })).join('\n'));
}

test('两端裁剪专用依赖，保留开发工具、普通扩展、共享包及原始锁定信息', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'code-oss-lock-'));
  const remote = join(tmp.path, 'remote');
  fixture(tmp.path);
  fixture(remote, { koffi: '3.2.1' });
  omitCopilotPackages(tmp.path);
  for (const dir of [tmp.path, remote]) {
    const read = name => readFileSync(join(dir, name), 'utf8');
    const pkg = JSON.parse(read('package.json'));
    const workspace = parse(read('pnpm-workspace.yaml'));
    const [manager, lock] = parseAllDocuments(read('pnpm-lock.yaml')).map(d => d.toJS());
    assert.deepEqual(manager, pnpm);
    assert.equal(lock.pnpmfileChecksum, 'sha256-example');
    assert.deepEqual(pkg.scripts, { compile: 'npm-run-all2 -lp compile-client' });
    assert.deepEqual(pkg.devDependencies, { tool: '^1.0.0' });
    assert.deepEqual(workspace.packages, ['extensions/git']);
    assert.deepEqual(workspace.minimumReleaseAgeExclude, ['@vscode/*']);
    assert.deepEqual(lock.overrides, workspace.overrides);
    assert.deepEqual(lock.importers['.'].devDependencies.tool, app);
    assert.equal(lock.packages['shared@2.0.0'].resolution.integrity, 'shared@2.0.0');
    assert.ok(lock.snapshots['git@1.0.0(shared@2.0.0)']);
    assert.equal(Boolean(lock.packages['koffi@3.2.1']), dir === remote);
    assert.equal('koffi@3.2.1' in workspace.allowBuilds, dir === remote);
    assert.equal('koffi' in lock.overrides, dir === remote);
    assert.equal(Boolean(lock.packages['@koromix/koffi-linux-riscv64@3.2.1']), dir === remote);
    assert.doesNotMatch(JSON.stringify({ pkg, workspace, lock }), /copilot|private@/i);
  }
});

test('其余组件仍然使用 Copilot 时，拒绝生成不完整的锁文件', () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), 'code-oss-lock-'));
  fixture(tmp.path, { [api]: '1.0.0' });
  assert.throws(() => omitCopilotPackages(tmp.path), /仍有其他上游组件依赖/);
});
