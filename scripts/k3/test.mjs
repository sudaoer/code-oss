import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const [host = 'k3', mode] = process.argv.slice(2);
assert.match(host, /^[a-z0-9][a-z0-9._-]*$/, '请使用小写 SSH 主机别名');
assert.ok(!mode || ['--published', '--upgrade'].includes(mode), '用法：node scripts/k3/test.mjs [k3] [--published | --upgrade]');
const root = resolve(import.meta.dirname, '../..');
const work = join(root, '.work');
mkdirSync(work, { recursive: true });
const temp = mkdtempSync(join(work, 'k3-'));
const ssh = ['-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=15'];
const run = promisify(execFile);
const options = { windowsHide: true, timeout: 180_000 };
const profile = join(temp, 'profile');
const extensions = join(temp, 'extensions');
const args = [`--user-data-dir=${profile}`, `--extensions-dir=${extensions}`, '--disable-telemetry', '--disable-updates'];

// 将本机的候选包映射到远端环回端口，走扩展自身的下载和安装流程。
let tunnel, server, downloads = 0;
async function serveCandidate(template, archive) {
  downloads = 0;
  const size = statSync(archive).size;
  const endpoint = template.replace('https://github.com', '');
  const expected = endpoint.replace('${os}', 'linux').replace('${arch}', 'riscv64');
  server = createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== expected) return res.writeHead(404).end();
    downloads++;
    res.writeHead(200, { 'Content-Length': size });
    createReadStream(archive).pipe(res);
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  const forward = `127.0.0.1:0:127.0.0.1:${server.address().port}`;
  tunnel = spawn('ssh.exe', [...ssh, '-o', 'ExitOnForwardFailure=yes', '-N', '-R', forward, host], { windowsHide: true });
  const port = await new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(new Error('等待 SSH 反向转发超时')), 30_000);
    let log = '';
    tunnel.stderr.on('data', chunk => {
      log += chunk;
      const match = log.match(/Allocated port (\d+)/);
      if (match) {
        clearTimeout(timer);
        ok(match[1]);
      }
    });
    tunnel.once('error', fail);
    tunnel.once('exit', () => {
      clearTimeout(timer);
      fail(new Error(`SSH 转发已中断 ${log}`));
    });
  });
  return `http://127.0.0.1:${port}${endpoint}`;
}

function stopDownload() {
  tunnel?.kill();
  server?.close();
  tunnel = server = undefined;
}

async function check(client, remote, phase) {
  console.log(`正在验证 ${phase}`);
  const probe = join(import.meta.dirname, 'probe');
  const result = join(temp, `${phase}.json`);
  const { stderr } = await run(client, [...args,
    '--new-window', '--skip-welcome', '--skip-release-notes', '--skip-add-to-recently-opened',
    '--disable-workspace-trust', `--remote=ssh-remote+${host}`,
    '--use-inmemory-secretstorage', '--enable-proposed-api=code-oss.k3-check',
    `--extensionDevelopmentPath=${probe}`, `--extensionTestsPath=${join(probe, 'test.cjs')}`,
    `--folder-uri=vscode-remote://ssh-remote+${host}${remote}/workspace`
  ], {
    ...options, env: { ...process.env, K3_RESULT: result, K3_REMOTE: remote, K3_PHASE: phase }
  });
  assert.ok(existsSync(result), stderr || '没有收到测试扩展的结果');
  const report = JSON.parse(readFileSync(result, 'utf8'));
  assert.equal(report.phase, phase);
  console.log(report);
}

function cleanRemote(remote) {
  execFileSync('ssh.exe', [...ssh, host, 'bash', '-s', '--', remote], {
    ...options, input: `set -eu
[[ $1 =~ ^/tmp/code-oss-k3\\.[a-zA-Z0-9]{12}$ && $(realpath "$1") == "$1" ]]
for file in /proc/[0-9]*/exe; do
  if [[ $(readlink "$file") == "$1"/server/bin/*/node ]]; then
    pid=\${file#/proc/}
    kill "\${pid%/exe}" 2>/dev/null || true
  fi
done
rm -rf -- "$1"
`
  });
}

async function unpack(name) {
  const dist = join(root, 'dist', name);
  const dir = join(temp, name || 'current');
  mkdirSync(dir);
  await run('tar.exe', ['-xf', join(dist, 'code-oss-win32-x64.zip'), '-C', dir], options);
  const client = join(dir, 'Code - OSS.exe');
  const app = join(dir, 'resources/app');
  const product = JSON.parse(readFileSync(join(app, 'product.json'), 'utf8'));
  assert.match(product.commit, /^[a-f0-9]{40}$/);
  if (!name && process.env.BUILD_SOURCEVERSION) assert.equal(product.commit, process.env.BUILD_SOURCEVERSION);
  assert.match(product.serverDownloadUrlTemplate, /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/download\/v\d+\.\d+\.\d+-r\d+\/code-oss-reh-\$\{os\}-\$\{arch\}\.tar\.gz$/);
  assert.equal(product.extensionsGallery.serviceUrl, 'https://open-vsx.org/vscode/gallery');
  console.log(product.version, product.commit);
  return { client, app, product, archive: join(dist, 'code-oss-reh-linux-riscv64.tar.gz') };
}

let remote;
try {
  console.log(`临时验收目录 ${temp}`);
  const current = await unpack('');
  const previous = mode === '--upgrade' ? await unpack('previous') : undefined;
  if (previous) assert.notEqual(previous.product.commit, current.product.commit);
  await run('tar.exe', ['-a', '-cf', join(temp, 'check.zip'), '-C', join(import.meta.dirname, 'vsix'), 'extension'], options);
  renameSync(join(temp, 'check.zip'), join(temp, 'check.vsix'));
  const { stdout } = await run('ssh.exe', [...ssh, host,
    'test "$(uname -m)" = riscv64 && mktemp -d /tmp/code-oss-k3.XXXXXXXXXXXX'], options);
  assert.match(stdout.trim(), /^\/tmp\/code-oss-k3\.[A-Za-z0-9]{12}$/);
  remote = stdout.trim();
  await run('ssh.exe', [...ssh, host, 'mkdir', `${remote}/workspace`], options);
  const settings = {
    'remote.SSH.serverInstallPath': { [host]: `${remote}/server` },
    'remote.SSH.verifyUnknownHosts': 'reject',
    'remote.SSH.enableAgentForwarding': false,
    'extensions.autoUpdate': false,
    'terminal.integrated.enablePersistentSessions': false,
    'window.restoreWindows': 'none'
  };
  mkdirSync(join(profile, 'User'), { recursive: true });
  const connect = async ({ client, product, archive }, phase) => {
    if (mode !== '--published') {
      settings['remote.SSH.serverDownloadUrlTemplate'] = await serveCandidate(product.serverDownloadUrlTemplate, archive);
    }
    writeFileSync(join(profile, 'User/settings.json'), JSON.stringify(settings));
    await check(client, remote, phase);
    stopDownload();
    if (mode !== '--published') assert.ok(downloads > 0, '首次连接未下载候选包');
    const installed = await run('ssh.exe', [...ssh, host, 'cat', `${remote}/server/bin/${product.commit}/product.json`], options);
    assert.equal(JSON.parse(installed.stdout).commit, product.commit);
  };
  await connect(previous ?? current, '首次连接');
  if (previous) await connect(current, '升级');
  await check(current.client, remote, '重连');
  if (previous) await check(previous.client, remote, '回退');
  const { client, app } = current;
  const install = 'GitHub.github-vscode-theme@6.7.0';
  const cli = [join(app, 'out/cli.js'), ...args];
  const cliOptions = { ...options, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } };
  await run(client, [...cli, '--install-extension', install], cliOptions);
  const list = await run(client, [...cli, '--list-extensions', '--show-versions'], cliOptions);
  assert.ok(list.stdout.toLowerCase().split(/\r?\n/).includes(install.toLowerCase()), 'Open VSX 安装结果不匹配');
  console.log(`已通过 Open VSX 安装 ${install}`);
} finally {
  stopDownload();
  if (remote) cleanRemote(remote);
}
if (realpathSync(temp).startsWith(join(realpathSync(work), 'k3-'))) {
  rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
}
