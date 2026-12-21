#requires -Version 7.4
$ErrorActionPreference = 'Stop'

if (!$IsWindows -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw '安装与卸载验证仅在 GitHub 托管的临时 Windows 运行器上执行'
}

function Invoke-Setup {
    param([string] $File, [string] $Log, [string] $Tasks)
    $arguments = '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', ('/LOG="{0}"' -f $Log)
    if ($Tasks) { $arguments += '/NOCLOSEAPPLICATIONS', '/NORESTARTAPPLICATIONS', ('/MERGETASKS="{0}"' -f $Tasks) }
    Write-Host "执行 $File，日志 $Log"
    $process = Start-Process -FilePath $File -ArgumentList $arguments -WindowStyle Hidden -PassThru
    $finished = $process.WaitForExit(180000)
    if (!$finished -or $process.ExitCode -ne 0) {
        if (Test-Path -LiteralPath $Log) { Get-Content -LiteralPath $Log -Tail 30 }
        if (!$finished) {
            $process.Kill($true)
            throw "$File 执行超过 3 分钟"
        }
        throw "$File 执行失败，退出码 $($process.ExitCode)"
    }
    Write-Host "$File 执行成功"
}

foreach ($target in 'user', 'system') {
    $setup = (Resolve-Path -LiteralPath "dist/code-oss-win32-x64-$target-setup.exe").Path
    $test = (New-Item -ItemType Directory -Path ".work/$target-$([guid]::NewGuid().ToString('N'))" -Force).FullName
    if ($target -eq 'user') {
        $directory = Join-Path $env:LOCALAPPDATA 'Programs\Code - OSS'
        $root = 'HKCU:'
        $id = '{9E39859C-B7DA-404E-AE9E-8A1EC1975C98}'
    } else {
        $directory = Join-Path $env:ProgramFiles 'Code - OSS'
        $root = 'HKLM:'
        $id = '{314E3CF8-E21A-4AA1-9ACA-FBC38428DA3C}'
    }
    $key = "$root\Software\Microsoft\Windows\CurrentVersion\Uninstall\$($id)_is1"
    $uninstall = Join-Path $directory 'unins000.exe'
    if ((Test-Path -LiteralPath $directory) -or (Test-Path -LiteralPath $key)) {
        throw "$target 安装目录或卸载项已存在，无法验证首次安装"
    }

    try {
        foreach ($phase in 'initial', 'replacement') {
            if ($phase -eq 'replacement') {
                # 同版覆盖时验证安装程序确实替换了应用文件。
                Set-Content -LiteralPath "$directory/resources/app/product.json" -Value '{}'
            }
            Invoke-Setup $setup "$test/$phase.log" '!runcode,!addtopath,!associatewithfiles'
            $location = Get-ItemPropertyValue -LiteralPath $key -Name InstallLocation
            if ($location.TrimEnd('\') -ne $directory -or !(Test-Path -LiteralPath $uninstall -PathType Leaf)) {
                throw "$target 安装目录或卸载程序不正确，注册路径为 $location"
            }
            & "$PSScriptRoot/windows/test-client.ps1" -Directory $directory -Test $test -Phase $phase -Target $target
        }
    } finally {
        if (Test-Path -LiteralPath $uninstall -PathType Leaf) {
            Invoke-Setup $uninstall "$test/uninstall.log"
        }
    }
    if ((Test-Path -LiteralPath $key) -or (Test-Path -LiteralPath "$directory/Code - OSS.exe")) {
        throw "$target 卸载后仍有卸载项或客户端程序"
    }
    Write-Host "$target 安装、覆盖及卸载验证通过"
}
