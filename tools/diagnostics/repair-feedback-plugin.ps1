# Explicit repair of one installer-shipped plugin link. Default is a read-only plan.
[CmdletBinding()]
param(
    [string]$ProfileDirectory = (Join-Path $env:APPDATA 'VVFLY\SomnusNext\engine\harness\profiles\desktop'),
    [string]$InstallDirectory = (Join-Path $PSScriptRoot '..\..\app'),
    [Parameter(Mandatory=$true)][string]$PreviousInstallDirectory,
    [switch]$Apply
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$id = '@local/somnus-feedback-plugin'
$profile = [IO.Path]::GetFullPath($ProfileDirectory)
$old = [IO.Path]::GetFullPath((Join-Path $PreviousInstallDirectory 'resources\bundles\somnus-feedback')).TrimEnd('\')
$new = [IO.Path]::GetFullPath((Join-Path $InstallDirectory 'resources\bundles\somnus-feedback')).TrimEnd('\')
$file = Join-Path $profile 'package.json'
$link = Join-Path $profile 'node_modules\@local\somnus-feedback-plugin'

function Assert-PhysicalAncestors([string]$Path) {
    for ($current = [IO.Path]::GetFullPath($Path); $current; $current = [IO.Path]::GetDirectoryName($current)) {
        $item = Get-Item -LiteralPath $current -Force
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Linked ancestor requires manual review: $current" }
    }
}
function Assert-Junction([string]$Expected) {
    $item = Get-Item -LiteralPath $link -Force
    if ($item.LinkType -ne 'Junction' -or @($item.Target).Count -ne 1 -or [IO.Path]::GetFullPath([string]$item.Target).TrimEnd('\') -ne $Expected) {
        throw 'Feedback junction does not match the explicitly selected installation.'
    }
}
function Assert-UnchangedManifest {
    if ([Convert]::ToBase64String([IO.File]::ReadAllBytes($file)) -ne [Convert]::ToBase64String($bytes)) {
        throw 'Manifest changed concurrently; no overwrite performed.'
    }
}
if ($old -eq $new) { throw 'Old and new installation directories must differ.' }
Assert-PhysicalAncestors $profile
Assert-PhysicalAncestors $file
Assert-PhysicalAncestors (Split-Path $link)
Assert-PhysicalAncestors $new
$target = Get-Content -LiteralPath (Join-Path $new 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if ($target.name -ne $id -or -not (Test-Path -LiteralPath (Join-Path $new 'dist\client.js') -PathType Leaf)) { throw 'Target feedback bundle is invalid.' }
$bytes = [IO.File]::ReadAllBytes($file)
$manifest = [Text.Encoding]::UTF8.GetString($bytes).TrimStart([char]0xFEFF) | ConvertFrom-Json
$dependency = $manifest.dependencies.PSObject.Properties[$id]
if (-not $dependency -or $dependency.Value -ne ('link:' + $old.Replace('\','/')) -or $manifest.dsh.profile.bundles -notcontains $id) {
    throw 'Enabled dependency does not match the explicitly selected previous installation.'
}
Assert-Junction $old
if (-not $Apply) {
    [pscustomobject]@{ action='plan'; plugin=$id; previous=$old; target=$new; profilesChanged=$false }
    return
}
if (Get-Process -Name Somnus,SomnusBackend -ErrorAction SilentlyContinue) { throw 'Exit Somnus, including its tray icon, before applying.' }
$backup = Join-Path $profile ('.feedback-link-backup-' + [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ'))
New-Item -ItemType Directory -Path $backup | Out-Null
[IO.File]::WriteAllBytes((Join-Path $backup 'package.json'), $bytes)
@{link=$link;previous=$old;target=$new} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $backup 'link-target.json') -Encoding UTF8
$pending = Join-Path $profile ('package.json.relink-' + [Guid]::NewGuid().ToString('N'))
$removed=$false; $replaced=$false
try {
    Assert-Junction $old
    Assert-UnchangedManifest
    # Nonrecursive deletion removes only the checked junction, never its target.
    [IO.Directory]::Delete($link,$false); $removed=$true
    New-Item -ItemType Junction -Path $link -Target $new | Out-Null
    $dependency.Value = 'link:' + $new.Replace('\','/')
    [IO.File]::WriteAllText($pending,($manifest | ConvertTo-Json -Depth 100),(New-Object Text.UTF8Encoding $false))
    # Windows PowerShell 5 converts a null backup path to an invalid empty path.
    [IO.File]::Replace($pending,$file,(Join-Path $backup 'package-replaced.json')); $replaced=$true
    $installedBytes=[IO.File]::ReadAllBytes($file)
    Assert-Junction $new
    $verified=Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($verified.dependencies.PSObject.Properties[$id].Value -ne ('link:'+$new.Replace('\','/'))) { throw 'Manifest verification failed.' }
    [pscustomobject]@{action='repaired';plugin=$id;backup=$backup}
} catch {
    $failure=$_
    try {
        if ($removed) {
            if (Test-Path -LiteralPath $link) { Assert-Junction $new; [IO.Directory]::Delete($link,$false) }
            New-Item -ItemType Junction -Path $link -Target $old | Out-Null
        }
        if ($replaced) {
            if ([Convert]::ToBase64String([IO.File]::ReadAllBytes($file)) -ne [Convert]::ToBase64String($installedBytes)) { throw 'External manifest change preserved; restore backup after manual review.' }
            [IO.File]::WriteAllBytes($file,$bytes)
        }
    } catch { throw "Rollback requires review. Backup: $backup. $($_.Exception.Message)" }
    throw $failure
} finally {
    if (Test-Path -LiteralPath $pending -PathType Leaf) { [IO.File]::Delete($pending) }
}

