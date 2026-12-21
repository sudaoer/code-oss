import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseAllDocuments, parseDocument } from 'yaml';

const copilot = /^@(?:github\/copilot|microsoft\/copilot-sdk|vscode\/copilot-(?:api|typescript-server-plugin))/;
const extension = /^extensions\/copilot(?:\/|$)/;
const groups = ['dependencies', 'devDependencies', 'optionalDependencies'];

function pruneManifest(pkg, lock) {
  delete pkg.copilotRuntimeVersion;
  for (const field of groups) {
    for (const name of Object.keys(pkg[field] ?? {})) {
      if (!copilot.test(name)) continue;
      delete pkg[field][name];
      lock.getIn(['importers', '.', field])?.delete(name);
    }
  }
  for (const [name, command] of Object.entries(pkg.scripts ?? {})) {
    if (name.includes('copilot')) delete pkg.scripts[name];
    else pkg.scripts[name] = command.replace(/\s+(?:compile|watch)-copilot\b/g, '');
  }
}

// pnpm 快照的键带有 peer 组合和补丁后缀，同一包的多个快照可共享一个 packages 条目。
function pruneLock(doc, workspace) {
  const roots = doc.get('importers');
  roots.items = roots.items.filter(pair => !extension.test(pair.key.value));
  const { importers, snapshots, packages } = doc.toJS();
  const keep = new Set();
  function visit(pkg) {
    for (const field of groups) {
      for (const [name, ref] of Object.entries(pkg[field] ?? {})) {
        const version = typeof ref === 'string' ? ref : ref.version;
        if (version.startsWith('link:')) continue;
        const key = `${name}@${version}`;
        // 别名的 version 已经包含原包名。
        const id = Object.hasOwn(snapshots, key) ? key : version;
        if (!Object.hasOwn(snapshots, id)) throw new Error(`缺少 pnpm 快照 ${key}`);
        keep.add(id);
      }
    }
  }

  for (const importer of Object.values(importers)) visit(importer);
  for (const id of keep) {
    if (copilot.test(id)) throw new Error(`仍有其他上游组件依赖 ${id}`);
    visit(snapshots[id]);
  }

  const bases = new Set([...keep].map(id => id.split('(', 1)[0]));
  for (const [field, ids] of [['snapshots', keep], ['packages', bases]]) {
    const map = doc.get(field);
    map.items = map.items.filter(pair => ids.has(pair.key.value));
  }

  // 仅移除已失去全部引用的包的构建规则，保留共享依赖及其原始约束。
  const nameOf = id => id.match(/^@?[^@]+/)[0];
  const gone = new Set(Object.keys(packages).map(nameOf));
  for (const id of bases) gone.delete(nameOf(id));
  for (const field of ['allowBuilds', 'overrides', 'patchedDependencies']) {
    for (const parent of [workspace, doc]) {
      const rules = parent.get(field);
      if (rules) rules.items = rules.items.filter(pair => !gone.has(nameOf(pair.key.value)));
    }
  }
}

export function omitCopilotPackages(root) {
  for (const dir of [root, join(root, 'remote')]) {
    const read = file => readFileSync(join(dir, file), 'utf8');
    const pkg = JSON.parse(read('package.json'));
    const workspace = parseDocument(read('pnpm-workspace.yaml'));
    const documents = parseAllDocuments(read('pnpm-lock.yaml'));
    for (const doc of [workspace, ...documents]) {
      if (doc.errors.length) throw doc.errors[0];
    }
    const lock = documents.at(-1);
    if (lock.get('lockfileVersion') !== '9.0') throw new Error('不支持的 pnpm 锁文件版本');

    pruneManifest(pkg, lock);
    for (const field of ['packages', 'minimumReleaseAgeExclude']) {
      const list = workspace.get(field);
      if (list) list.items = list.items.filter(item => !extension.test(item.value) && !copilot.test(item.value));
    }
    pruneLock(lock, workspace);
    const options = { lineWidth: 0, flowCollectionPadding: false };
    writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
    writeFileSync(join(dir, 'pnpm-workspace.yaml'), workspace.toString(options));
    writeFileSync(join(dir, 'pnpm-lock.yaml'), documents.map(doc => doc.toString(options)).join('\n'));
  }
}
