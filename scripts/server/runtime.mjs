import { strict as assert } from 'node:assert';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
const version = readFileSync(process.argv[3], 'utf8').trim();
assert.match(version, /^\d+\.\d+\.\d+$/);

// 上游在打包时也会把 package.json 内联到三个 Node.js 入口。
const file = join(root, 'package.json');
const manifest = JSON.parse(readFileSync(file, 'utf8'));
if (manifest.nativeBuild.target !== version) {
  const original = JSON.stringify(manifest.nativeBuild);
  manifest.nativeBuild.target = version;
  const actual = JSON.stringify(manifest.nativeBuild);
  for (const entry of ['server-main.js', 'server-cli.js', 'bootstrap-fork.js']) {
    const path = join(root, 'out', entry);
    const source = readFileSync(path, 'utf8');
    assert(source.includes(original), `未找到内联的 Node.js 构建参数 ${entry}`);
    writeFileSync(path, source.replace(original, actual));
  }
  writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n');
}

// Node.js 24.23.0 在 RISC-V 下使用 Undici 的标量 HTTP 解析器。
if (version === '24.23.0') {
  for (const entry of ['code-server-oss', 'remote-cli/code-oss']) {
    const path = join(root, 'bin', entry);
    const source = readFileSync(path, 'utf8');
    assert(source.startsWith('#!'), `无效的启动脚本 ${entry}`);
    writeFileSync(path, source.replace('\n', '\nexport UNDICI_NO_WASM_SIMD=1\n'));
  }
}
