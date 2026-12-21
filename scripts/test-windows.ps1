#requires -Version 7.4
$ErrorActionPreference = 'Stop'

function Invoke-ClientCheck {
    param([string] $Executable, [string[]] $Arguments, [hashtable] $Environment)
    $process = Start-Process -FilePath $Executable -ArgumentList $Arguments -Environment $Environment -WindowStyle Hidden -PassThru
    if (!$process.WaitForExit(120000)) {
        $process.Kill($true)
        throw "客户端验证超时，日志位于 $($Environment.APPDATA)"
    }
    if ($process.ExitCode -ne 0) {
        throw "客户端验证失败，退出码 $($process.ExitCode)"
    }
}

$zip = (Resolve-Path -LiteralPath 'dist/code-oss-win32-x64.zip').Path
$test = (New-Item -ItemType Directory -Path ".work/win-$([guid]::NewGuid().ToString('N'))" -Force).FullName
$vsix = Join-Path $test 'probe.vsix'
[IO.Compression.ZipFile]::CreateFromDirectory("$PSScriptRoot/windows/probe", $vsix)

# 用同一份独立用户配置启动两次，第二次从全新解压的目录运行。
$profileDir = (New-Item -ItemType Directory -Path "$test/profile").FullName
$environment = @{
    USERPROFILE = $profileDir
    HOME = $profileDir
    APPDATA = (New-Item -ItemType Directory -Path "$profileDir/Roaming").FullName
    LOCALAPPDATA = (New-Item -ItemType Directory -Path "$profileDir/Local").FullName
    VSCODE_APPDATA = $null
    VSCODE_EXTENSIONS = $null
    VSCODE_PORTABLE = $null
    VSCODE_DEV = $null
    ELECTRON_RUN_AS_NODE = $null
}
foreach ($phase in 'initial', 'replacement') {
    $directory = Join-Path $test $phase
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, $directory)
    $exe = Join-Path $directory 'Code - OSS.exe'
    $app = Join-Path $directory 'resources/app'
    $product = Get-Content -Raw -LiteralPath "$app/product.json" | ConvertFrom-Json -AsHashtable
    if (!$env:BUILD_SOURCEVERSION -or $product.commit -cne $env:BUILD_SOURCEVERSION) {
        throw 'Windows 构建标识与配套服务端不匹配'
    }
    $repo = $env:GITHUB_REPOSITORY ?? 'sudaoer/code-oss'
    $tag = $env:RELEASE_TAG ?? "v$($product.version)-r1"
    $expected = "https://github.com/$repo/releases/download/$tag/" + 'code-oss-reh-${os}-${arch}.tar.gz'
    if ($product.serverDownloadUrlTemplate -cne $expected -or $product.serverApplicationName -cne 'code-server-oss') {
        throw "服务端下载地址或程序名称不正确，实际地址为 $($product.serverDownloadUrlTemplate)"
    }
    if ($product.extensionsGallery.serviceUrl -cne 'https://open-vsx.org/vscode/gallery') {
        throw '客户端未启用 Open VSX'
    }

    if ($phase -eq 'initial') {
        $cli = $environment.Clone()
        $cli.ELECTRON_RUN_AS_NODE = '1'
        Invoke-ClientCheck $exe @(('"{0}/out/cli.js"' -f $app), '--install-extension', ('"{0}"' -f $vsix)) $cli
    }
    $environment.CODE_OSS_PROBE_PHASE = $phase
    $environment.CODE_OSS_PROBE_RESULT = Join-Path $test "$phase.json"
    Invoke-ClientCheck $exe @('--disable-gpu', '--skip-welcome', '--skip-release-notes', '--disable-updates', '--disable-telemetry') $environment
    if (!(Test-Path -LiteralPath $environment.CODE_OSS_PROBE_RESULT)) {
        throw "客户端退出后未收到用户测试扩展的报告，日志位于 $($environment.APPDATA)"
    }
    $report = Get-Content -Raw -LiteralPath $environment.CODE_OSS_PROBE_RESULT | ConvertFrom-Json -AsHashtable
    if (!$report.passed) { throw $report.error }
    $name = $phase -eq 'initial' ? '首次启动' : '替换程序后启动'
    Write-Host "$name 验证通过，Open Remote - SSH $($report.ssh)，用户设置已加载"
}
