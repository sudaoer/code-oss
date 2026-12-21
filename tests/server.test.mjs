import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

test('服务端归档检查拒绝错版、异构和 ABI 不匹配的文件', () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'code-oss-reh-'));
  const commit = 'ab'.repeat(20);
  const write = (file, data) => {
    const path = join(dir.path, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data, { mode: 0o755 });
  };
  const verify = id => spawnSync(process.execPath, ['scripts/server/verify.mjs', dir.path, id], { encoding: 'utf8' });

  write('product.json', JSON.stringify({ commit, serverApplicationName: 'code-server-oss' }));
  for (const file of ['bin/code-server-oss', 'out/server-main.js', 'out/bootstrap-fork.js', 'extensions/git/package.json']) {
    write(file, '');
  }
  const elf = Buffer.alloc(64);
  elf.writeUInt32BE(0x7f454c46);
  elf[4] = 2;
  elf[5] = 1;
  elf.writeUInt16LE(243, 18);
  elf.writeUInt32LE(5, 48);
  write('node', elf);
  write('node_modules/@vscode/ripgrep-universal/bin/linux-riscv64/rg', elf);
  const valid = verify(commit);
  assert.equal(valid.status, 0, valid.stderr);
  assert.match(verify('cd'.repeat(20)).stderr, /构建标识不匹配/);
  elf.writeUInt16LE(62, 18);
  write('extension.node', elf);
  assert.match(verify(commit).stderr, /RISC-V ELF/);
  elf.writeUInt16LE(243, 18);
  elf.writeUInt32LE(0, 48);
  write('extension.node', elf);
  assert.match(verify(commit).stderr, /LP64D/);
});
