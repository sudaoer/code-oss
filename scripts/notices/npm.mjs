import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const text = file => readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replaceAll('\r\n', '\n').trim();
const separator = '-'.repeat(57);
const licenseFile = /^(?:licen[cs]e|copying)(?:[._-](?:apache[\d.-]*|bsd[\w.-]*|mit|isc|mpl[\d.-]*|code|cc0|lesser))?(?:\.(?:txt|md|rst|markdown))?$/i;
const noticeFile = /^(?:third[-_ ]?party[-_ ]?notices?(?:text)?|notices?|copyright(?:notice)?|authors?|contributors?|patents?|credits?)(?:\.(?:md|txt|rst))?$/i;
const prohibited = /^(?:@(?:microsoft|github|vscode)\/copilot(?:[-.]|$)|(?:github\.)?copilot(?:-|$)|@microsoft\/oneauth(?:-|$))/i;
const proprietary = /Microsoft (?:pre-release )?Software License Terms|Microsoft (?:Visual Studio|VS) Code License Terms|The use with Code-OSS is allowed for development purposes only|^\s*(?:UNLICENSED|PROPRIETARY)\s*$/im;

// 这两个 npm 归档仅标明 MIT。各自的上游在同一版本补入了许可文件。
const sources = {
  'format@0.2.2': 'https://raw.githubusercontent.com/samsonjs/format/91b6bd78af9b061c90010b86d83caa051edeb1ea/License.md',
  'load-yaml-file@0.2.0': 'https://raw.githubusercontent.com/LinusU/load-yaml-file/c4e5e906567e68d7dbb282ba45300af39767377c/LICENSE'
};

function hasTerms(body) {
  return body.length >= 40 && !/^\s*(?:<!doctype|<html|https?:\/\/\S+$)/i.test(body)
    && /permission|redistribut|warranty|granted|public domain|you may/i.test(body);
}

async function download(uri) {
  const url = new URL(uri);
  assert(url.origin === 'https://raw.githubusercontent.com' && !url.username && !url.password,
    `许可地址不是公开的 GitHub 原件 ${uri}`);
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(15000), redirect: 'error' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = (await response.text()).replaceAll('\r\n', '\n').trim();
      assert(hasTerms(body), '下载结果缺少许可正文');
      return body;
    } catch (error) {
      if (attempt === 3) throw new Error(`读取许可失败 ${uri}，${error.message}`, { cause: error });
      await delay(250 * attempt);
    }
  }
}

function readPackages(directories) {
  const items = new Map();
  for (const dir of new Set(directories)) {
    const pkg = JSON.parse(text(join(dir, 'package.json')));
    const { name, version } = pkg;
    assert(name && version, `npm 组件缺少名称或版本 ${dir}`);
    const id = `${name.toLowerCase()}@${version}`;
    const license = [pkg.license ?? pkg.licenses ?? []].flat()
      .map(value => typeof value === 'string' ? value : value.type).filter(Boolean).join(' OR ');
    assert(!prohibited.test(name) && !proprietary.test(license), `禁止分发的 npm 组件 ${id}`);
    const item = items.get(id) ?? { name, version, license, licenses: new Map(), notices: new Map() };
    item.author ??= typeof pkg.author === 'string' ? pkg.author : pkg.author?.name;
    items.set(id, item);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const file = entry.name;
      const files = licenseFile.test(file) ? item.licenses : noticeFile.test(file) ? item.notices : null;
      if (!files) continue;
      const body = text(join(dir, file));
      if (files === item.licenses) assert(!proprietary.test(body), `禁止分发的许可 ${id}/${file}`);
      if (body) files.set(body, file);
    }
    // noVNC 根目录只列许可适用范围，完整条款存放在子目录。
    if (name === '@novnc/novnc') {
      const mpl = 'docs/LICENSE.MPL-2.0';
      if (existsSync(join(dir, mpl))) item.licenses.set(text(join(dir, mpl)), mpl);
      for (const file of ['docs/LICENSE.BSD-2-Clause', 'docs/LICENSE.BSD-3-Clause', 'docs/LICENSE.OFL-1.1', 'vendor/pako/LICENSE']) {
        if (existsSync(join(dir, file))) item.notices.set(text(join(dir, file)), file);
      }
    }
    if (id === 'format@0.2.2') {
      for (const file of ['format.js', 'Readme.md']) {
        if (!existsSync(join(dir, file))) continue;
        const credit = text(join(dir, file)).match(/Copyright 2010 - 201[34] Sami Samhuri[^\n]+/i)?.[0];
        if (credit) item.notices.set(credit, file);
      }
    }
  }
  return items;
}

export async function npmNotices(root, directories) {
  // cglicenses.json 带有行注释，同时允许字符串中的 URL。
  const config = text(join(root, 'cglicenses.json')).replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*/g,
    token => token.startsWith('//') ? '' : token);
  const overrides = JSON.parse(config);
  const packages = readPackages(directories);
  const requests = new Map();
  const sections = await Promise.all([...packages.keys()].sort().map(async id => {
    const { name, version, license, author, licenses, notices } = packages.get(id);
    if (name === 'typescript') {
      assert([...licenses.values()].includes('LICENSE.txt') && [...notices.values()].includes('ThirdPartyNoticeText.txt'),
        `${id} 需要 LICENSE.txt 和 ThirdPartyNoticeText.txt`);
    }
    const matches = overrides.filter(rule => rule.name.toLowerCase() === name.toLowerCase()
      && (!rule.version || rule.version === version));
    const prefix = [...new Set(matches.map(rule => rule.prependLicenseText?.join('\n')).filter(Boolean))];
    const details = [...licenses];
    // 无版本限制的覆写有时仍指向旧许可。优先采用实际版本随附的正文。
    if (!details.some(([body]) => hasTerms(body))) {
      const rules = matches.filter(r => r.fullLicenseText?.length || r.licenseDetail?.length || r.fullLicenseTextUri);
      const rule = rules.findLast(r => r.version) ?? rules.at(-1);
      const inline = rule?.fullLicenseText?.length ? rule.fullLicenseText : rule?.licenseDetail;
      const uri = rule?.fullLicenseTextUri ?? sources[id];
      if (inline?.length) {
        details.push([inline.join('\n'), 'cglicenses.json']);
      } else if (uri) {
        if (!requests.has(uri)) requests.set(uri, download(uri));
        details.push([await requests.get(uri), uri]);
      }
    }
    assert(details.some(([body]) => hasTerms(body)) && details.every(([body]) => !proprietary.test(body)),
      `${id} 缺少可分发的许可正文`);
    const header = [separator, '', `${name} ${version}${license ? ' - ' + license : ''}`,
      `https://www.npmjs.com/package/${name}/v/${version}`];
    const bodies = [...details, ...notices].sort((a, b) => a[1].localeCompare(b[1], 'en') || a[0].localeCompare(b[0], 'en'));
    if (author && !bodies.some(([body]) => body.includes(author))) header.push(`作者（package.json） ${author}`);
    return [header.join('\n'), prefix.join('\n'), ...bodies.map(([body, file]) => `${file}\n\n${body}`)]
      .filter(Boolean).join('\n\n');
  }));
  return sections.join('\n\n');
}
