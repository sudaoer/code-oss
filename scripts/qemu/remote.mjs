import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { resolve } from 'node:path';

const product = JSON.parse(readFileSync('server/product.json', 'utf8'));
const token = readFileSync('token', 'utf8').trim();
const authority = 'ssh-remote+smoke';
const uri = dir => ({ $mid: 1, scheme: 'vscode-remote', authority, path: resolve(dir) });
const identifier = { value: 'smoke.remote', _lower: 'smoke.remote' };
const extension = {
    identifier, publisher: 'smoke', name: 'remote', version: '1.0.0', engines: { vscode: '*' },
    main: './extension.cjs', activationEvents: ['*'], extensionLocation: uri('probe'),
};

// 通过扩展宿主内的 fetch 检查 Node.js 的 HTTP 解析器能在无向量指令时运行。
mkdirSync('probe');
writeFileSync('probe/extension.cjs', `
    const vscode = require('vscode');
    exports.activate = async () => {
        const response = await fetch('http://127.0.0.1:${Number(process.argv[2])}/version');
        require('node:fs').writeFileSync(__dirname + '/activated',
            JSON.stringify([vscode.version, vscode.env.remoteName, process.arch, await response.text()]));
    };
`);

function initData() {
    return {
        version: product.version, commit: product.commit, quality: product.quality,
        parentPid: 0, uiKind: 1, autoStart: true, workspace: null,
        environment: {
            appRoot: uri('server'), appName: product.nameLong, appHost: 'desktop',
            appLanguage: 'en', appUriScheme: product.urlProtocol, isExtensionDevelopmentDebug: false,
            globalStorageHome: uri('storage'), workspaceStorageHome: uri('workspaces'),
        },
        extensions: {
            versionId: 1, allExtensions: [extension], myExtensions: [identifier],
            activationEvents: { [identifier.value]: extension.activationEvents },
        },
        consoleForward: { includeStack: false, logNative: false },
        remote: { isRemote: true, authority, connectionData: null },
        telemetryInfo: { sessionId: randomUUID(), machineId: randomUUID() },
        logLevel: 3, loggers: [], logsLocation: uri('logs'),
    };
}

// 代理编号按 extHost.protocol.ts 中的注册顺序分配，随上游版本变化。
const host = readFileSync('server/out/vs/workbench/api/node/extensionHostProcess.js', 'utf8');
const actors = Array.from(host.matchAll(/\b(?:MainThread|ExtHost)\w+\s*:\s*[\w$]+\(["'](\w+)["']\)/g), m => m[1]);
assert.equal(actors[0], 'MainThreadAuthentication');

function uint32(n) {
    const result = Buffer.alloc(4);
    result.writeUInt32BE(n);
    return result;
}

// rpcProtocol.ts 的 RequestJSONArgs 帧。
function request(id, actor, method, args) {
    const index = actors.indexOf(actor) + 1;
    assert.ok(index > 0 && index < 256, actor);
    const payload = Buffer.from(JSON.stringify(args));
    return Buffer.concat([Buffer.of(1), uint32(id), Buffer.of(index, method.length),
        Buffer.from(method), uint32(payload.length), payload]);
}

// ipc.net.ts 的消息头依次为类型、序号、确认序号、负载字节数。
async function* frames(socket) {
    let pending = Buffer.alloc(0);
    for await (const chunk of socket) {
        pending = Buffer.concat([pending, chunk]);
        while (pending.length >= 13) {
            const size = 13 + pending.readUInt32BE(9);
            if (pending.length < size) break;
            yield { type: pending[0], id: pending.readUInt32BE(1), bytes: pending.subarray(13, size) };
            pending = pending.subarray(size);
        }
    }
}

function replyToHost(bytes, send) {
    // 主线程先确认收到请求，再返回扩展宿主初始化所需的窗口和工具状态。
    const method = bytes.toString('utf8', 7, 7 + bytes[6]);
    const id = bytes.subarray(1, 5);
    send(Buffer.concat([Buffer.of(5), id]));
    const reply = { $getInitialState: { isFocused: true, isActive: true }, $getTools: [] }[method];
    if (reply) {
        const json = Buffer.from(JSON.stringify(reply));
        send(Buffer.concat([Buffer.of(9), id, uint32(json.length), json]));
    } else {
        send(Buffer.concat([Buffer.of(7), id]));
    }
    if (method === '$onExtensionActivationError' || method === '$onUnexpectedError') {
        throw new Error(bytes.toString('utf8', 11 + bytes[6]));
    }
    return method;
}

async function connect(commit) {
    const upgrade = get({
        host: '127.0.0.1', port: process.argv[2],
        path: `/?reconnectionToken=${randomUUID()}&skipWebSocketFrames=true`,
        headers: {
            Upgrade: 'websocket', Connection: 'Upgrade',
            'Sec-WebSocket-Key': randomBytes(16).toString('base64'), 'Sec-WebSocket-Version': '13',
        },
    });
    const [, socket] = await once(upgrade, 'upgrade');
    let sent = 0;
    let received = 0;
    function send(bytes, type = 1) {
        socket.write(Buffer.concat([Buffer.of(type), uint32(type === 1 ? ++sent : 0),
            uint32(received), uint32(bytes.length), bytes]));
    }
    const control = msg => send(Buffer.from(JSON.stringify(msg)), 2);
    control({ type: 'auth', auth: token, data: randomUUID() });
    for await (const { type, id, bytes } of frames(socket)) {
        if (type === 2) {
            const message = JSON.parse(bytes.toString());
            if (message.type === 'sign') {
                control({ type: 'connectionType', signedData: token, commit,
                    desiredConnectionType: 2, args: { language: 'en' } });
            } else if (commit !== product.commit) {
                assert.equal(message.type, 'error');
                assert.match(message.reason, /version mismatch/);
                return;
            } else {
                assert.notEqual(message.type, 'error', message.reason);
            }
            continue;
        }
        if (type !== 1) continue;
        assert.equal(commit, product.commit, '错误的构建标识通过了服务端校验');
        received = id;
        if (bytes.length === 1 && bytes[0] === 2) {
            send(Buffer.from(JSON.stringify(initData())));
        } else if (bytes.length === 1 && bytes[0] === 1) {
            const empty = { keys: [], overrides: [], contents: {} };
            send(request(1, 'ExtHostConfiguration', '$initializeConfiguration', [{
                defaults: empty, userLocal: empty, userRemote: empty, workspace: empty,
                application: empty, policy: empty, folders: [], configurationScopes: [],
            }]));
            send(request(2, 'ExtHostWorkspace', '$initializeWorkspace', [null, 1, true]));
        } else if (bytes[0] >= 1 && bytes[0] <= 4) {
            if (replyToHost(bytes, send) === '$onDidActivateExtension') {
                const proof = JSON.parse(readFileSync('probe/activated', 'utf8'));
                assert.deepEqual(proof, [product.version, 'ssh-remote', process.arch, product.commit]);
                send(Buffer.of(3));
                return;
            }
        } else if (bytes[0] >= 11) {
            throw new Error(bytes.toString());
        }
    }
    throw new Error('扩展宿主提前断开');
}

const different = (product.commit[0] === '0' ? '1' : '0') + product.commit.slice(1);
await connect(different);
console.log('构建标识不匹配时，服务端明确拒绝连接');
await connect(product.commit);
console.log('远端协议握手和扩展激活通过');
