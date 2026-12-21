const vscode = require('vscode');
const { readFileSync } = require('node:fs');
const { dirname, join } = require('node:path');

exports.activate = context => {
  const product = JSON.parse(readFileSync(join(dirname(process.execPath), 'product.json'), 'utf8'));
  context.subscriptions.push(vscode.commands.registerCommand('k3-check.runtime', () => ({
    target: `${process.platform}-${process.arch}`, version: vscode.version, commit: product.commit
  })));
};
