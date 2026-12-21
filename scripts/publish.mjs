import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { api, buildId, compare, gh, pages, releasePattern, summary, upstreamTag } from './upstream.mjs';

const windows = 'code-oss-win32-x64.zip';
const userSetup = 'code-oss-win32-x64-user-setup.exe';
const systemSetup = 'code-oss-win32-x64-system-setup.exe';
const server = 'code-oss-reh-linux-riscv64.tar.gz';
const sources = 'code-oss-sources.tar.gz';
const receipts = [
  [windows, 'windows.sha256'],
  [userSetup, 'windows-user.sha256'],
  [systemSetup, 'windows-system.sha256'],
  [server, 'server.sha256'],
  [sources, 'sources.sha256']
];
const files = [...receipts.map(([file]) => file), 'build-info.json'];

export function isLatest(tag, releases) {
  const [, version, revision] = tag.match(releasePattern);
  return !releases.some(r => {
    const other = r.tag_name.match(releasePattern);
    if (r.draft || r.prerelease || !other) return false;
    return compare(other[1], version) > 0 || (other[1] === version && Number(other[2]) > Number(revision));
  });
}

export function checkRun(run, repo) {
  assert.equal(run.path, '.github/workflows/build.yml');
  assert.equal(run.event, 'workflow_dispatch');
  assert.equal(run.head_repository.full_name, repo);
  assert.equal(run.head_branch, 'main');
  assert.equal(run.status, 'completed');
  assert.equal(run.conclusion, 'success');
}

export function checkInfo(info, run, repo) {
  checkRun(run, repo);
  assert.equal(info.repository, repo);
  assert.equal(info.downstream, run.head_sha);
  assert.match(info.tag, releasePattern);
  assert.equal(info.tag.match(releasePattern)[1], info.version);
  assert.equal(info.buildId, buildId(info.commit, info.tag));
  assert.ok([`${info.tag} · 验证`, `${info.tag} · 发布`].includes(run.display_title));
  assert.ok(Number.isFinite(Date.parse(info.availableAt)));
}

function digest(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function readJson(command, ...args) {
  return JSON.parse(execFileSync(command, args, { encoding: 'utf8' }));
}

export function checkReceipt(text, file, hash) {
  // Git Bash 默认标记二进制模式，Linux 默认标记文本模式。
  const receipt = /^([0-9a-f]{64}) [ *]([^\r\n]+)$/.exec(text.trimEnd());
  assert.ok(receipt && receipt[1] === hash && receipt[2] === file, `${file} 与验证包不一致`);
}

export function elapsed(availableAt, run, publishedAt) {
  const start = Date.parse(availableAt);
  const created = Math.max(start, Date.parse(run.created_at));
  const completed = Math.max(created, Date.parse(run.updated_at));
  const end = Date.parse(publishedAt);
  const hours = ms => (ms / 3600_000).toFixed(2);
  return {
    total: hours(end - start),
    overdue: end - start > 24 * 3600_000,
    detail: `本次构建触发前 ${hours(created - start)} 小时，排队、构建和测试 ${hours(completed - created)} 小时，验收到发布 ${hours(end - completed)} 小时。`
  };
}

export function verifyReceipts(directory = '.') {
  for (const [file, receipt] of receipts) {
    checkReceipt(readFileSync(join(directory, receipt), 'utf8'), file, digest(join(directory, file)));
  }
}

function verifyPackages(info) {
  verifyReceipts();
  const client = readJson('unzip', '-p', windows, 'resources/app/product.json');
  const remote = readJson('tar', '-xzOf', server, 'code-oss-reh-linux-riscv64/product.json');
  for (const product of [client, remote]) {
    assert.equal(product.commit, info.buildId);
    assert.equal(product.version, info.version);
    assert.equal(product.serverApplicationName, 'code-server-oss');
    assert.ok(!product.defaultChatAgent?.extensionId && !product.defaultChatAgent?.chatExtensionId);
    assert.equal(product.copilotVersions, undefined);
  }
  const sourceInfo = readJson('tar', '-xzOf', sources, 'code-oss-sources/sources.json');
  const app = readJson('unzip', '-p', windows, 'resources/app/package.json');
  assert.equal(sourceInfo.tag, info.tag);
  assert.equal(sourceInfo.commit, info.commit);
  assert.equal(sourceInfo.build, info.buildId);
  assert.equal(sourceInfo.ffmpeg.electron, app.nativeBuild.target);
  assert.equal(client.serverDownloadUrlTemplate,
    `https://github.com/${info.repository}/releases/download/${info.tag}/code-oss-reh-\${os}-\${arch}.tar.gz`);
  const manifest = readJson('tar', '-xzOf', server, 'code-oss-reh-linux-riscv64/package.json');
  assert.match(manifest.nativeBuild.target, /^\d+\.\d+\.\d+$/);
  return manifest.nativeBuild.target;
}

function publish() {
  const repo = process.env.GITHUB_REPOSITORY;
  const id = process.env.BUILD_RUN;
  assert.match(id, /^\d+$/);
  const run = api(`repos/${repo}/actions/runs/${id}`);
  const info = JSON.parse(readFileSync('build-info.json', 'utf8'));
  checkInfo(info, run, repo);
  assert.equal(upstreamTag(info.version), info.commit, '上游标签已变动');
  const runtime = verifyPackages(info);
  const { tag } = info;
  const releases = pages(`repos/${repo}/releases?per_page=100`).flat();
  const existing = releases.find(r => r.tag_name === tag);
  const marker = `<!-- code-oss build ${id} -->`;
  if (existing) {
    assert.ok(existing.body?.includes(marker), '同名发布来自其他构建，请提高修订号');
    if (!existing.draft) {
      summary(`[${tag}](${existing.html_url}) 已发布。`);
      return;
    }
  }
  const refs = api(`repos/${repo}/git/matching-refs/tags/${tag}`);
  const ref = refs.find(item => item.ref === `refs/tags/${tag}`);
  if (ref) assert.equal(ref.object.sha, info.downstream, '同名 Git 标签指向其他提交');

  const notes = [
    `基于 [Code - OSS ${info.version}](https://github.com/microsoft/vscode/commit/${info.commit}) 的非官方配套构建。`,
    'Windows x64 提供三种下载方式。',
    [
      `- 仅为当前用户安装 \`${userSetup}\`，无需管理员权限。`,
      `- 为所有用户安装 \`${systemSetup}\`，需要管理员权限。`,
      `- 下载 \`${windows}\`，解压后运行 \`Code - OSS.exe\`。`
    ].join('\n'),
    `选择主机后，Windows 默认通过本机 OpenSSH 和 SCP 自动传送并安装本版 Linux riscv64 服务端。`,
    `远端使用 Node.js ${runtime}，面向 RV64GC 和 glibc。默认扩展源为 Open VSX。`,
    `本发行版不含内置 Copilot 扩展、SDK 或 CLI。第三方许可见客户端的 \`resources/app/ThirdPartyNotices.txt\` 和服务端的 \`ThirdPartyNotices.txt\`。FFmpeg、jschardet、elkjs 和 fish 相关源码及说明见 \`${sources}\`。`,
    `已通过 [Windows 客户端和禁用 RVV 的 QEMU 测试](${run.html_url})。两端构建标识为 \`${info.buildId}\`。`,
    `${info.timeSource}为 ${info.availableAt}。下载包可用 \`SHA256SUMS\` 核验。`,
    marker
  ].join('\n\n');
  const sums = files.map(file => `${digest(file)}  ${file}\n`).join('');
  writeFileSync('SHA256SUMS', sums);
  const assets = [...files, 'SHA256SUMS'];

  // 所有文件在草稿内上传并复核，通过一次状态更新同时公开两端。
  const draft = existing ?? JSON.parse(gh('api', `repos/${repo}/releases`, '-X', 'POST',
    '-f', `tag_name=${tag}`, '-f', `target_commitish=${info.downstream}`, '-f', `name=Code - OSS ${tag}`,
    '-f', `body=${notes}`, '-F', 'draft=true'));
  assert.equal(draft.target_commitish, info.downstream);
  assert.equal(draft.draft, true);
  gh('release', 'upload', tag, ...assets, '--repo', repo, '--clobber');
  const path = `repos/${repo}/releases/${draft.id}`;
  const uploaded = api(path);
  assert.equal(uploaded.draft, true);
  assert.deepEqual(uploaded.assets.map(a => a.name).sort(), [...assets].sort());
  for (const asset of uploaded.assets) {
    assert.equal(asset.state, 'uploaded');
    assert.equal(asset.digest, `sha256:${digest(asset.name)}`);
  }
  const release = JSON.parse(gh('api', path, '-X', 'PATCH',
    '-F', 'draft=false', '-f', `make_latest=${isLatest(tag, releases)}`));
  assert.ok(!release.draft && release.published_at);
  const time = elapsed(info.availableAt, run, release.published_at);
  summary(`[${tag}](${release.html_url}) 于 ${release.published_at} 发布，距${info.timeSource} ${time.total} 小时。\n\n${time.detail}`);
  if (time.overdue) console.warn(`::warning::${tag} 已超过 24 小时目标。${time.detail}${run.html_url}`);
}

if (import.meta.main) {
  if (process.argv[2] === 'check') {
    const { BUILD_RUN, GITHUB_REPOSITORY } = process.env;
    assert.match(BUILD_RUN, /^\d+$/);
    checkRun(api(`repos/${GITHUB_REPOSITORY}/actions/runs/${BUILD_RUN}`), GITHUB_REPOSITORY);
  } else {
    process.chdir('dist');
    publish();
  }
}
