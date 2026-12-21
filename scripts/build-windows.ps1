#requires -Version 7.4
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

if ($env:BUILD_SOURCEVERSION -cnotmatch '^[0-9a-f]{40}$') {
    throw '缺少有效的配套构建标识'
}

$source = (Resolve-Path -LiteralPath $env:VSCODE_DIR).Path
$package = Join-Path (Split-Path -Parent $source) 'VSCode-win32-x64'
$env:VSCODE_QUALITY = 'stable'
# 限制 esbuild 同时打包多个桌面入口时的内存峰值。
$env:GOMAXPROCS = '2'
$env:GOMEMLIMIT = '1800MiB'
if (!(Get-Command signtool.exe -ErrorAction SilentlyContinue)) {
    $tool = Get-ChildItem -Path "${env:ProgramFiles(x86)}/Windows Kits/10/bin/*/x64/signtool.exe" |
        Sort-Object -Property { [version]$_.Directory.Parent.Name } -Descending | Select-Object -First 1
    if (!$tool) { throw 'Windows SDK 中缺少 signtool.exe' }
    $env:PATH = "$($tool.DirectoryName);$env:PATH"
}
$env:OSS_BUNDLES = (New-Item -ItemType Directory -Path '.work/bundles' -Force).FullName
$nodeOptions = $env:NODE_OPTIONS
$hook = "$PSScriptRoot/notices/esbuild.cjs".Replace('\', '/')
Push-Location -LiteralPath $source
try {
    $env:NODE_OPTIONS = $nodeOptions + ' --require="' + $hook + '"'
    pnpm.cmd run gulp vscode-win32-x64-min
} finally {
    $env:NODE_OPTIONS = $nodeOptions
    Pop-Location
}

$app = Join-Path $package 'resources/app'
$product = Get-Content -Raw -LiteralPath "$app/product.json" | ConvertFrom-Json -AsHashtable
if ($product.commit -cne $env:BUILD_SOURCEVERSION) {
    throw 'Windows 客户端构建标识与锁定版本不符'
}
$ssh = Join-Path $app 'extensions/jeanp413.open-remote-ssh'
foreach ($file in 'LICENSE.txt', 'package.json', 'lib/extension.js', 'lib/scripts/server-setup.sh',
    'lib/native/nativeSshServer.js', 'lib/native/askpass.ps1', 'lib/native/askpass-node.js') {
    if (!(Test-Path -LiteralPath "$ssh/$file" -PathType Leaf)) {
        throw "内置 Open Remote - SSH 缺少 $file"
    }
}
$manifest = Get-Content -Raw -LiteralPath "$ssh/package.json" | ConvertFrom-Json -AsHashtable
$settings = $manifest.contributes.configuration.properties
$settings['remote.SSH.connectionBackend'].default = 'native'
$settings['remote.SSH.localServerDownload'].default = 'always'
$manifest | ConvertTo-Json -Depth 100 -Compress | Set-Content -LiteralPath "$ssh/package.json" -Encoding utf8NoBOM

& "$PSScriptRoot/windows/electron.ps1" $source $package
node scripts/native/notices.mjs --modules "$source/node_modules"
node scripts/notices.mjs windows $app
node scripts/verify-distribution.mjs windows $package

$dist = New-Item -ItemType Directory -Path 'dist' -Force
$zip = [IO.File]::Create((Join-Path $dist.FullName 'code-oss-win32-x64.zip'))
try {
    [IO.Compression.ZipFile]::CreateFromDirectory($package, $zip, [IO.Compression.CompressionLevel]::SmallestSize, $false)
} finally {
    $zip.Dispose()
}

Push-Location -LiteralPath $source
try {
    foreach ($target in 'user', 'system') {
        pnpm.cmd run gulp "vscode-win32-x64-$target-setup"
        Copy-Item -LiteralPath ".build/win32-x64/$target-setup/VSCodeSetup.exe" `
            -Destination (Join-Path $dist.FullName "code-oss-win32-x64-$target-setup.exe")
    }
} finally {
    Pop-Location
}
