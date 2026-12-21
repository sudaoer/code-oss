const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');

exports.activate = async function () {
  const result = process.env.CODE_OSS_PROBE_RESULT;
  if (!result) return;

  try {
    assert.equal(process.platform, 'win32');
    assert.equal(process.arch, 'x64');
    for (const id of ['github.copilot', 'github.copilot-chat']) {
      assert.equal(vscode.extensions.getExtension(id), undefined, id);
    }
    assert.ok(vscode.extensions.getExtension('vscode.github-authentication'));
    assert.ok(vscode.extensions.getExtension('vscode.microsoft-authentication'));
    const chat = vscode.workspace.getConfiguration('chat');
    assert.equal(chat.get('disableAIFeatures'), true);
    assert.equal(chat.get('copilotCliCommand.enabled'), false);
    const ssh = vscode.extensions.getExtension('jeanp413.open-remote-ssh');
    assert.ok(ssh, '未发现 Open Remote - SSH');
    assert.equal(ssh.extensionPath.toLowerCase(), path.join(vscode.env.appRoot, 'extensions', ssh.id).toLowerCase());
    await ssh.activate();
    assert.ok(ssh.isActive);
    const commands = await vscode.commands.getCommands();
    assert.ok(commands.includes('openremotessh.openEmptyWindow'));
    assert.ok(!commands.includes('workbench.action.chat.triggerSetup'), '不应提供 Copilot 安装命令');
    const remote = vscode.workspace.getConfiguration('remote.SSH');
    assert.equal(remote.get('connectionBackend'), 'native');
    assert.equal(remote.get('localServerDownload'), 'always');
    assert.equal(remote.get('serverVersion'), 'match');
    assert.equal(remote.get('serverValidation'), 'strict');

    const editor = vscode.workspace.getConfiguration('editor');
    if (process.env.CODE_OSS_PROBE_PHASE === 'initial') {
      await editor.update('tabSize', 7, vscode.ConfigurationTarget.Global);
    } else {
      assert.equal(editor.inspect('tabSize').globalValue, 7);
    }
    fs.writeFileSync(result, JSON.stringify({ passed: true, ssh: ssh.packageJSON.version }));
  } catch (error) {
    fs.writeFileSync(result, JSON.stringify({ passed: false, error: error.stack }));
  } finally {
    await vscode.commands.executeCommand('workbench.action.quit');
  }
};
