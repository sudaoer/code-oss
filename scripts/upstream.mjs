import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';

export const firstVersion = '1.151.1';
export const versionPattern = /^\d+\.\d+\.\d+$/;
export const releasePattern = /^v(\d+\.\d+\.\d+)-r([1-9]\d*)$/;

export function gh(...args) {
  return execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).trim();
}

export function api(path) {
  return JSON.parse(gh('api', path));
}

export function pages(path) {
  return JSON.parse(gh('api', '--paginate', '--slurp', path));
}

export function summary(line) {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + '\n');
}

export function compare(a, b) {
  const right = b.split('.').map(Number);
  for (const [index, value] of a.split('.').entries()) {
    const diff = Number(value) - right[index];
    if (diff) return diff;
  }
  return 0;
}

export function versions(list) {
  const result = [...new Set(list.filter(v => versionPattern.test(v) && compare(v, firstVersion) >= 0))];
  if (!result.length) throw new Error('官方列表未返回可构建的稳定版本');
  return result.sort(compare);
}

export async function stable() {
  const response = await fetch('https://update.code.visualstudio.com/api/releases/stable', {
    signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) throw new Error(`读取官方稳定版列表失败，HTTP ${response.status}`);
  return versions(await response.json());
}

export function tagName(version, revision) {
  if (!versionPattern.test(version) || !/^[1-9]\d{0,5}$/.test(revision)) {
    throw new Error('版本号应为 X.Y.Z，修订号应为正整数');
  }
  return `v${version}-r${revision}`;
}

export function buildId(commit, tag) {
  if (!/^[0-9a-f]{40}$/.test(commit) || !releasePattern.test(tag)) throw new Error('无效的构建来源');
  // 同一上游版本重新发行时，SSH 扩展需要独立的远端安装目录。
  return tag.endsWith('-r1') ? commit : createHash('sha256').update(`${commit}/${tag}`).digest('hex').slice(0, 40);
}

export function upstreamTag(version) {
  const repo = 'repos/microsoft/vscode';
  let { object } = api(`${repo}/git/ref/tags/${version}`);
  if (object.type === 'tag') ({ object } = api(`${repo}/git/tags/${object.sha}`));
  if (object.type !== 'commit' || !/^[0-9a-f]{40}$/.test(object.sha)) throw new Error('无法解析上游源码提交');
  return object.sha;
}

export function availability(version, releases, checkedAt) {
  const release = releases.find(r => !r.draft && !r.prerelease && r.tag_name === version);
  return release?.published_at
    ? { availableAt: release.published_at, timeSource: '上游 GitHub Release 发布时间' }
    : { availableAt: checkedAt, timeSource: '首次检查到稳定版和源码标签的时间' };
}

export async function resolve(version, revision, repository, downstream) {
  const tag = tagName(version, revision);
  if (!(await stable()).includes(version)) throw new Error(`${version} 不在官方稳定版列表中`);
  const commit = upstreamTag(version);
  const checkedAt = new Date().toISOString();
  const releases = api('repos/microsoft/vscode/releases?per_page=100');
  return {
    version, tag, repository, downstream, commit, buildId: buildId(commit, tag),
    ...availability(version, releases, checkedAt), checkedAt
  };
}

if (import.meta.main) {
  const { VERSION, REVISION, GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_OUTPUT } = process.env;
  const info = await resolve(VERSION, REVISION, GITHUB_REPOSITORY, GITHUB_SHA);
  mkdirSync('dist', { recursive: true });
  writeFileSync('dist/build-info.json', JSON.stringify(info, null, 2) + '\n');
  for (const key of ['version', 'commit', 'tag', 'buildId']) {
    if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `${key}=${info[key]}\n`);
  }
  summary(`## ${info.tag}\n\n[上游源码](https://github.com/microsoft/vscode/commit/${info.commit}) · 构建标识 \`${info.buildId}\`\n\n${info.timeSource}为 ${info.availableAt}。`);
}
