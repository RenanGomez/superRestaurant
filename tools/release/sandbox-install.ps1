#requires -Version 5.1
<#
.SYNOPSIS
  Clean-install harness for the superRestaurant Inno Setup package (OL-80 / M-30).

.DESCRIPTION
  Runs setup.exe silently, verifies the installed layout (app\<version>, app\current
  junction, data directories, .bat launchers and shortcuts), installs a data sentinel,
  runs the uninstaller and verifies that app\runtime are gone while data\ survives.

  It verifies packaging and installation, not that the bundled services boot: pair it
  with the real bundle when the first-run wiring exists (see docs/agentic/deepseek).

.PARAMETER SetupExe
  Path to superRestaurant-<version>-setup.exe.

.PARAMETER Version
  Numeric application version used to compile the installer (e.g. 1.0.0).

.PARAMETER InstallDir
  Install root created by the installer. Defaults to C:\superRestaurant.

.PARAMETER Force
  Remove a previous install root (running its uninstaller first) before installing.

.PARAMETER JsonOut
  Optional path to write the machine-readable result summary.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$SetupExe,
  [Parameter(Mandatory = $true)][string]$Version,
  [string]$InstallDir = 'C:\superRestaurant',
  [switch]$Force,
  [switch]$KeepInstalled,
  [string]$JsonOut
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0

$result = [ordered]@{
  status        = 'failed'
  setupExe      = $null
  version       = $Version
  installDir    = $InstallDir
  installMs     = $null
  uninstallMs   = $null
  checks        = [ordered]@{}
  errors        = @()
}

function Fail([string]$message) {
  $result.errors += $message
  throw $message
}

function Assert-True([bool]$condition, [string]$name, [string]$detail) {
  if (-not $condition) {
    $result.checks[$name] = 'failed'
    Fail "check failed: $name ($detail)"
  }
  $result.checks[$name] = 'ok'
}

function Get-ShortcutTarget([string]$path) {
  $shell = New-Object -ComObject WScript.Shell
  return $shell.CreateShortcut($path).TargetPath
}

function Stop-InstallExit([string]$exe, [string]$arguments, [string]$what) {
  $process = Start-Process -FilePath $exe -ArgumentList $arguments -Wait -PassThru -NoNewWindow
  if ($process.ExitCode -ne 0) {
    Fail "$what exited with code $($process.ExitCode)"
  }
}

try {
  $setup = (Resolve-Path -LiteralPath $SetupExe).Path
  $result.setupExe = $setup
  Assert-True (Test-Path -LiteralPath $setup -PathType Leaf) 'setup-exists' $setup

  $root = [System.IO.Path]::GetFullPath($InstallDir)
  if (Test-Path -LiteralPath $root) {
    $uninstaller = Get-ChildItem -LiteralPath $root -Filter 'unins*.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($null -ne $uninstaller) {
      Stop-InstallExit $uninstaller.FullName '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' 'previous uninstaller'
    }
    if ($Force) {
      Remove-Item -LiteralPath $root -Recurse -Force
    } else {
      Fail "install root already exists: $root (pass -Force to replace it)"
    }
  }

  $desktopShortcut = Join-Path ([Environment]::GetFolderPath('Desktop')) 'superRestaurant.lnk'
  $startMenuGroup = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\superRestaurant'
  Remove-Item -LiteralPath $desktopShortcut -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $startMenuGroup -Recurse -Force -ErrorAction SilentlyContinue

  $watch = [System.Diagnostics.Stopwatch]::StartNew()
  Stop-InstallExit $setup '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /TASKS="desktopicon"' 'setup.exe'
  $watch.Stop()
  $result.installMs = [int]$watch.ElapsedMilliseconds

  $versionDir = Join-Path $root "app\$Version"
  $currentDir = Join-Path $root 'app\current'
  Assert-True (Test-Path -LiteralPath $versionDir -PathType Container) 'app-version-dir' $versionDir
  Assert-True (Test-Path -LiteralPath (Join-Path $versionDir 'api')) 'app-api-part' 'api'
  Assert-True (Test-Path -LiteralPath (Join-Path $versionDir 'web')) 'app-web-part' 'web'
  Assert-True (Test-Path -LiteralPath (Join-Path $versionDir 'kds')) 'app-kds-part' 'kds'
  Assert-True (Test-Path -LiteralPath (Join-Path $versionDir 'local-host')) 'app-local-host-part' 'local-host'
  Assert-True (Test-Path -LiteralPath (Join-Path $versionDir 'sql')) 'app-sql-part' 'sql'
  Assert-True (Test-Path -LiteralPath (Join-Path $root 'INVENTARIO.sha256') -PathType Leaf) 'inventory' 'INVENTARIO.sha256'
  Assert-True (Test-Path -LiteralPath (Join-Path $root 'Iniciar superRestaurant.bat') -PathType Leaf) 'launcher-bat' 'Iniciar superRestaurant.bat'

  foreach ($part in @('pgdata', 'storage', 'config', 'logs', 'backups', 'ca')) {
    Assert-True (Test-Path -LiteralPath (Join-Path $root "data\$part") -PathType Container) "data-$part" "data\$part"
  }
  foreach ($runtimePart in @('node', 'pgsql', 'gotrue', 'caddy', 'cloudflared')) {
    Assert-True (Test-Path -LiteralPath (Join-Path $root "runtime\$runtimePart") -PathType Container) "runtime-$runtimePart" "runtime\$runtimePart"
  }

  $currentItem = Get-Item -LiteralPath $currentDir -Force
  Assert-True ($currentItem.LinkType -eq 'Junction') 'current-junction' "LinkType=$($currentItem.LinkType)"
  Assert-True ($null -ne $currentItem.Target -and @($currentItem.Target).Count -gt 0) 'current-target' 'junction target'

  $launcher = Join-Path $root 'Iniciar superRestaurant.bat'
  Assert-True (Test-Path -LiteralPath $desktopShortcut -PathType Leaf) 'desktop-shortcut' $desktopShortcut
  $desktopTarget = Get-ShortcutTarget $desktopShortcut
  Assert-True ($desktopTarget -eq $launcher) 'desktop-shortcut-target' "target=$desktopTarget expected=$launcher"
  foreach ($name in @('Iniciar superRestaurant.lnk', 'Detener superRestaurant.lnk', 'Estado.lnk', 'Desinstalar superRestaurant.lnk')) {
    $shortcut = Join-Path $startMenuGroup $name
    Assert-True (Test-Path -LiteralPath $shortcut -PathType Leaf) "start-menu-$($name -replace '\.lnk$', '')" $shortcut
  }
  $startMenuTargets = @{
    'Iniciar superRestaurant.lnk' = 'Iniciar superRestaurant.bat'
    'Detener superRestaurant.lnk' = 'Detener.bat'
    'Estado.lnk'                  = 'Estado.bat'
  }
  foreach ($name in $startMenuTargets.Keys) {
    $target = Get-ShortcutTarget (Join-Path $startMenuGroup $name)
    $expected = Join-Path $root $startMenuTargets[$name]
    Assert-True ($target -eq $expected) "start-menu-target-$($name -replace '\.lnk$', '')" "target=$target expected=$expected"
  }

  $result.checks['keep-installed'] = if ($KeepInstalled) { 'ok' } else { 'skipped' }
  if (-not $KeepInstalled) {
    $sentinel = Join-Path $root 'data\pgdata\clean-install-sentinel.txt'
    Set-Content -LiteralPath $sentinel -Value 'keep-me' -Encoding Ascii
    Assert-True (Test-Path -LiteralPath $sentinel -PathType Leaf) 'sentinel-written' $sentinel

    $uninstaller = Get-ChildItem -LiteralPath $root -Filter 'unins*.exe' | Select-Object -First 1
    if ($null -eq $uninstaller) { Fail "uninstaller not found in $root" }
    $watch = [System.Diagnostics.Stopwatch]::StartNew()
    Stop-InstallExit $uninstaller.FullName '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' 'uninstaller'
    $watch.Stop()
    $result.uninstallMs = [int]$watch.ElapsedMilliseconds

    Assert-True (-not (Test-Path -LiteralPath (Join-Path $root 'app'))) 'uninstall-removed-app' 'app'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $root 'runtime'))) 'uninstall-removed-runtime' 'runtime'
    Assert-True (-not (Test-Path -LiteralPath $desktopShortcut)) 'uninstall-removed-desktop-shortcut' $desktopShortcut
    Assert-True (-not (Test-Path -LiteralPath $startMenuGroup)) 'uninstall-removed-start-menu' $startMenuGroup
    Assert-True (Test-Path -LiteralPath $sentinel -PathType Leaf) 'uninstall-kept-data' $sentinel

    Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
  }
  $result.status = 'passed'
  if ($KeepInstalled) {
    Write-Output "installer harness passed: install $($result.installMs) ms (kept installed)"
  } else {
    Write-Output "installer harness passed: install $($result.installMs) ms, uninstall $($result.uninstallMs) ms"
  }
}
catch {
  $result.status = 'failed'
  if ($result.errors.Count -eq 0) { $result.errors += $_.Exception.Message }
  Write-Error $_
}
finally {
  if ($JsonOut) {
    $json = $result | ConvertTo-Json -Depth 6
    $parent = Split-Path -Parent $JsonOut
    if ($parent -and -not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent | Out-Null }
    Set-Content -LiteralPath $JsonOut -Value $json -Encoding UTF8
  }
  $result | ConvertTo-Json -Depth 6 | Write-Output
}

if ($result.status -ne 'passed') { exit 1 }
exit 0
