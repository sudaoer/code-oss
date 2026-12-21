import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(resolve('server/package.json'));
assert.equal(process.arch, 'riscv64');
assert.equal(require('./product.json').commit, process.argv[2]);
assert.equal(require('./package.json').nativeBuild.target, process.versions.node);
const gitRequire = createRequire(resolve('server/extensions/git/package.json'));
assert.equal(typeof gitRequire('@vscode/fs-copyfile').cp, 'function');
require('@vscode/spdlog');
const db = new (require('@vscode/sqlite3').Database)(':memory:');
const row = await new Promise((ok, fail) => db.get('select 1 as n', (err, row) => err ? fail(err) : ok(row)));
assert.equal(row.n, 1);
db.close();
console.log('Node.js、Git 文件复制模块、日志和 SQLite 通过', process.version, process.arch);

const directory = resolve('workspace');
const file = resolve(directory, 'sample.txt');
mkdirSync(directory);
writeFileSync(file, '初始内容');
const changed = Promise.withResolvers();
const watcher = await require('@parcel/watcher').subscribe(directory, (err, events) => {
    if (err) return changed.reject(err);
    if (events.some(event => event.path === file && event.type === 'update')) changed.resolve();
});
try {
    writeFileSync(file, '远程文件已更新');
    await changed.promise;
    assert.equal(readFileSync(file, 'utf8'), '远程文件已更新');
} finally {
    await watcher.unsubscribe();
}
const rg = require('@vscode/ripgrep-universal').rgPath;
const matches = execFileSync(rg, ['--files-with-matches', '已更新', directory], { encoding: 'utf8' });
assert.equal(matches.trim(), file);
console.log('文件读写、变更监听和全局搜索通过');

const terminal = require('node-pty').spawn('/bin/sh', ['-i'], { cwd: directory });
let output = '';
terminal.onData(chunk => { output += chunk; });
const exit = new Promise(resolve => terminal.onExit(resolve));
terminal.write('test -t 0 && cat sample.txt\nexit $?\n');
assert.equal((await exit).exitCode, 0);
assert.ok(output.includes('远程文件已更新'), output);
console.log('交互终端通过');
