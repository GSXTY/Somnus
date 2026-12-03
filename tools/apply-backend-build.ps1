# 把刚构建好的本地服务同步到运行目录 app\resources\backend。
#
# 为什么需要脚本：SomnusBackend.exe 和 _internal 下的 DLL 在运行时会锁定，
# 必须先完全退出 Somnus。脚本会先检查进程，未退出就只提示、不改任何文件。
#
# 用法（在仓库根目录）：
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\apply-backend-build.ps1
param(
    [string]$Source,
    [string]$Target = (Join-Path $PSScriptRoot '..\app\resources\backend')
)

$ErrorActionPreference = 'Stop'

if (-not $Source) {
    $Source = Join-Path (Split-Path -Parent $PSScriptRoot) '..\SomnusNext-Storage\artifacts\build\electron\backend\SomnusBackend'
}
$Source = (Resolve-Path -LiteralPath $Source).Path
$Target = (Resolve-Path -LiteralPath $Target).Path

if (-not (Test-Path -LiteralPath (Join-Path $Source 'SomnusBackend.exe'))) {
    throw "构建产物里没有 SomnusBackend.exe：$Source"
}
if (-not (Test-Path -LiteralPath (Join-Path $Target 'SomnusBackend.exe'))) {
    throw "目标目录不像运行目录：$Target"
}

$running = Get-Process -Name 'SomnusBackend','Somnus' -ErrorAction SilentlyContinue
if ($running) {
    Write-Host '请先完全退出 Somnus（含托盘图标），再运行本脚本。当前仍在运行：' -ForegroundColor Yellow
    foreach ($process in $running) { Write-Host ("  - {0} (PID {1})" -f $process.ProcessName, $process.Id) }
    exit 1
}

# 保留用户自己的配置文件（.env 不随构建产物覆盖）。
$envFile = Join-Path $Target '.env'
$envBackup = $null
if (Test-Path -LiteralPath $envFile) {
    $envBackup = [System.IO.File]::ReadAllBytes($envFile)
}

Write-Host "同步 _internal…"
& robocopy $Source $Target /E /NFL /NDL /NJH /NJS /NP /R:2 /W:1 | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy 失败，退出码 $LASTEXITCODE" }

if ($null -ne $envBackup) {
    [System.IO.File]::WriteAllBytes($envFile, $envBackup)
    Write-Host "已保留目标目录的 .env"
}

# Verify every new build file, not just the executable. Existing profile .env is preserved.
function Get-BackendSha256([string]$LiteralPath) {
    $algorithm = [System.Security.Cryptography.SHA256]::Create()
    $stream = [System.IO.File]::OpenRead($LiteralPath)
    try { return ([System.BitConverter]::ToString($algorithm.ComputeHash($stream))).Replace('-', '') }
    finally { $stream.Dispose(); $algorithm.Dispose() }
}
$verifiedFiles = @{}
foreach ($buildFile in Get-ChildItem -LiteralPath $Source -Recurse -File) {
    $relativeFile = $buildFile.FullName.Substring($Source.TrimEnd([char]92).Length + 1)
    if ($relativeFile -eq '.env') { continue }
    $installedFile = Join-Path $Target $relativeFile
    if (-not (Test-Path -LiteralPath $installedFile -PathType Leaf)) {
        throw "Missing installed backend file: $relativeFile"
    }
    $buildHash = Get-BackendSha256 $buildFile.FullName
    $installedHash = Get-BackendSha256 $installedFile
    if ($buildHash -ne $installedHash) { throw "Backend checksum mismatch: $relativeFile" }
    $verifiedFiles[$relativeFile] = $installedHash
}
$verification = @{
    verifiedAt = (Get-Date).ToUniversalTime().ToString('o')
    source = $Source
    count = $verifiedFiles.Count
    files = $verifiedFiles
}
$verification | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $Target 'somnus-backend-verification.json') -Encoding UTF8
Write-Host ("Verified {0} installed backend files against the new build." -f $verifiedFiles.Count)

$exe = Get-Item -LiteralPath (Join-Path $Target 'SomnusBackend.exe')
Write-Host ("完成：{0} · {1:N1} MB · {2}" -f $exe.Name, ($exe.Length / 1MB), $exe.LastWriteTime) -ForegroundColor Green
Write-Host '现在可以重新启动 Somnus。'
