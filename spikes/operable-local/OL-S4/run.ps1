$ErrorActionPreference = 'Stop'

$scriptDir = $PSScriptRoot
$tmpRoot = "C:\tmp\ol-spikes\OL-S4"
$caDir = Join-Path $tmpRoot "ca"
$storageDir = Join-Path $tmpRoot "storage"
$logsDir = Join-Path $tmpRoot "logs"
$caddyExe = Join-Path $tmpRoot "bin\caddy\caddy.exe"
$cloudflaredExe = Join-Path $tmpRoot "bin\cloudflared.exe"
$nodeExe = "C:\Users\Emmanuel G\AppData\Local\Programs\node24\node.exe"
$caddyfile = Join-Path $scriptDir "Caddyfile"
$rootCrt = Join-Path $caDir "root.crt"

# Usar curl de Windows (System32) para evitar stderr de libcurl debug de Git
$winCurl = Join-Path $env:WINDIR "System32\curl.exe"
$curlExe = if (Test-Path $winCurl) { $winCurl } else { "curl.exe" }

function Invoke-Curl {
    param([string[]]$CurlArgs)
    $prev = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $out = & $curlExe @CurlArgs 2>&1
        $code = $LASTEXITCODE
        return @{ ExitCode = $code; Output = ($out -join "`n").Trim() }
    } finally {
        $ErrorActionPreference = $prev
    }
}

if (-not (Test-Path $caddyExe)) { throw "Falta $caddyExe" }
if (-not (Test-Path $cloudflaredExe)) { throw "Falta $cloudflaredExe" }
if (-not (Test-Path $nodeExe)) { throw "Falta $nodeExe" }

New-Item -ItemType Directory -Force -Path $caDir, (Join-Path $storageDir "catalog-images"), $logsDir | Out-Null
Set-Content -Path (Join-Path $storageDir "catalog-images\sample.txt") -Value "storage ok" -NoNewline -Encoding UTF8

function Wait-TcpPort {
    param([int]$Port, [int]$TimeoutSec = 15)
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        try {
            $client = New-Object System.Net.Sockets.TcpClient
            $iar = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
            if ($iar.AsyncWaitHandle.WaitOne(200, $false) -and $client.Connected) {
                $client.Close()
                return $true
            }
            $client.Close()
        } catch {}
        Start-Sleep -Milliseconds 150
    }
    return $false
}

$procs = @()
try {
    Write-Output "== 1. Generando CA local y certificado de servidor =="
    & $nodeExe (Join-Path $scriptDir "make-ca.mjs") $caDir

    Write-Output "== 2. Validando Caddyfile =="
    & $caddyExe validate --config $caddyfile --adapter caddyfile

    Write-Output "== 3. Iniciando stubs y Caddy =="
    $stubsOut = Join-Path $logsDir "stubs.out.log"
    $stubsErr = Join-Path $logsDir "stubs.err.log"
    $stubsScript = Join-Path $scriptDir "stubs.mjs"
    $stubsProc = Start-Process -FilePath $nodeExe -ArgumentList "`"$stubsScript`"" `
        -PassThru -WindowStyle Hidden -RedirectStandardOutput $stubsOut -RedirectStandardError $stubsErr
    $procs += $stubsProc

    foreach ($p in @(3000, 9999, 3001, 3002)) {
        if (-not (Wait-TcpPort -Port $p -TimeoutSec 10)) {
            $errTxt = if (Test-Path $stubsErr) { Get-Content $stubsErr -Tail 20 | Out-String } else { "" }
            throw "Stub no abrio puerto $p`n$errTxt"
        }
    }

    $caddyOut = Join-Path $logsDir "caddy.out.log"
    $caddyErr = Join-Path $logsDir "caddy.err.log"
    $caddyProc = Start-Process -FilePath $caddyExe -ArgumentList @("run", "--config", "`"$caddyfile`"", "--adapter", "caddyfile") `
        -PassThru -WindowStyle Hidden -RedirectStandardOutput $caddyOut -RedirectStandardError $caddyErr
    $procs += $caddyProc

    foreach ($p in @(8443, 8444, 8445)) {
        if (-not (Wait-TcpPort -Port $p -TimeoutSec 10)) {
            $errTxt = if (Test-Path $caddyErr) { Get-Content $caddyErr -Tail 20 | Out-String } else { "" }
            throw "Caddy no abrio puerto $p`n$errTxt"
        }
    }

    Write-Output "== 4. Verificando rutas locales con --cacert =="
    $webRes = Invoke-Curl @("-fsS", "--ssl-no-revoke", "--cacert", $rootCrt, "https://localhost:8443/")
    if ($webRes.ExitCode -ne 0 -or $webRes.Output -ne "web ok") { throw "Web inesperado (exit=$($webRes.ExitCode)): $($webRes.Output)" }

    $authRes = Invoke-Curl @("-fsS", "--ssl-no-revoke", "--cacert", $rootCrt, "https://localhost:8444/auth/v1/health")
    if ($authRes.ExitCode -ne 0 -or $authRes.Output -ne "auth ok") { throw "Auth inesperado (exit=$($authRes.ExitCode)): $($authRes.Output)" }

    $storageRes = Invoke-Curl @("-fsS", "--ssl-no-revoke", "--cacert", $rootCrt, "https://localhost:8444/storage/v1/object/public/catalog-images/sample.txt")
    if ($storageRes.ExitCode -ne 0 -or $storageRes.Output -ne "storage ok") { throw "Storage inesperado (exit=$($storageRes.ExitCode)): $($storageRes.Output)" }

    $apiRes = Invoke-Curl @("-fsS", "--ssl-no-revoke", "--cacert", $rootCrt, "https://localhost:8444/algo")
    if ($apiRes.ExitCode -ne 0) { throw "API fallo (exit=$($apiRes.ExitCode)): $($apiRes.Output)" }
    $apiResp = $apiRes.Output | ConvertFrom-Json
    if ($apiResp.service -ne "api") { throw "API inesperado: $($apiRes.Output)" }

    $kdsRes = Invoke-Curl @("-fsS", "--ssl-no-revoke", "--cacert", $rootCrt, "https://localhost:8445/")
    if ($kdsRes.ExitCode -ne 0 -or $kdsRes.Output -ne "kds ok") { throw "KDS inesperado (exit=$($kdsRes.ExitCode)): $($kdsRes.Output)" }

    Write-Output "OK 3 rutas locales (:8443 web='$($webRes.Output)', :8444 auth='$($authRes.Output)' storage='$($storageRes.Output)' api='$($apiResp.service)', :8445 kds='$($kdsRes.Output)')"

    Write-Output "== 5. Verificando rechazo sin --cacert =="
    $noCaRes = Invoke-Curl @("-sS", "--ssl-no-revoke", "https://localhost:8444/auth/v1/health")
    if ($noCaRes.ExitCode -eq 0) {
        throw "ERROR: curl sin --cacert tuvo exito; la CA podria estar instalada en el almacen"
    }
    $firstLine = ($noCaRes.Output -split "`n" | Select-Object -First 1)
    Write-Output "OK rechazo sin CA (exit=$($noCaRes.ExitCode)): $firstLine"

    Write-Output "== 6. Iniciando quick tunnel de cloudflared (--origin-ca-pool) =="
    $cfOut = Join-Path $logsDir "cloudflared.out.log"
    $cfErr = Join-Path $logsDir "cloudflared.err.log"
    Remove-Item -Force -ErrorAction SilentlyContinue $cfOut, $cfErr
    $cfProc = Start-Process -FilePath $cloudflaredExe `
        -ArgumentList @("tunnel", "--url", "https://localhost:8444", "--origin-ca-pool", "`"$rootCrt`"", "--no-autoupdate") `
        -PassThru -WindowStyle Hidden -RedirectStandardOutput $cfOut -RedirectStandardError $cfErr
    $procs += $cfProc

    $tunnelUrl = $null
    $registered = $false
    $deadline = (Get-Date).AddSeconds(30)
    while ((Get-Date) -lt $deadline) {
        $logText = ""
        if (Test-Path $cfErr) { $logText += (Get-Content $cfErr -Raw -ErrorAction SilentlyContinue) }
        if (Test-Path $cfOut) { $logText += "`n" + (Get-Content $cfOut -Raw -ErrorAction SilentlyContinue) }
        if (-not $tunnelUrl -and $logText -match "(https://[a-z0-9-]+\.trycloudflare\.com)") {
            $tunnelUrl = $matches[1]
        }
        if ($logText -match "Registered tunnel connection") {
            $registered = $true
        }
        if ($tunnelUrl -and $registered) { break }
        if ($cfProc.HasExited) { break }
        Start-Sleep -Milliseconds 400
    }

    if (-not $tunnelUrl) {
        $tail = if (Test-Path $cfErr) { Get-Content $cfErr -Tail 20 | Out-String } else { "" }
        throw "NO VERIFICADO: cloudflared no entrego URL trycloudflare.com`n$tail"
    }
    Write-Output "Tunnel URL: $tunnelUrl (registered=$registered)"

    # Esperar propagacion DNS consultando 1.1.1.1 antes de llamar curl (evita cache negativo NXDOMAIN de Windows)
    $tunnelHost = ([uri]$tunnelUrl).Host
    $resolvedIp = $null
    for ($dnsTry = 1; $dnsTry -le 15; $dnsTry++) {
        $dnsRec = Resolve-DnsName -Name $tunnelHost -Type A -Server 1.1.1.1 -DnsOnly -ErrorAction SilentlyContinue |
            Where-Object { $_.IPAddress } | Select-Object -First 1
        if ($dnsRec) {
            $resolvedIp = $dnsRec.IPAddress
            break
        }
        Start-Sleep -Seconds 1
    }

    $resolveArgs = if ($resolvedIp) { @("--resolve", "${tunnelHost}:443:${resolvedIp}") } else { @() }
    $pubAuthRes = $null
    $pubApiRes = $null
    for ($attempt = 1; $attempt -le 10; $attempt++) {
        $pubAuthRes = Invoke-Curl ($resolveArgs + @("-fsS", "$tunnelUrl/auth/v1/health"))
        if ($pubAuthRes.ExitCode -eq 0 -and $pubAuthRes.Output -eq "auth ok") {
            $pubApiRes = Invoke-Curl ($resolveArgs + @("-fsS", "$tunnelUrl/algo"))
            break
        }
        Start-Sleep -Seconds 2
    }

    if (-not $pubAuthRes -or $pubAuthRes.ExitCode -ne 0 -or $pubAuthRes.Output -ne "auth ok") {
        throw "Fallo /auth/v1/health por tunel (exit=$($pubAuthRes.ExitCode)): $($pubAuthRes.Output)"
    }
    if (-not $pubApiRes -or $pubApiRes.ExitCode -ne 0) {
        throw "Fallo /algo por tunel (exit=$($pubApiRes.ExitCode)): $($pubApiRes.Output)"
    }
    $pubApi = $pubApiRes.Output | ConvertFrom-Json
    if ($pubApi.service -ne "api") {
        throw "Fallo /algo por tunel: $($pubApiRes.Output)"
    }
    if ([string]::IsNullOrWhiteSpace($pubApi.cfConnectingIp)) {
        throw "Cabecera CF-Connecting-IP ausente en respuesta del stub API: $($pubApiRes.Output)"
    }

    Write-Output "OK ruta publica por tunel ($tunnelUrl/auth/v1/health='$($pubAuthRes.Output)', /algo service='$($pubApi.service)')"
    Write-Output "OK cabecera CF-Connecting-IP visible (CF-Connecting-IP='$($pubApi.cfConnectingIp)', X-Forwarded-For='$($pubApi.xForwardedFor)')"
}
finally {
    Write-Output "== 7. Limpiando procesos =="
    foreach ($p in $procs) {
        if ($p -and -not $p.HasExited) {
            Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
        }
    }
    Start-Sleep -Milliseconds 300
}
