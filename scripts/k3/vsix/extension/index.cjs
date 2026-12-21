const vscode = require('vscode');

exports.activate = context => {
  context.subscriptions.push(vscode.commands.registerCommand('k3-check.runtime', () => `${process.platform}-${process.arch}`));
};
