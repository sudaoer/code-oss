import assert from 'node:assert/strict';
import test from 'node:test';
import { availability, buildId, compare, tagName, versions } from '../scripts/upstream.mjs';

test('从首个稳定版开始保留每个补丁，按数字排序', () => {
  assert.deepEqual(versions(['1.152.0', '1.151.10', '1.151.2', '1.151.1', '1.151.1', '1.151.0', '1.153.0-insider']),
    ['1.151.1', '1.151.2', '1.151.10', '1.152.0']);
  assert(compare('1.200.1', '1.99.10') > 0);
  assert.throws(() => versions([]));
});

test('每次修订有独立的远端安装标识', () => {
  const source = 'ab'.repeat(20);
  assert.equal(buildId(source, tagName('1.151.1', '1')), source);
  const second = buildId(source, 'v1.151.1-r2');
  assert.match(second, /^[0-9a-f]{40}$/);
  assert.notEqual(second, source);
  assert.equal(second, buildId(source, 'v1.151.1-r2'));
  assert.throws(() => tagName('main', '1'));
  assert.throws(() => tagName('1.151.1', '0'));
  assert.throws(() => tagName('1.151.1', '1\nx'));
});

test('发布时间独立于本次检查时间，缺少上游公告时标明依据', () => {
  const releases = [{ tag_name: '1.151.1', published_at: '2026-12-19T06:35:07Z' }];
  const checkedAt = '2026-12-21T03:01:00Z';
  assert.equal(availability('1.151.1', releases, checkedAt).availableAt, releases[0].published_at);
  assert.equal(availability('1.151.2', releases, checkedAt).availableAt, checkedAt);
});
