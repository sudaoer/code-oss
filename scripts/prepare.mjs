import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { omitCopilot } from './omit-copilot.mjs';

const [root, version, tag, repository, role] = process.argv.slice(2);
const read = file => JSON.parse(readFileSync(join(root, file), 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(version) || read('package.json').version !== version ||
    !/^v\d+\.\d+\.\d+-r[1-9]\d*$/.test(tag) || !tag.startsWith(`v${version}-r`) ||
    !/^[\w.-]+\/[\w.-]+$/.test(repository)) {
  throw new Error('上游版本、发布标签或仓库名不匹配');
}

const product = read('product.json');
const native = role === 'native';
omitCopilot(root, product, native);
if (native) process.exit(0);
product.quality = 'stable';
product.serverDownloadUrlTemplate =
  `https://github.com/${repository}/releases/download/${tag}/code-oss-reh-\${os}-\${arch}.tar.gz`;
product.extensionsGallery = {
  serviceUrl: 'https://open-vsx.org/vscode/gallery',
  itemUrl: 'https://open-vsx.org/vscode/item',
  controlUrl: 'https://raw.githubusercontent.com/EclipseFdn/publish-extensions/refs/heads/master/extension-control/extensions.json'
};
product.extensionEnabledApiProposals ??= {};
product.extensionEnabledApiProposals['jeanp413.open-remote-ssh'] = ['resolvers', 'contribViewsRemote'];
const patches = ['builtin-extensions.patch', 'linux-riscv64.patch', 'open-vsx.patch'];
if (process.platform === 'win32') {
  patches.push('windows-client.patch', 'windows-setup.patch');
  product.win32DirName = product.win32NameVersion = product.nameShort;
  product.win32x64UserAppId = '{{9E39859C-B7DA-404E-AE9E-8A1EC1975C98}';
  product.win32x64AppId = '{{314E3CF8-E21A-4AA1-9ACA-FBC38428DA3C}';
  product.builtInExtensions.push({
    name: 'jeanp413.open-remote-ssh',
    version: '0.6.2',
    sha256: '0ef955eb76d553663be16e27a1814fa4eca5f9760cbc7c95874e485c7f336248',
    repo: 'https://github.com/jeanp413/open-remote-ssh',
    clientOnly: true
  });
}

execFileSync('git', ['apply', ...patches.map(name => join(import.meta.dirname, '../patches', name))],
  { cwd: root, stdio: 'inherit' });
writeFileSync(join(root, 'product.json'), JSON.stringify(product, null, '\t') + '\n');
