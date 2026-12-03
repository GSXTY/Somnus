# Repair the desktop window geometry before launch.
# Somnus and DSH NEXT share ~/.dsh, so both write desktop-window-state.json.
# A hidden coordinate such as -25600 makes the next launch show no window.
param(
  [string]$StateFile = (Join-Path $env:USERPROFILE '.dsh\desktop-window-state.json')
)

$ErrorActionPreference = 'Continue'

try {
  Add-Type -AssemblyName System.Windows.Forms -ErrorAction Stop
  $screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
} catch {
  $screen = [pscustomobject]@{ Width = 1920; Height = 1080 }
}

$safeWidth  = [Math]::Min(1320, $screen.Width - 80)
$safeHeight = [Math]::Min(830, $screen.Height - 80)
if ($safeWidth -lt 800)  { $safeWidth = 800 }
if ($safeHeight -lt 600) { $safeHeight = 600 }

if (-not (Test-Path -LiteralPath $StateFile)) {
  Write-Output 'window-state: file missing, nothing to do'
  exit 0
}

try {
  $state = (Get-Content -LiteralPath $StateFile -Raw -Encoding UTF8) | ConvertFrom-Json
} catch {
  Write-Output ('window-state: unreadable JSON, will reset: ' + $_.Exception.Message)
  $state = $null
}

$bounds = $null
if ($state -and $state.bounds) { $bounds = $state.bounds }

if ($bounds) {
  $x = [int]$bounds.x
  $y = [int]$bounds.y
  $w = [int]$bounds.width
  $h = [int]$bounds.height
  $offscreen = ($x -lt -100) -or ($y -lt -100) -or ($x -gt ($screen.Width - 200)) -or ($y -gt ($screen.Height - 200))
  $tiny = ($w -lt 600) -or ($h -lt 400)
  if (-not ($offscreen -or $tiny)) {
    Write-Output ("window-state: ok (x={0} y={1} {2}x{3}), left unchanged" -f $x, $y, $w, $h)
    exit 0
  }
  Write-Output ("window-state: bad (x={0} y={1} {2}x{3}), resetting" -f $x, $y, $w, $h)
}

$fixed = [ordered]@{
  version   = 1
  bounds    = [ordered]@{ x = 40; y = 30; width = $safeWidth; height = $safeHeight }
  maximized = $false
}
$backup = "$StateFile.bak-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
Copy-Item -LiteralPath $StateFile -Destination $backup -Force -ErrorAction SilentlyContinue
$text = ($fixed | ConvertTo-Json -Depth 4)
[System.IO.File]::WriteAllText($StateFile, $text, (New-Object System.Text.UTF8Encoding($false)))
Write-Output ("window-state: reset to 40,30 {0}x{1} (backup {2})" -f $safeWidth, $safeHeight, (Split-Path $backup -Leaf))
