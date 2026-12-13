# Loop autónomo del cierre MVP 1.0 (DeepSeek V4.1 Flash)
#
# Uso normal (deja la ventana abierta; se puede cerrar la UI de OpenCode):
#   powershell -NoProfile -File tools/agentic/mvp-loop.ps1
#
# Opciones:
#   -MaxIterations 40        cuántas unidades intenta como máximo
#   -PauseSeconds 20         espera entre iteraciones
#   -Model "opencode-go/deepseek-v4.1-flash"
#
# Parar: crea el archivo .mvp-loop-stop en la raíz del repo, o Ctrl+C.
# Candado: .mvp-loop.lock evita dos loops a la vez.
#
# Cada iteración es una sesión NUEVA de OpenCode (contexto limpio) que lee
# PLAN_CIERRE_MVP_1.0.md, TODO.md, HANDOFF.md y docs/agentic/mvp-progress.json.
# Ejecuta UNA unidad, verifica, actualiza el tablero y hace commit local.
# No hace push ni toca remotos; los bloqueos de hardware/credenciales se marcan.

param(
  [int]$MaxIterations = 40,
  [int]$PauseSeconds = 20,
  [string]$Model = "opencode-go/deepseek-v4.1-flash"
)

$ErrorActionPreference = "Stop"
$repo = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $repo

$lock = Join-Path $repo ".mvp-loop.lock"
$stopFile = Join-Path $repo ".mvp-loop-stop"
$logDir = Join-Path $repo "tmp"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$sessionLog = Join-Path $logDir ("mvp-loop-" + (Get-Date -Format "yyyyMMdd-HHmmss") + ".log")

function Write-LoopLog([string]$message) {
  $line = "[{0}] {1}" -f (Get-Date -Format "HH:mm:ss"), $message
  $line | Tee-Object -FilePath $sessionLog -Append | Write-Host
}

if (Test-Path $lock) {
  $other = Get-Content $lock -ErrorAction SilentlyContinue
  Write-Host "Ya hay un loop en marcha (PID $other). Borra .mvp-loop.lock solo si estás seguro."
  exit 2
}
Set-Content -Path $lock -Value $PID

$prompt = @'
Eres el orquestador del cierre MVP 1.0 de este repositorio (superRestaurant), usando EXCLUSIVAMENTE DeepSeek V4.1 Flash. No pidas confirmación: ejecuta.

Lee primero: PLAN_CIERRE_MVP_1.0.md, TODO.md (sección "Cierre MVP 1.0"), HANDOFF.md (entradas recientes), docs/agentic/mvp-progress.json y docs/agentic/review-map-2026-12-12.md.

Ejecuta EXACTAMENTE UNA unidad de trabajo: la primera abierta según `node tools/agentic/mvp-progress-status.mjs` (te dice `next`). Si `next.status` es `blocked`, tu trabajo es desbloquearla: implementa lo que falte o demuestra con evidencia por qué es externa.

Reglas:
- «Blocked» solo vale para hardware físico, emulador Android, credenciales reales o decisión de producto. Debe llevar `external: true` y motivo concreto en el JSON. Un bloqueo sin `external` NO cierra el plan y el loop seguirá insistiendo.
- Si el entorno local falla (PostgreSQL inestable, Metro colgado), NO bloquees: mueve la verificación a CI (job de GitHub Actions), publica una rama y abre/actualiza un PR. El CI de este repo ya corre Verify, PostgreSQL verification, Playwright smoke y Compose smoke.
- Puedes hacer push de ramas `feat/*` o `docs/*` y abrir PR. PROHIBIDO push directo a main, force-push sobre main y migraciones remotas.
- Trabaja con evidencia: implementa, corre pruebas del alcance, revisa el diff. Sin corrida real no hay DONE.
- Al terminar: actualiza TODO.md, HANDOFF.md y docs/agentic/mvp-progress.json; regenera `MVP_PROGRESS.html` con `node tools/agentic/build-mvp-progress.mjs`; commit local.
- Máximo por iteración: una unidad y sus pruebas. Si se complica, deja nota y termina la iteración sin marcar verde.

Al terminar responde en 10 líneas: unidad, qué corriste, resultado, qué queda.
'@

Write-LoopLog "Loop MVP 1.0 iniciado. Repo: $repo. Modelo: $Model. Máx: $MaxIterations."

try {
  for ($i = 1; $i -le $MaxIterations; $i++) {
    if (Test-Path $stopFile) { Write-LoopLog "STOP solicitado (.mvp-loop-stop). Termino."; break }

    $statusJson = & node "$repo\tools\agentic\mvp-progress-status.mjs"
    $status = $statusJson | ConvertFrom-Json
    if ($status.finished) {
      Write-LoopLog "PLAN CERRADO: sin unidades abiertas y todo bloqueo es externo (hardware/credenciales). Cerrado=$($status.closed)% Construido=$($status.built)%."
      break
    }

    Write-LoopLog "Iteración $i/$MaxIterations · cerrado $($status.closed)% · construido $($status.built)% · siguiente: $($status.next.id) ($($status.next.wave)) $($status.next.title)"

    $before = $status.closed
    & opencode run $prompt --model $Model --auto --dir $repo --title ("MVP loop {0}" -f $i)
    $code = $LASTEXITCODE

    if (Test-Path $stopFile) { Write-LoopLog "STOP solicitado tras la iteración $i."; break }
    $after = (& node "$repo\tools\agentic\mvp-progress-status.mjs" | ConvertFrom-Json).closed
    Write-LoopLog "Fin iteración $i (exit $code). Cerrado: $before% -> $after%."

    Start-Sleep -Seconds $PauseSeconds
  }
}
finally {
  Remove-Item -Path $lock -Force -ErrorAction SilentlyContinue
  Write-LoopLog "Loop terminado. Log: $sessionLog"
}
