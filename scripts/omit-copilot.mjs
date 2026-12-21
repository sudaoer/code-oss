import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { omitCopilotPackages } from './omit-copilot-packages.mjs';

export function omitCopilot(root, product, native) {
  omitCopilotPackages(root);
  if (native) return;

  // 启动、账户及扩展搜索都要求此结构。保留独立身份验证配置，清空代理的标识、命令和端点。
  for (const [key, value] of Object.entries(product.defaultChatAgent ?? {})) {
    if (typeof value === 'string' && !key.startsWith('provider')) product.defaultChatAgent[key] = '';
  }
  delete product.copilotVersions;
  const other = id => !/^github\.copilot(?:-chat)?$/i.test(id);
  product.builtInExtensions = product.builtInExtensions.filter(ext => other(ext.name));
  product.builtInExtensionsEnabledWithAutoUpdates = product.builtInExtensionsEnabledWithAutoUpdates?.filter(other);
  for (const [provider, ids] of Object.entries(product.trustedExtensionAuthAccess ?? {})) {
    product.trustedExtensionAuthAccess[provider] = ids.filter(other);
  }
  rmSync(join(root, 'extensions/copilot'), { recursive: true, force: true });
  appendFileSync(join(root, 'build/.moduleignore.win32'), '\n@vscode/sandbox-runtime/vendor/seccomp/**\n');

  // 按入口和注册点调整构建副本，独立于上游行号和依赖版本。
  function edit(file, ...changes) {
    const path = join(root, file);
    let text = readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
    for (const [match, value = ''] of changes) {
      const updated = text.replace(match, value);
      if (updated === text) throw new Error(`上游构建入口发生变化 ${file} · ${match}`);
      text = updated;
    }
    writeFileSync(path, text);
  }

  edit('build/npm/dirs.ts', [/^\s*'extensions\/copilot(?:\/chat-lib)?',\n/gm]);
  edit('build/next/index.ts', [/^\s*'vs\/platform\/agentHost\/node\/copilot\/extensionHost\/[^']+',\n/gm]);
  edit('build/gulpfile.vscode.ts',
    [/^const copilotRuntimeVersion = getCopilotRuntimeVersion\([^\n]*\nif \([^\n]*\n[\s\S]*?^}\n/m],
    [/^\s*json\.copilotVersions = \{[^}]*\};\n/m],
    [/^\s*ensureCopilotPlatformPackage\([^\n]*\n\s*const copilotRuntimePrebuilds =[^\n]*\n/m],
    ['merge(cleanedDeps, copilotRuntimePrebuilds, ', 'merge(cleanedDeps, '],
    [/^\s*\.pipe\(filter\(getCopilot\w+Filter\([^\n]*\n/gm],
    [/^(?:[ \t]*\/\/[^\n]*copilot\.exe[^\n]*\n)?\s*result = merge\(result, gulp\.src\('resources\/win32\/bin\/copilot\.sh'[\s\S]*?'bin\/copilot-shim'[^\n]*\n/m],
  );

  const platform = 'src/vs/platform';
  edit('src/server-main.ts',
    [/^if \(parsedArgs\['agent-host-ca'\] !== undefined\) \{[\s\S]*?^} else if \(shouldSpawnCli\)/m,
      "if (parsedArgs['agent-host-ca'] !== undefined) {\n\tthrow new Error('此版本未集成 Copilot 沙箱证书工具');\n} else if (shouldSpawnCli)"],
  );
  edit(`${platform}/product/common/product.ts`, [/\n\tif \(!product\.copilotVersions\) \{[\s\S]*?\n\t\}\n/]);
  edit(`${platform}/dialogs/electron-browser/dialog.ts`,
    [/^function formatCopilotVersion\([^\n]*\n[\s\S]*?^}\n/m],
    [/^\s*const copilot(?:Runtime|Sdk)Version = [^\n]*\n/gm],
    [/\\n@github\/copilot: \{8\}\\n@microsoft\/copilot-sdk: \{9\}\\nOS: \{10\}/, '\\nOS: {8}'],
    [/^\s*copilotRuntimeVersion,\s*copilotSdkVersion,\n/m],
  );
  edit('src/vs/workbench/contrib/chat/browser/chat.shared.contribution.ts',
    [/(\[ChatAIDisabledSettingId\]: \{[^]*?\bdefault: )false/, '$1true'],
    [/(\[ChatConfiguration\.CopilotCliCommandEnabled\]: \{[^]*?\bdefault: )true/, '$1false'],
    [/^agentPluginDiscoveryRegistry\.register\(new SyncDescriptor\(CopilotCliAgentPluginDiscovery\)[^\n]+\n/m],
  );
  edit('src/vs/workbench/contrib/chat/browser/chatSetup/chatSetupContributions.ts',
    ['if (!context || !requests) {', 'if (!context || !requests || !defaultChat.chatExtensionId) {'],
  );

  const host = `${platform}/agentHost/node`;
  for (const main of ['agentHostMain.ts', 'agentHostServerMain.ts']) {
    edit(`${host}/${main}`,
      [/^import \{ CopilotAgent \} from [^\n]+\n/m],
      [/^\s*providerService\.registerProvider\(instantiationService\.createInstance\(CopilotAgent[^\n]*\n(?:\s*log\('CopilotAgent registered'\);\n)?/m],
    );
  }
  edit(`${host}/agentHostContributions.ts`,
    [/^import \{ CopilotBuiltinSkillResourceProvider \} from [^\n]+\n/m],
    [/^\s*const resources = accessor\.get\(IAgentHostResourceProviders\);\n\s*const builtinSkills = new CopilotBuiltinSkillResourceProvider\(\);\n(?:\s*store\.add\(resources\.registerProvider\([^\n]+\n)+/m],
  );

  // 共享代理宿主保留其他提供程序。SDK 专用的本地模型桥使用上游空实现。
  edit(`${host}/agentHostServices.ts`,
    ['ILocalModelSetupService, LocalModelSetupService, NullLocalModelSetupService', 'ILocalModelSetupService, NullLocalModelSetupService'],
    [/inputs\.localModel\?\.kind === 'localUtilityProcess' \? new SyncDescriptor\(LocalModelSetupService\) : /],
  );
  edit(`${host}/copilot/localModelBridge/localModelSetupService.ts`,
    [/^import .+ from '\.\/shim\/[^']+';\n/gm],
    [/^export class LocalModelSetupService extends Disposable [\s\S]*?^}\n/m],
  );

  // Claude、Codex 和通用工作区服务也注入此接口。保留接口标识和错误类型，不创建任何网络客户端。
  edit(`${host}/shared/copilotApiService.ts`,
    [/^import .* from '@vscode\/copilot-api';\n/m],
    [/^export class CopilotApiService extends Disposable implements ICopilotApiService \{[\s\S]*?^}\n/m,
      `export class CopilotApiService {
  async models() { return []; }
  async resolveApiEndpoint() { return undefined; }
  async resolveRestrictedTelemetryContext() {
    return { restrictedTelemetryEnabled: false, trackingId: undefined, telemetryEndpoint: undefined };
  }
  messages(): never { throw new Error('当前发行版不提供 GitHub Copilot 服务'); }
  responses(): never { return this.messages(); }
  countTokens(): never { return this.messages(); }
}
`],
  );
}
