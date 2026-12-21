const assert = require('node:assert/strict');
const { readFileSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const vscode = require('vscode');

async function testTerminal(folder) {
  const file = vscode.Uri.joinPath(folder.uri, 'terminal.txt');
  const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, 'terminal.txt'));
  const terminal = vscode.window.createTerminal({ name: 'K3 验收', cwd: folder.uri, shellPath: '/bin/sh' });
  let timer;
  try {
    const changed = new Promise((ok, fail) => {
      watcher.onDidCreate(ok);
      watcher.onDidChange(ok);
      timer = setTimeout(() => fail(new Error('没有收到终端写入文件的事件')), 30_000);
    });
    terminal.sendText('uname -m > terminal.tmp && mv terminal.tmp terminal.txt');
    assert.equal((await changed).toString(), file.toString());
    assert.equal(Buffer.from(await vscode.workspace.fs.readFile(file)).toString().trim(), 'riscv64');
  } finally {
    clearTimeout(timer);
    watcher.dispose();
    terminal.dispose();
  }
}

exports.run = async () => {
  const { K3_PHASE: phase, K3_REMOTE: remote, K3_RESULT: output } = process.env;
  const { workspace, commands, window, Uri } = vscode;
  assert.equal(process.platform, 'win32');
  assert.equal(vscode.env.remoteName, 'ssh-remote');
  assert.ok(vscode.extensions.getExtension('jeanp413.open-remote-ssh')?.isActive);
  const [folder] = workspace.workspaceFolders;
  assert.equal(folder.uri.scheme, 'vscode-remote');
  assert.equal(folder.uri.path, `${remote}/workspace`);
  const uri = Uri.joinPath(folder.uri, 'check.txt');
  const text = 'K3 远端编辑与全文搜索';
  if (phase === '首次连接') {
    await workspace.fs.writeFile(uri, new Uint8Array());
    const editor = await window.showTextDocument(uri);
    assert.ok(await editor.edit(edit => edit.insert(new vscode.Position(0, 0), text)));
    assert.ok(await editor.document.save());
    await commands.executeCommand('workbench.action.closeActiveEditor');
    await testTerminal(folder);
    await commands.executeCommand('workbench.extensions.installExtension', Uri.file(join(dirname(output), 'check.vsix')));
  } else {
    const product = JSON.parse(readFileSync(join(vscode.env.appRoot, 'product.json'), 'utf8'));
    const runtime = await commands.executeCommand('k3-check.runtime');
    assert.equal(runtime.target, 'linux-riscv64');
    assert.equal(runtime.version, vscode.version);
    assert.equal(runtime.commit, product.commit);
  }
  assert.equal(Buffer.from(await workspace.fs.readFile(uri)).toString().trim(), text);
  const matches = [];
  await workspace.findTextInFiles({ pattern: text }, match => matches.push(match.uri.toString()));
  assert.deepEqual(matches, [uri.toString()]);
  writeFileSync(output, JSON.stringify({ phase, version: vscode.version, remote: vscode.env.remoteName, matches: matches.length }));
};
