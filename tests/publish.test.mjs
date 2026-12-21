import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempDisposableSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkInfo, checkReceipt, elapsed, isLatest, verifyReceipts } from '../scripts/publish.mjs';

const repo = 'sudaoer/code-oss';
const run = {
  path: '.github/workflows/build.yml', event: 'workflow_dispatch', head_branch: 'main',
  head_repository: { full_name: repo }, status: 'completed', conclusion: 'success',
  head_sha: 'cd'.repeat(20), display_title: 'v1.151.1-r1 · 验证'
};
const info = {
  tag: 'v1.151.1-r1', version: '1.151.1', downstream: run.head_sha, repository: repo,
  commit: 'ab'.repeat(20), buildId: 'ab'.repeat(20), availableAt: '2026-12-19T06:35:07Z'
};

test('复核 Windows 与 Linux 的校验记录，拒绝换包和重命名', () => {
  const hash = 'da'.repeat(32);
  checkReceipt(`${hash} *client.zip\r\n`, 'client.zip', hash);
  checkReceipt(`${hash}  server.tar.gz\n`, 'server.tar.gz', hash);
  assert.throws(() => checkReceipt(`${hash} *client.zip`, 'client.zip', '00'.repeat(32)));
  assert.throws(() => checkReceipt(`${hash} *other.zip`, 'client.zip', hash));
});

test('发布需分别核对用户级和系统级安装包的测试回执', () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'code-oss-release-'));
  const write = (file, contents) => writeFileSync(join(dir.path, file), contents);
  const add = (file, receipt) => {
    write(file, file);
    write(receipt, `${createHash('sha256').update(file).digest('hex')} *${file}\r\n`);
  };
  add('code-oss-win32-x64.zip', 'windows.sha256');
  add('code-oss-win32-x64-user-setup.exe', 'windows-user.sha256');
  add('code-oss-win32-x64-system-setup.exe', 'windows-system.sha256');
  add('code-oss-reh-linux-riscv64.tar.gz', 'server.sha256');
  add('code-oss-sources.tar.gz', 'sources.sha256');
  verifyReceipts(dir.path);
  for (const target of ['user', 'system']) {
    const file = `code-oss-win32-x64-${target}-setup.exe`;
    write(file, '替换后的安装包');
    assert.throws(() => verifyReceipts(dir.path), /与验证包不一致/);
    const receipt = `windows-${target}.sha256`;
    unlinkSync(join(dir.path, receipt));
    assert.throws(() => verifyReceipts(dir.path), { code: 'ENOENT' });
    add(file, receipt);
  }
});

test('24 小时目标覆盖发现、排队、验证和发布', () => {
  const times = { created_at: '2026-12-20T05:35:07Z', updated_at: '2026-12-20T06:05:07Z' };
  assert.equal(elapsed(info.availableAt, times, '2026-12-20T06:35:07Z').overdue, false);
  const late = elapsed(info.availableAt, times, '2026-12-20T06:35:08Z');
  assert.equal(late.overdue, true);
  assert.match(late.detail, /触发前 23\.00 小时/);
});

test('补发旧版和旧修订不改变最新版指向', () => {
  const releases = [
    { tag_name: 'v1.151.1-r2' }, { tag_name: 'v1.153.0-r1', draft: true },
    { tag_name: 'v1.152.1-r1', prerelease: true }, { tag_name: 'other' }
  ];
  assert.equal(isLatest('v1.150.9-r7', releases), false);
  assert.equal(isLatest('v1.151.1-r1', releases), false);
  assert.equal(isLatest('v1.151.1-r10', releases), true);
  assert.equal(isLatest('v1.152.0-r1', releases), true);
});

test('校验发布来源、候选构建标识和版本', () => {
  checkInfo(info, run, repo);
  checkInfo(info, { ...run, display_title: 'v1.151.1-r1 · 发布' }, repo);
  for (const change of [
    { path: 'other.yml' }, { head_branch: 'dev' }, { event: 'pull_request' }, { head_sha: '00'.repeat(20) },
    { conclusion: 'failure' }, { status: 'queued' }, { head_repository: { full_name: 'other/code-oss' } }
  ]) assert.throws(() => checkInfo(info, { ...run, ...change }, repo));
  for (const change of [{ buildId: 'cd'.repeat(20) }, { version: '1.152.1' }, { availableAt: '无效' }]) {
    assert.throws(() => checkInfo({ ...info, ...change }, run, repo));
  }
});
