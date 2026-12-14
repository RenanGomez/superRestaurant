#requires -Version 5.1
<#
.SYNOPSIS
  First-boot gate for OL-80/M-30: starts the installed product and measures
  Iniciar -> /estado with every service healthy.

.DESCRIPTION
  Starts "Iniciar superRestaurant.bat" hidden, polls http://127.0.0.1:8440/estado
  until the page reports six services "En marcha" (or the timeout elapses),
  records the elapsed time and stops the product. On failure it dumps the tail
  of every data/logs/*.log file so the CI artifact explains what broke.
  With -KeepRunning the product stays up after a pass (OL-81 seeds and drives
  it over the real install); the caller stops it with Detener.bat.
#>
[CmdletBinding()]
param(
  [string]$InstallDir = 'C:\superRestaurant',
  [int]$TimeoutSeconds = 90,
  [string]$JsonOut,
  [switch]$KeepRunning
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0

$result = [ordered]@{
  status        = 'failed'
  installDir    = $InstallDir
  timeoutSeconds = $TimeoutSeconds
  elapsedMs     = $null
  estado        = $null
  servicesUp    = 0
  errors        = @()
  logs          = [ordered]@{}
}

function Save-Logs {
  $logsDir = Join-Path $InstallDir 'data\logs'
  if (-not (Test-Path -LiteralPath $logsDir)) { return }
  foreach ($file in Get-ChildItem -LiteralPath $logsDir -Filter '*.log' -ErrorAction SilentlyContinue) {
    $tail = Get-Content -LiteralPath $file.FullName -Tail 40 -ErrorAction SilentlyContinue
    $result.logs[$file.Name] = @($tail)
  }
}

function Stop-Product {
  $stop = Join-Path $InstallDir 'Detener.bat'
  if (Test-Path -LiteralPath $stop) {
    try {
      $process = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', "`"$stop`"" -Wait -PassThru -NoNewWindow
      $null = $process
    } catch {
      $result.errors += "stop failed: $($_.Exception.Message)"
    }
  }
}

try {
  $launcher = Join-Path $InstallDir 'Iniciar superRestaurant.bat'
  if (-not (Test-Path -LiteralPath $launcher)) { throw "launcher not found: $launcher" }

  $watch = [System.Diagnostics.Stopwatch]::StartNew()
  $launcherOut = Join-Path $InstallDir 'data\logs\launcher.out.log'
  $launcherErr = Join-Path $InstallDir 'data\logs\launcher.err.log'
  Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', "`"$launcher`"" -WindowStyle Hidden `
    -WorkingDirectory $InstallDir `
    -RedirectStandardOutput $launcherOut -RedirectStandardError $launcherErr | Out-Null

  $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
  while ([DateTime]::UtcNow -lt $deadline) {
    try {
      $response = Invoke-WebRequest -Uri 'http://127.0.0.1:8440/estado' -UseBasicParsing -TimeoutSec 5
      $body = [string]$response.Content
      $up = ([regex]::Matches($body, ': En marcha"')).Count
      $broken = ([regex]::Matches($body, 'Con problemas"|Detenido"')).Count
      if ($up -ge 6 -and $broken -eq 0) {
        $watch.Stop()
        $result.status = 'passed'
        $result.elapsedMs = [int]$watch.ElapsedMilliseconds
        $result.servicesUp = $up
        $result.estado = $body
        break
      }
      $result.servicesUp = $up
      $result.estado = $body
    } catch {
      $result.errors += $_.Exception.Message
      if ($result.errors.Count -gt 30) { $result.errors = @($result.errors[-30..-1]) }
    }
    Start-Sleep -Seconds 2
  }
  $watch.Stop()
  if ($null -eq $result.elapsedMs) { $result.elapsedMs = [int]$watch.ElapsedMilliseconds }
  if ($result.status -ne 'passed') {
    Save-Logs
    throw "product did not reach six healthy services within $TimeoutSeconds s (last: $($result.servicesUp))"
  }
}
catch {
  $result.status = 'failed'
  if ($result.errors.Count -eq 0) { $result.errors += $_.Exception.Message }
  Save-Logs
  Write-Error $_
}
finally {
  if ($KeepRunning -and $result.status -eq 'passed') {
    $result.servicesUp = $result.servicesUp
  } else {
    Stop-Product
  }
  if ($JsonOut) {
    $parent = Split-Path -Parent $JsonOut
    if ($parent -and -not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent | Out-Null }
    # Keep the evidence readable: store only the status marker, not the whole page.
    if ($null -ne $result.estado) {
      $result.estado = if ($result.status -eq 'passed') { 'six services En marcha' } else { ($result.estado -replace '\s+', ' ').Substring(0, [Math]::Min(500, $result.estado.Length)) }
    }
    $result | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $JsonOut -Encoding UTF8
  }
  $result | ConvertTo-Json -Depth 6 -Compress | Write-Output
}

if ($result.status -ne 'passed') { exit 1 }
exit 0
