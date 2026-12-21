#requires -Version 7.4
$ErrorActionPreference = 'Stop'

$zip = (Resolve-Path -LiteralPath 'dist/code-oss-win32-x64.zip').Path
$test = (New-Item -ItemType Directory -Path ".work/win-$([guid]::NewGuid().ToString('N'))" -Force).FullName
foreach ($phase in 'initial', 'replacement') {
    $directory = Join-Path $test $phase
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, $directory)
    & "$PSScriptRoot/windows/test-client.ps1" -Directory $directory -Test $test -Phase $phase
}
