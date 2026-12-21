#requires -Version 7.4
param(
    [Parameter(Mandatory)] [string] $Source,
    [Parameter(Mandatory)] [string] $Package
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

$Package = (Resolve-Path -LiteralPath $Package).Path
$native = (Get-Content -LiteralPath "$Source/package.json" -Raw | ConvertFrom-Json -AsHashtable).nativeBuild
$built = (Get-Content -LiteralPath "$Package/resources/app/package.json" -Raw | ConvertFrom-Json -AsHashtable).nativeBuild
$version = $native.target
if ($native.runtime -cne 'electron' -or $version -notmatch '^\d+\.\d+\.\d+(-[\w.-]+)?$' -or
    $built.runtime -cne 'electron' -or $built.target -cne $version) {
    throw '上游与打包后的 Electron 版本不匹配'
}
$asset = "electron-v$version-win32-x64.zip"
$hashes = @(Get-Content -LiteralPath "$Source/build/checksums/electron.txt" | ForEach-Object {
    $hash, $name = $_ -split '\s+\*?', 2
    if ($name -ceq $asset) { $hash }
})
if ($hashes.Count -ne 1 -or $hashes[0] -notmatch '^[a-f0-9]{64}$') {
    throw "上游未提供唯一有效的 $asset 校验值"
}

# 复用 Gulp 经 @electron/get 下载的原版归档。
$path = Get-ChildItem -Path "$env:LOCALAPPDATA/electron/Cache/*/$asset" -File -ErrorAction SilentlyContinue |
    Select-Object -First 1 -ExpandProperty FullName
if (!$path) {
    $cache = New-Item -ItemType Directory -Path '.work/electron' -Force
    $path = Join-Path $cache.FullName $asset
    Invoke-WebRequest -Uri "https://github.com/electron/electron/releases/download/v$version/$asset" -OutFile $path -MaximumRetryCount 2
}

$file = [IO.File]::OpenRead($path)
try {
    if ((Get-FileHash -InputStream $file -Algorithm SHA256).Hash -ne $hashes[0]) {
        throw "$asset 的 SHA-256 与上游不符"
    }
    $file.Position = 0
    $archive = [IO.Compression.ZipArchive]::new($file, [IO.Compression.ZipArchiveMode]::Read)
    try {
        $originals = 'LICENSE', 'd3dcompiler_47.dll', 'dxil.dll', 'dxcompiler.dll'
        $unchanged = 'LICENSES.chromium.html', 'ffmpeg.dll'
        foreach ($name in $originals + $unchanged) {
            if (!$archive.GetEntry($name).Length) { throw "$asset 缺少 $name" }
        }
        foreach ($name in $unchanged) {
            $stream = $archive.GetEntry($name).Open()
            try {
                if ((Get-FileHash -InputStream $stream).Hash -ne (Get-FileHash -LiteralPath "$Package/$name").Hash) {
                    throw "$name 与 Electron 原件不匹配"
                }
            } finally {
                $stream.Dispose()
            }
        }
        # 上游打包流程会移除原有签名，直接从已校验的归档保留第三方文件。
        foreach ($name in $originals) {
            [IO.Compression.ZipFileExtensions]::ExtractToFile($archive.GetEntry($name), (Join-Path $Package $name), $true)
        }
    } finally {
        $archive.Dispose()
    }
} finally {
    $file.Dispose()
}
signtool.exe verify /pa "$Package/d3dcompiler_47.dll" "$Package/dxil.dll"
Write-Host "已核对 Electron $version 的原始归档、许可声明和 DirectX 签名"
