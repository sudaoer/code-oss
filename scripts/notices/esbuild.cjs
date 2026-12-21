// 仅在 Gulp 和编译子进程中启用 esbuild 的输入记录，保留上游打包参数和磁盘文件。
const { appendFileSync, realpathSync } = require('node:fs');
const { registerHooks } = require('node:module');
const { join, relative, resolve } = require('node:path');

registerHooks({
  load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    if (!url.endsWith('/esbuild/lib/main.js')) return result;
    const wrapper = `\nmodule.exports = require(${JSON.stringify(__filename)})(module.exports);\n`;
    return { ...result, source: Buffer.from(result.source).toString() + wrapper };
  }
});

module.exports = api => ({ ...api, async build(options) {
  const root = realpathSync(process.env.VSCODE_DIR);
  const cwd = options.absWorkingDir ?? process.cwd();
  const result = await api.build({ ...options, metafile: true });
  const relativePath = name => relative(root, resolve(cwd, name)).replaceAll('\\', '/');
  const rows = [];
  for (const [file, output] of Object.entries(result.metafile.outputs)) {
    const sources = new Set();
    for (const [input, info] of Object.entries(output.inputs)) {
      if (!info.bytesInOutput || !input.includes('node_modules/')) continue;
      const match = relativePath(input).match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//);
      if (match) sources.add(match[1]);
    }
    if (sources.size) rows.push(JSON.stringify([relativePath(file), ...sources]));
  }
  if (rows.length) appendFileSync(join(process.env.OSS_BUNDLES, process.pid + '.jsonl'), rows.join('\n') + '\n');
  if (!options.metafile) delete result.metafile;
  return result;
} });
