[CmdletBinding()]
param(
  [string]$WorkDir = "C:\tmp\ol-spikes\OL-S1",
  [string]$CacheDir = "C:\tmp\ol-spikes\_cache",
  [string]$NodeExe = "C:\Users\Emmanuel G\AppData\Local\Programs\node24\node.exe",
  [int]$AuthPort = 9999
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..\..")).Path
$ProbeScript = Join-Path $PSScriptRoot "probe.mjs"

if (-not (Test-Path $NodeExe)) {
  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if ($nodeCmd) { $NodeExe = $nodeCmd.Source } else { throw "Node executable not found at $NodeExe or in PATH" }
}

function New-RandomSecret([int]$Bytes = 32) {
  $buf = New-Object byte[] $Bytes
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($buf) } finally { $rng.Dispose() }
  return [Convert]::ToBase64String($buf).TrimEnd("=").Replace("+", "-").Replace("/", "_")
}

function Get-FreePort([int]$MinPort = 54322, [int]$MaxPort = 54340) {
  for ($p = $MinPort; $p -le $MaxPort; $p++) {
    $listener = $null
    try {
      $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $p)
      $listener.Start()
      $listener.Stop()
      return $p
    } catch {
      if ($listener) { try { $listener.Stop() } catch {} }
    }
  }
  throw "No free port found in range $MinPort..$MaxPort"
}

New-Item -ItemType Directory -Force -Path $WorkDir | Out-Null

# 1. Locate or copy GoTrue binary (never modify _cache)
$AuthExe = Join-Path $WorkDir "auth.exe"
$CachedAuthExe = Join-Path $CacheDir "auth.exe"
if (Test-Path $CachedAuthExe) {
  Copy-Item -Force $CachedAuthExe $AuthExe
} elseif (-not (Test-Path $AuthExe)) {
  throw "auth.exe not found in $WorkDir or $CacheDir. Build supabase/auth v2.198.0 with gotrue-windows.patch.diff first."
}

# 2. Locate PostgreSQL 17 binaries (never modify _cache)
$PgBin = Join-Path $CacheDir "pgx\pgsql\bin"
if (-not (Test-Path (Join-Path $PgBin "postgres.exe"))) {
  $AltPgBin = Join-Path $WorkDir "pgsql\bin"
  if (Test-Path (Join-Path $AltPgBin "postgres.exe")) {
    $PgBin = $AltPgBin
  } else {
    throw "PostgreSQL 17 binaries not found in $PgBin or $AltPgBin"
  }
}

$InitDb = Join-Path $PgBin "initdb.exe"
$PostgresExe = Join-Path $PgBin "postgres.exe"
$PgIsReady = Join-Path $PgBin "pg_isready.exe"
$PgCtl = Join-Path $PgBin "pg_ctl.exe"
$Psql = Join-Path $PgBin "psql.exe"
$PgData = Join-Path $WorkDir "pg"
$PgOutLog = Join-Path $WorkDir "postgres.out.log"
$PgLog = Join-Path $WorkDir "postgres.log"
$PwFile = Join-Path $WorkDir "pgpass.tmp"
$AuthOutLog = Join-Path $WorkDir "auth.out.log"
$AuthErrLog = Join-Path $WorkDir "auth.err.log"

$AuthProc = $null
$PgProc = $null
$PgStarted = $false
$ExitCode = 1

try {
  # Stop any stale PG in $PgData and recreate fresh cluster
  if (Test-Path (Join-Path $PgData "postmaster.pid")) {
    $stalePid = (Get-Content (Join-Path $PgData "postmaster.pid") -TotalCount 1).Trim()
    if ($stalePid -match '^\d+$' -and (Get-Process -Id ([int]$stalePid) -ErrorAction SilentlyContinue)) {
      Write-Host "[OL-S1] Stopping stale PostgreSQL (PID $stalePid) in $PgData..."
      Start-Process -FilePath $PgCtl -ArgumentList @("-D", $PgData, "-m", "fast", "-w", "-t", "15", "stop") -Wait -WindowStyle Hidden
    }
  }
  if (Test-Path $PgData) {
    Remove-Item -Recurse -Force $PgData
  }
  if (Test-Path $PwFile) { Remove-Item -Force $PwFile }

  $PgSuperPass = New-RandomSecret 24
  $AuthAdminPass = New-RandomSecret 24
  $JwtSecret = New-RandomSecret 48
  $PgPort = Get-FreePort 54322 54340

  [System.IO.File]::WriteAllText($PwFile, $PgSuperPass, [System.Text.UTF8Encoding]::new($false))

  Write-Host "[OL-S1] Running initdb (scram-sha-256) in $PgData..."
  $initProc = Start-Process -FilePath $InitDb -ArgumentList @("-D", $PgData, "-U", "postgres", "--auth-host=scram-sha-256", "--auth-local=scram-sha-256", "--pwfile=$PwFile", "--encoding=UTF8", "--locale=C", "--no-sync") -Wait -PassThru -WindowStyle Hidden
  if ($initProc.ExitCode -ne 0) { throw "initdb failed with exit code $($initProc.ExitCode)" }
  Remove-Item -Force $PwFile

  Write-Host "[OL-S1] Starting PostgreSQL 17 on 127.0.0.1:$PgPort..."
  Add-Content -Path (Join-Path $PgData "postgresql.auto.conf") -Value "listen_addresses = '127.0.0.1'`nport = $PgPort"
  if (Test-Path $PgOutLog) { Remove-Item -Force $PgOutLog }
  if (Test-Path $PgLog) { Remove-Item -Force $PgLog }
  $PgProc = Start-Process -FilePath $PostgresExe -ArgumentList @("-D", $PgData) -RedirectStandardOutput $PgOutLog -RedirectStandardError $PgLog -PassThru -WindowStyle Hidden
  $PgReady = $false
  for ($i = 1; $i -le 60; $i++) {
    if ($PgProc.HasExited) {
      if (Test-Path $PgLog) { Get-Content $PgLog | Select-Object -Last 20 }
      throw "postgres.exe exited early with code $($PgProc.ExitCode)"
    }
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    & $PgIsReady -h 127.0.0.1 -p $PgPort -q
    $readyCode = $LASTEXITCODE
    $ErrorActionPreference = $prevEap
    if ($readyCode -eq 0) {
      $PgReady = $true
      break
    }
    Start-Sleep -Milliseconds 250
  }
  if (-not $PgReady) { throw "PostgreSQL did not become ready within 15s" }
  $PgStarted = $true

  $env:PGPASSWORD = $PgSuperPass
  Write-Host "[OL-S1] Bootstrapping database superrestaurant and Supabase Auth roles..."
  & $Psql -h 127.0.0.1 -p $PgPort -U postgres -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE superrestaurant;" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "CREATE DATABASE failed" }

  $BootstrapSql = @"
CREATE ROLE anon NOLOGIN NOINHERIT;
CREATE ROLE authenticated NOLOGIN NOINHERIT;
CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
CREATE ROLE authenticator NOINHERIT LOGIN;
CREATE ROLE supabase_auth_admin NOINHERIT CREATEROLE LOGIN PASSWORD '$AuthAdminPass';

GRANT anon TO authenticator;
GRANT authenticated TO authenticator;
GRANT service_role TO authenticator;

CREATE SCHEMA auth AUTHORIZATION supabase_auth_admin;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role, authenticator;
ALTER ROLE supabase_auth_admin SET search_path = auth, public;
"@
  $BootstrapSql | & $Psql -h 127.0.0.1 -p $PgPort -U postgres -d superrestaurant -v ON_ERROR_STOP=1 | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Bootstrap SQL failed" }

  # Configure GoTrue environment
  $AuthDbUrl = "postgres://supabase_auth_admin:$AuthAdminPass@127.0.0.1:$PgPort/superrestaurant?sslmode=disable"
  $SuperDbUrl = "postgres://postgres:$PgSuperPass@127.0.0.1:$PgPort/superrestaurant?sslmode=disable"

  $env:GOTRUE_DB_DRIVER = "postgres"
  $env:DATABASE_URL = $AuthDbUrl
  $env:GOTRUE_DB_NAMESPACE = "auth"
  $env:GOTRUE_API_HOST = "127.0.0.1"
  $env:PORT = "$AuthPort"
  $env:GOTRUE_SITE_URL = "http://127.0.0.1:3000"
  $env:API_EXTERNAL_URL = "http://127.0.0.1:$AuthPort"
  $env:GOTRUE_JWT_SECRET = $JwtSecret
  $env:GOTRUE_JWT_EXP = "3600"
  $env:GOTRUE_JWT_DEFAULT_GROUP_NAME = "authenticated"
  $env:GOTRUE_DISABLE_SIGNUP = "true"
  $env:GOTRUE_MAILER_AUTOCONFIRM = "true"
  $env:GOTRUE_EXTERNAL_EMAIL_ENABLED = "true"
  $env:GOTRUE_SECURITY_REFRESH_TOKEN_ROTATION_ENABLED = "true"
  $env:GOTRUE_SECURITY_REFRESH_TOKEN_REUSE_INTERVAL = "0"
  $env:GOTRUE_LOG_LEVEL = "info"

  if (Test-Path $AuthOutLog) { Remove-Item -Force $AuthOutLog }
  if (Test-Path $AuthErrLog) { Remove-Item -Force $AuthErrLog }

  Write-Host "[OL-S1] Starting auth.exe on 127.0.0.1:$AuthPort (auto-migrating)..."
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $AuthProc = Start-Process -FilePath $AuthExe -WorkingDirectory $WorkDir -RedirectStandardOutput $AuthOutLog -RedirectStandardError $AuthErrLog -PassThru -WindowStyle Hidden

  $Healthy = $false
  for ($i = 1; $i -le 60; $i++) {
    if ($AuthProc.HasExited) {
      Write-Host "[OL-S1] auth.exe exited early with code $($AuthProc.ExitCode)"
      if (Test-Path $AuthErrLog) { Get-Content $AuthErrLog | Select-Object -Last 30 }
      if (Test-Path $AuthOutLog) { Get-Content $AuthOutLog | Select-Object -Last 30 }
      throw "auth.exe terminated before becoming healthy"
    }
    try {
      $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$AuthPort/health" -TimeoutSec 2 -UseBasicParsing
      if ($resp.StatusCode -eq 200) {
        $sw.Stop()
        $Healthy = $true
        break
      }
    } catch {
      Start-Sleep -Milliseconds 250
    }
  }

  if (-not $Healthy) {
    throw "auth.exe did not respond 200 on /health within 15s"
  }

  Start-Sleep -Milliseconds 500
  $AuthProc.Refresh()
  $RssMb = [Math]::Round($AuthProc.WorkingSet64 / 1MB, 2)
  Write-Host "[OL-S1] auth.exe healthy in $($sw.ElapsedMilliseconds) ms | idle RSS = $RssMb MB | PG port = $PgPort"

  # Run probe.mjs
  $env:GOTRUE_URL = "http://127.0.0.1:$AuthPort"
  $env:PROBE_DATABASE_URL = $SuperDbUrl
  $env:PSQL_BIN = $Psql

  Write-Host "[OL-S1] Running node spikes/operable-local/OL-S1/probe.mjs..."
  & $NodeExe $ProbeScript
  $ExitCode = $LASTEXITCODE
} finally {
  if ($AuthProc -and -not $AuthProc.HasExited) {
    Write-Host "[OL-S1] Stopping auth.exe (PID $($AuthProc.Id))..."
    Stop-Process -Id $AuthProc.Id -Force -ErrorAction SilentlyContinue
  }
  if ($PgStarted) {
    Write-Host "[OL-S1] Stopping PostgreSQL (pg_ctl stop -m fast)..."
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    & $PgCtl -D $PgData -m fast -w -t 30 stop 2>&1 | Out-Null
    $ErrorActionPreference = $prevEap
    if ($PgProc -and -not $PgProc.HasExited) {
      $PgProc.WaitForExit(5000) | Out-Null
      if (-not $PgProc.HasExited) { Stop-Process -Id $PgProc.Id -Force -ErrorAction SilentlyContinue }
    }
  }
  if (Test-Path $PwFile) { Remove-Item -Force $PwFile -ErrorAction SilentlyContinue }
  Remove-Item Env:PGPASSWORD, Env:GOTRUE_JWT_SECRET, Env:DATABASE_URL, Env:PROBE_DATABASE_URL -ErrorAction SilentlyContinue
}

exit $ExitCode
