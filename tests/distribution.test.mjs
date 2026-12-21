import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

const license = readFileSync('LICENSE', 'utf8');

function asar(files, payload = '') {
  const json = Buffer.from(JSON.stringify({ files }));
  const header = Buffer.alloc(16 + Math.ceil(json.length / 4) * 4);
  header.writeUInt32LE(4);
  header.writeUInt32LE(header.length - 8, 4);
  header.writeUInt32LE(header.length - 12, 8);
  header.writeUInt32LE(json.length, 12);
  json.copy(header, 16);
  return Buffer.concat([header, Buffer.from(payload)]);
}

function fixture(root, stage) {
  const write = (relative, contents = '') => {
    const file = join(root, relative);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, contents);
  };
  if (stage === 'windows') {
    write('resources/app/product.json', '{"defaultChatAgent":{"extensionId":"","chatExtensionId":"","provider":{"default":{"id":"github"}}}}');
    write('resources/app/node_modules.asar', asar({}));
    write('LICENSE');
    write('LICENSES.chromium.html');
  }
  if (stage === 'windows' || stage === 'reh') {
    const prefix = stage === 'windows' ? 'resources/app/' : '';
    write(prefix + 'LICENSE.txt', 'MIT License');
    write(prefix + 'ThirdPartyNotices.txt', license + 'ThirdPartyNoticeText.txt spdlog original ripgrep jschardet elkjs ' +
      'Open Remote - SSH ffmpeg.dll /releases/download/v1.151.1-r3/code-oss-sources.tar.gz');
    if (stage === 'reh') write('LICENSE.node.txt');
  }
  if (stage === 'server' || stage === 'reh') {
    write('product.json', '{}');
    write('out/server-main.js');
  }
  if (stage === 'native' || stage === 'reh') {
    write('node');
    write('node_modules/ok/package.json', '{}');
  }
  const check = (...patterns) => {
    const result = spawnSync(process.execPath, ['scripts/verify-distribution.mjs', stage, root], {
      encoding: 'utf8', env: { ...process.env, RELEASE_TAG: 'v1.151.1-r3' }
    });
    assert.equal(result.status, patterns.length ? 1 : 0, result.stderr);
    for (const pattern of patterns) assert.match(result.stderr, pattern);
  };
  return { write, check };
}

test('检查发行文件时允许通用 API、外部安装的扩展和第三方声明', () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'code-oss-distribution-'));
  const { write, check } = fixture(dir.path, 'windows');
  write('resources/app/out/main.js', 'const userExtension = "GitHub.copilot-chat";');
  write('resources/app/out/nls.messages.json', '["GitHub Copilot", "chat.disableAIFeatures"]');
  write('resources/app/licenses/metadata.json', '["@microsoft/copilot-sdk"]');
  write('resources/app/extensions/microsoft-authentication/dist/msalruntime.dll');
  write('resources/app/node_modules/@vscode/sandbox-runtime/vendor/seccomp-src/apply-seccomp.c');
  write('data/extensions/github.copilot-chat-1.0.0/package.json', '{"name":"@vscode/copilot-api"}');
  check();
  write('resources/app/node-compile-cache/main/v24/cache', '@microsoft/copilot-sdk');
  write('resources/app/out/vs/platform/agentHost/node/copilot/extensionHost/agentHostExtensionApi.js');
  write('bin/copilot-shim/copilot');
  write('resources/app/extensions/renamed/package.json', '{"name":"copilot-chat","publisher":"GitHub"}');
  check(/node-compile-cache/, /宿主入口/, /启动命令/, /扩展清单/);
});

test('完整分发包检查本发行版许可和对应修订的源码地址', () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'code-oss-notice-'));
  const { write, check } = fixture(dir.path, 'reh');
  const notices = readFileSync(join(dir.path, 'ThirdPartyNotices.txt'), 'utf8');
  write('ThirdPartyNotices.txt', notices.replace(license, ''));
  check(/缺少本发行版的 MIT 许可/);
  write('ThirdPartyNotices.txt', notices.replace('v1.151.1-r3', 'v1.151.1-r2'));
  check(/第三方声明缺少.*v1.151.1-r3/);
});

test('Windows 检查 ASAR 目录和数据区，并独立读取外置文件', () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'code-oss-asar-'));
  const { write, check } = fixture(dir.path, 'windows');
  const file = 'resources/app/node_modules.asar';
  const code = 'const text = "_buildAgentTaskURL _prepareContentExclusionUrl"';
  const native = Buffer.from('MicrosoftAuthClientCore.dll', 'utf16le');
  const index = {
    'tool.js': { offset: '3', size: code.length },
    'module.node': { size: native.length, unpacked: true },
    '@vscode': { files: { 'sandbox-runtime': { files: { vendor: { files: {
      seccomp: { files: { x64: { files: { 'apply-seccomp': { offset: '0', size: 3 } } } } }
    } } } } } }
  };
  write(file, asar(index, 'abc' + code));
  write(file + '.unpacked/module.node', native);
  check(/内联 Copilot API.*\.asar\/tool\.js/, /seccomp.*\.asar\//, /MicrosoftAuthClientCore\.dll.*\.asar\.unpacked/);
  write(file, asar({ '@vscode': { files: { 'copilot-api': { files: {} } } } }));
  check(/运行依赖.*\.asar\/@vscode\/copilot-api/);
  write(file, asar({ 'bundle.js': { offset: '0', size: 9 } }, 'short'));
  check(/ASAR 条目越界/);
  write(file, 'invalid');
  check(/无法解析 ASAR/);
});

test('服务端拒绝内置扩展、默认配置、内联 CAPI 及启动入口', () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'code-oss-server-'));
  const { write, check } = fixture(dir.path, 'server');
  check();
  write('product.json', '{"defaultChatAgent":{"extensionId":"GitHub.copilot"}}');
  write('extensions/copilot/dist/extension.js', 'The use with Code-OSS is allowed for development purposes only');
  write('bin/remote-cli/copilot');
  check(/默认产品配置/, /内置 Copilot 扩展/, /内联 Copilot API/, /启动命令/);
});

test('原生依赖和完整 REH 检查 SDK、OneAuth 及重命名的依赖清单', () => {
  for (const stage of ['native', 'reh']) {
    using dir = mkdtempDisposableSync(join(tmpdir(), 'code-oss-reh-'));
    const { write, check } = fixture(dir.path, stage);
    check();
    write('node_modules/@microsoft/copilot-sdk-win32-x64/prebuilds/win32-x64/MicrosoftAuthClientCore.dll');
    write('node_modules/other/package.json', '{"dependencies":{"@github/copilot":"1.0.0"}}');
    write('node_modules/other/main.mjs', 'import "@vscode/copilot-api"');
    write('node_modules/other/other.cjs', 'require("@github/copilot-sdk")');
    write('node_modules/other/cli.js', 'require("@github/copilot-win32-x64")');
    check(/运行依赖清单/, /OneAuth/, /@vscode\/copilot-api/, /@github\/copilot-sdk/, /Copilot CLI 依赖/);
  }
});
