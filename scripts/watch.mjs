import { api, availability, gh, pages, releasePattern, stable, summary, tagName, upstreamTag, versions } from './upstream.mjs';

export function missing(versions, releases) {
  const published = new Set(releases
    .filter(r => !r.draft && !r.prerelease)
    .map(r => r.tag_name.match(releasePattern)?.[1]));
  return versions.filter(version => !published.has(version));
}

export function decide(version, builds, promotions, retry, now) {
  const title = tagName(version, '1') + ' · 发布';
  const build = builds.find(r => r.display_title === title);
  if (!build) return { dispatch: true };
  if (build.status !== 'completed') return { run: build };
  if (build.conclusion === 'success') {
    const promotion = promotions.find(r => r.display_title === `发布构建 ${build.id}`);
    if (promotion && promotion.status !== 'completed') return { run: promotion };
    if (!promotion && now - Date.parse(build.updated_at) < 10 * 60_000) {
      return { run: build, detail: '等待发布工作流' };
    }
    if (retry) return { publishRun: build.id };
    return { run: promotion ?? build, blocked: true, detail: '未完成发布，可从成功构建补发' };
  }
  return retry ? { dispatch: true } : { run: build, blocked: true, detail: '构建中断，可指定版本重试' };
}

function runs(repo, workflow) {
  return pages(`repos/${repo}/actions/workflows/${workflow}.yml/runs?branch=main&per_page=100`)
    .flatMap(page => page.workflow_runs);
}

function stage(repo, run) {
  const jobs = api(`repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`).jobs;
  return jobs.filter(j => ['failure', 'timed_out', 'cancelled'].includes(j.conclusion) || j.status === 'in_progress')
    .map(j => {
      const step = j.steps?.find(s => s.conclusion === 'failure' || s.status === 'in_progress');
      return `[${j.name}${step ? ' / ' + step.name : ''}](${j.html_url})`;
    }).join('、') || run.conclusion || run.status;
}

async function watch() {
  const { GITHUB_REPOSITORY: repo, RETRY_VERSION: requested } = process.env;
  const tracked = versions(await stable());
  if (requested && !tracked.includes(requested)) throw new Error('重试版本不在跟踪范围内');
  const pending = missing(tracked, pages(`repos/${repo}/releases?per_page=100`).flat());
  summary(`## 最新稳定版 ${tracked.at(-1)}，待发布 ${pending.length} 个版本\n`);
  if (!pending.length) return;
  const builds = runs(repo, 'build');
  const promotions = runs(repo, 'publish');
  const releases = api('repos/microsoft/vscode/releases?per_page=100');
  for (const version of pending) {
    try {
      const action = decide(version, builds, promotions, requested === version, Date.now());
      if (action.publishRun) {
        const result = gh('workflow', 'run', 'publish.yml', '--repo', repo, '--ref', 'main',
          '-f', `build_run=${action.publishRun}`);
        summary(`- ${version} 已提交补发，复用验证通过的构建 ${action.publishRun}。${result}`);
        continue;
      }
      if (action.dispatch) {
        upstreamTag(version);
        const result = gh('workflow', 'run', 'build.yml', '--repo', repo, '--ref', 'main',
          '-f', `version=${version}`, '-f', 'revision=1', '-f', 'publish=true');
        summary(`- ${version} 已提交配套构建。${result}`);
        continue;
      }
      const { run } = action;
      const { availableAt } = availability(version, releases, run.created_at);
      const overdue = Date.now() - Date.parse(availableAt) > 24 * 3600_000;
      const status = `${action.detail ?? '进行中'} · ${stage(repo, run)}`;
      summary(`- [${version}](${run.html_url}) ${overdue ? '**已超过 24 小时** ' : ''}${status}`);
      if (overdue || action.blocked) {
        console.error(`::error::${version} ${status} ${run.html_url}`);
        process.exitCode = 1;
      }
    } catch (error) {
      summary(`- ${version} 检查或调度失败，下一轮继续。${error.message}`);
      process.exitCode = 1;
    }
  }
}

if (import.meta.main) await watch();
