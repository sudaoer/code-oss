import { strict as assert } from 'node:assert';
import {
  accessSync, closeSync, constants, openSync, readFileSync, readSync,
  readdirSync, readlinkSync, realpathSync
} from 'node:fs';
import { isAbsolute, join, sep } from 'node:path';

const root = realpathSync(process.argv[2]);
const product = JSON.parse(readFileSync(join(root, 'product.json'), 'utf8'));
assert.match(process.argv[3], /^[0-9a-f]{40}$/);
assert.equal(product.commit, process.argv[3], '服务端构建标识不匹配');
assert.equal(product.serverApplicationName, 'code-server-oss');

const executables = [join(root, 'node'), join(root, 'node_modules/@vscode/ripgrep-universal/bin/linux-riscv64/rg')];
for (const file of [join(root, 'bin/code-server-oss'), ...executables]) {
  accessSync(file, constants.X_OK);
}
for (const file of ['out/server-main.js', 'out/bootstrap-fork.js', 'extensions/git/package.json']) {
  accessSync(join(root, file), constants.R_OK);
}

// 上游终端集成包含 PE 格式的 PowerShell 托管程序集，检查其 CLI 标头是否为 AnyCPU。
function isAnyCPU(file) {
  const bytes = readFileSync(file);
  const pe = bytes.readUInt32LE(0x3c);
  const optional = pe + 24;
  if (bytes.readUInt32LE(pe) !== 0x4550 || bytes.readUInt16LE(optional) !== 0x10b) {
    return false;
  }
  const cli = bytes.readUInt32LE(optional + 96 + 14 * 8);
  let section = optional + bytes.readUInt16LE(pe + 20);
  for (let i = 0; i < bytes.readUInt16LE(pe + 6); i++, section += 40) {
    const offset = cli - bytes.readUInt32LE(section + 12);
    if (offset >= 0 && offset + 20 <= bytes.readUInt32LE(section + 16)) {
      const flags = bytes.readUInt32LE(bytes.readUInt32LE(section + 20) + offset + 16);
      return (flags & 3) === 1; // ILONLY 且不要求 32 位进程
    }
  }
  return false;
}

const header = Buffer.alloc(64);
const machO = new Set([0xfeedface, 0xcefaedfe, 0xfeedfacf, 0xcffaedfe, 0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca]);
for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
  const file = join(entry.parentPath, entry.name);
  if (entry.isDirectory()) continue;
  if (entry.isSymbolicLink()) {
    assert(!isAbsolute(readlinkSync(file)) && realpathSync(file).startsWith(root + sep), `链接指向包外 ${file}`);
    continue;
  }
  assert(entry.isFile(), `不支持的文件类型 ${file}`);
  const fd = openSync(file, 'r');
  const size = readSync(fd, header);
  closeSync(fd);
  const magic = size >= 4 ? header.readUInt32BE(0) : 0;
  if (magic === 0x7f454c46 || entry.name.endsWith('.node') || executables.includes(file)) {
    // ELF64 小端，机器号 EM_RISCV，使用 LP64D 双精度浮点调用约定。
    assert(size === header.length && magic === 0x7f454c46 && header[4] === 2 && header[5] === 1 &&
      header.readUInt16LE(18) === 243 && (header.readUInt32LE(48) & 6) === 4,
      `需要 64 位小端 RISC-V ELF 文件（LP64D） ${file}`);
  } else if (magic >>> 16 === 0x4d5a) {
    assert(entry.name.endsWith('.dll') && isAnyCPU(file), `不兼容的 PE 文件 ${file}`);
  } else {
    assert(!machO.has(magic), `不兼容的 Mach-O 文件 ${file}`);
  }
}
