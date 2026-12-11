# Synthetic ordinary-file tests; never access a real Somnus profile.
$ErrorActionPreference='Stop'
$script=Join-Path $PSScriptRoot 'repair-feedback-plugin.ps1'
$tokens=$null; $errors=$null
[Management.Automation.Language.Parser]::ParseFile($script,[ref]$tokens,[ref]$errors) | Out-Null
if ($errors.Count) { throw ($errors | Out-String) }
$root=Join-Path $env:TEMP ('somnus-feedback-repair-test-'+[Guid]::NewGuid().ToString('N'))
$profile=Join-Path $root 'profile'
$target=Join-Path $root 'new/resources/bundles/somnus-feedback'
[IO.Directory]::CreateDirectory($profile) | Out-Null
[IO.Directory]::CreateDirectory((Join-Path $profile 'node_modules/@local')) | Out-Null
[IO.Directory]::CreateDirectory((Join-Path $target 'dist')) | Out-Null
$file=Join-Path $profile 'package.json'
[IO.File]::WriteAllText($file,'{"dependencies":{},"dsh":{"profile":{"bundles":[]}},"preserved":"synthetic"}')
[IO.File]::WriteAllText((Join-Path $target 'package.json'),'{"name":"@local/somnus-feedback-plugin"}')
[IO.File]::WriteAllText((Join-Path $target 'dist/client.js'),'/* synthetic */')
$before=[IO.File]::ReadAllText($file)
$rejected=$false
try {
    & $script -ProfileDirectory $profile -InstallDirectory (Join-Path $root 'new') -PreviousInstallDirectory (Join-Path $root 'old')
} catch {
    if ($_.Exception.Message -notlike '*Enabled dependency does not match*') { throw }
    $rejected=$true
}
if (-not $rejected -or [IO.File]::ReadAllText($file) -ne $before) { throw 'Unexpected profile identity was not refused without mutation.' }
# Exercise the same non-null replacement API on Windows PowerShell 5.
$pending=Join-Path $root 'pending.json'
$backup=Join-Path $root 'package-replaced.json'
[IO.File]::WriteAllText($pending,'replacement')
[IO.File]::Replace($pending,$file,$backup)
if ([IO.File]::ReadAllText($file) -ne 'replacement' -or [IO.File]::ReadAllText($backup) -ne $before) { throw 'Atomic replacement/backup verification failed.' }
# Simulate rollback from the retained original manifest.
[IO.File]::WriteAllText($file,[IO.File]::ReadAllText($backup))
if ([IO.File]::ReadAllText($file) -ne $before) { throw 'Manifest rollback verification failed.' }
Write-Output ('PASS PowerShell '+$PSVersionTable.PSVersion+': syntax, refused identity, atomic replacement, backup and manifest restore.')

