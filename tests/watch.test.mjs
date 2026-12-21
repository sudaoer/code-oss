import assert from 'node:assert/strict';
import test from 'node:test';
import { decide, missing } from '../scripts/watch.mjs';

const current = '1.151.1';
const done = {
  id: 123, display_title: 'v1.151.1-r1 · 发布', status: 'completed',
  conclusion: 'success', updated_at: '2026-12-19T07:00:00Z'
};
const now = Date.parse(done.updated_at);

test('多次漏检仍逐版调度，已发布的任一修订可满足对应版本', () => {
  const versions = [current, '1.151.2', '1.152.0', '1.152.1'];
  assert.deepEqual(missing(versions, [
    { tag_name: 'v1.151.1-r2' }, { tag_name: 'v1.151.2-r1', draft: true },
    { tag_name: 'v1.152.0-r1', prerelease: true }
  ]), versions.slice(1));
  assert.equal(decide('1.152.0', [done], [], false, now).dispatch, true);
});

test('仅重试指定的失败版本，进行中的验证不重复调度', () => {
  const failed = { ...done, conclusion: 'failure' };
  assert.equal(decide(current, [failed], [], false, now).blocked, true);
  assert.equal(decide(current, [failed], [], true, now).dispatch, true);
  const active = { ...done, status: 'in_progress' };
  assert.deepEqual(decide(current, [active, failed], [], true, now), { run: active });
});

test('构建与发布衔接期间等待，未发布的成功构建可补发', () => {
  const late = now + 15 * 60_000;
  assert.ok(!decide(current, [done], [], false, now).blocked);
  assert.equal(decide(current, [done], [], false, late).blocked, true);
  const releasing = { display_title: '发布构建 123', status: 'in_progress' };
  assert.deepEqual(decide(current, [done], [releasing], true, late), { run: releasing });
  const failed = { ...releasing, status: 'completed', conclusion: 'failure' };
  assert.equal(decide(current, [done], [failed], false, late).blocked, true);
  assert.deepEqual(decide(current, [done], [failed], true, late), { publishRun: done.id });
});
