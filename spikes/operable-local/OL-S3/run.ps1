#Requires -Version 5.1
$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..\..")).Path
$NodeDir = "C:\Users\Emmanuel G\AppData\Local\Programs\node24"
$NodeExe = Join-Path $NodeDir "node.exe"
$PnpmShimDir = "C:\Users\EMMANU~1\AppData\Local\Temp\claude\4c112adc1d5ddd42\2ae4975e-0d32-4923-8174-934af7411436\scratchpad\bin"
$env:PATH = "$PnpmShimDir;$NodeDir;$env:PATH"
$env:pnpm_config_verify_deps_before_run = "false"
Remove-Item Env:NODE_ENV -ErrorAction SilentlyContinue

$OutRoot = "C:\tmp\ol-s3"
$ApiDir = Join-Path $OutRoot "api"
$WebDir = Join-Path $OutRoot "web"
$KdsDir = Join-Path $OutRoot "kds"
$WebStage = Join-Path $OutRoot "web-stage"

function Remove-TreeSafe([string]$Path) {
  if (Test-Path $Path) {
    # Remove directory junctions/symlinks safely before recursive delete
    Get-ChildItem -Path $Path -Recurse -Force -ErrorAction SilentlyContinue |
      Where-Object { ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -and $_.PSIsContainer } |
      Sort-Object { $_.FullName.Length } -Descending |
      ForEach-Object { cmd /c rmdir "$($_.FullName)" 2>$null | Out-Null }
    Remove-Item -Recurse -Force $Path
  }
}

function Test-NoRepoSymlinks([string]$Path, [string]$Label) {
  $bad = @()
  $count = 0
  $stack = New-Object System.Collections.Generic.Stack[string]
  $stack.Push($Path)
  while ($stack.Count -gt 0) {
    $cur = $stack.Pop()
    foreach ($entry in [IO.Directory]::EnumerateFileSystemEntries($cur)) {
      $attr = [IO.File]::GetAttributes($entry)
      if (($attr -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
        $count++
        $item = Get-Item -LiteralPath $entry -Force
        $target = ($item.Target -join ";")
        if ($target -match "superRestaurant" -or $target -match "web-stage") {
          $bad += "$entry -> $target"
        }
        continue
      }
      if (($attr -band [IO.FileAttributes]::Directory) -ne 0) {
        $stack.Push($entry)
      }
    }
  }
  Write-Host "[isolation] ${Label}: symlinks=$count badSymlinks=$($bad.Count)"
  if ($bad.Count -gt 0) {
    $bad | ForEach-Object { Write-Host "  BAD_SYMLINK: $_" }
    throw "Isolation check failed for $Label ($($bad.Count) symlinks point outside $OutRoot)"
  }
}

Write-Host "[1/5] Preparing $OutRoot ..."
Remove-TreeSafe $OutRoot
New-Item -ItemType Directory -Force -Path $OutRoot | Out-Null

  # --- Step 2: API ---
  Write-Host "[2/5] Building and deploying @super-restaurant/api ..."
  Push-Location $RepoRoot
  pnpm --filter @super-restaurant/api... build | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "API build failed" }
  pnpm --filter @super-restaurant/api deploy --prod --legacy --offline $ApiDir | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "API deploy failed" }
  Pop-Location

  # Materialize workspace packages that --legacy leaves as symlinks to the repo
  foreach ($wsPkg in @("domain", "shared-types")) {
    $linkPath = Join-Path $ApiDir "node_modules\@super-restaurant\$wsPkg"
    if (Test-Path $linkPath) {
      cmd /c rmdir "$linkPath" 2>$null | Out-Null
      if (Test-Path $linkPath) { Remove-Item -Recurse -Force $linkPath }
    }
    New-Item -ItemType Directory -Force -Path $linkPath | Out-Null
    Copy-Item (Join-Path $RepoRoot "packages\$wsPkg\package.json") (Join-Path $linkPath "package.json")
    Copy-Item -Recurse -Force (Join-Path $RepoRoot "packages\$wsPkg\dist") (Join-Path $linkPath "dist")
  }
  # Remove self-referential symlink created by pnpm legacy deploy
  $selfLink = Join-Path $ApiDir "node_modules\.pnpm\node_modules\@super-restaurant\api"
  if (Test-Path $selfLink) { cmd /c rmdir "$selfLink" 2>$null | Out-Null }

  # --- Step 3: Web (Next.js standalone via temporary staging dir, zero repo edits) ---
  Write-Host "[3/5] Building @super-restaurant/web standalone in temporary stage ..."
  New-Item -ItemType Directory -Force -Path "$WebStage\apps\web" | Out-Null
  Copy-Item "$RepoRoot\package.json" "$WebStage\package.json"
  Copy-Item "$RepoRoot\pnpm-workspace.yaml" "$WebStage\pnpm-workspace.yaml"
  Copy-Item "$RepoRoot\pnpm-lock.yaml" "$WebStage\pnpm-lock.yaml"
  Copy-Item -Recurse -Force "$RepoRoot\apps\web\src" "$WebStage\apps\web\src"
  Copy-Item -Recurse -Force "$RepoRoot\apps\web\public" "$WebStage\apps\web\public"
  foreach ($pkg in @("config", "shared-types", "sync-engine")) {
    New-Item -ItemType Directory -Force -Path "$WebStage\packages\$pkg" | Out-Null
    robocopy "$RepoRoot\packages\$pkg" "$WebStage\packages\$pkg" /E /XD node_modules .test-dist /NFL /NDL /NJH /NJS /NC /NS | Out-Null
  }
  foreach ($f in @("package.json", "tsconfig.json", "postcss.config.mjs", "next-env.d.ts")) {
    Copy-Item "$RepoRoot\apps\web\$f" "$WebStage\apps\web\$f"
  }
  $cfg = Get-Content "$RepoRoot\apps\web\next.config.ts" -Raw
  $cfg = $cfg -replace 'reactStrictMode: true,', "output: `"standalone`",`n  reactStrictMode: true,"
  Set-Content -Path "$WebStage\apps\web\next.config.ts" -Value $cfg -NoNewline

  Push-Location $WebStage
  $env:NEXT_TELEMETRY_DISABLED = "1"
  pnpm install --frozen-lockfile --offline --filter @super-restaurant/web... | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Web stage install failed" }
  pnpm --filter @super-restaurant/web build | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Web standalone build failed" }
  Pop-Location

  # Move standalone dir, delete staging dir, then materialize Next/pnpm Windows junctions
  # from the pruned targets INSIDE $WebDir (so $WebDir has 0 symlinks and is 100% relocatable)
  Move-Item "$WebStage\apps\web\.next\standalone" $WebDir
  New-Item -ItemType Directory -Force -Path "$WebDir\apps\web\.next\static" | Out-Null
  robocopy "$WebStage\apps\web\.next\static" "$WebDir\apps\web\.next\static" /E /NFL /NDL /NJH /NJS /NC /NS | Out-Null
  New-Item -ItemType Directory -Force -Path "$WebDir\apps\web\public" | Out-Null
  robocopy "$WebStage\apps\web\public" "$WebDir\apps\web\public" /E /NFL /NDL /NJH /NJS /NC /NS | Out-Null
  Remove-TreeSafe $WebStage

  # Replace each junction pointing into $WebStage\node_modules\.pnpm\... with a real copy from $WebDir\node_modules\.pnpm\...
  $webLinks = @()
  $stack = New-Object System.Collections.Generic.Stack[string]
  $stack.Push($WebDir)
  while ($stack.Count -gt 0) {
    $cur = $stack.Pop()
    foreach ($entry in [IO.Directory]::EnumerateFileSystemEntries($cur)) {
      $attr = [IO.File]::GetAttributes($entry)
      if (($attr -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
        $item = Get-Item -LiteralPath $entry -Force
        $webLinks += [PSCustomObject]@{ Path = $entry; Target = ($item.Target | Select-Object -First 1) }
        continue
      }
      if (($attr -band [IO.FileAttributes]::Directory) -ne 0) { $stack.Push($entry) }
    }
  }
  foreach ($lnk in $webLinks) {
    $localTarget = $lnk.Target -replace [regex]::Escape($WebStage), $WebDir
    cmd /c rmdir "$($lnk.Path)" 2>$null | Out-Null
    if (Test-Path $localTarget) {
      New-Item -ItemType Directory -Force -Path $lnk.Path | Out-Null
      robocopy $localTarget $lnk.Path /E /NFL /NDL /NJH /NJS /NC /NS | Out-Null
    }
  }
  # Hoist pruned runtime packages from .pnpm/node_modules into $WebDir\node_modules (removes pnpm virtual store duplication)
  if (Test-Path "$WebDir\node_modules\.pnpm\node_modules") {
    robocopy "$WebDir\node_modules\.pnpm\node_modules" "$WebDir\node_modules" /E /NFL /NDL /NJH /NJS /NC /NS | Out-Null
    Remove-Item -Recurse -Force "$WebDir\node_modules\.pnpm"
    if (Test-Path "$WebDir\apps\web\node_modules") {
      Remove-Item -Recurse -Force "$WebDir\apps\web\node_modules"
    }
  }

  # --- Step 4: KDS ---
  Write-Host "[4/5] Building @super-restaurant/kds ..."
  Push-Location $RepoRoot
  pnpm --filter @super-restaurant/kds... build | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "KDS build failed" }
  Pop-Location
  New-Item -ItemType Directory -Force -Path $KdsDir | Out-Null
  Copy-Item -Recurse -Force "$RepoRoot\apps\kds\dist\*" "$KdsDir\"
  $KdsServer = Join-Path $OutRoot "kds-server.mjs"
  Copy-Item (Join-Path $PSScriptRoot "static-server.mjs") $KdsServer

  # --- Step 5: Isolation, boot, probe & size ---
  Write-Host "[5/5] Verifying isolation and booting all 3 apps from $OutRoot ..."
  Test-NoRepoSymlinks $ApiDir "api"
  Test-NoRepoSymlinks $WebDir "web"
  Test-NoRepoSymlinks $KdsDir "kds"

  & $NodeExe (Join-Path $PSScriptRoot "probe.mjs") $OutRoot
  if ($LASTEXITCODE -ne 0) { throw "Probe failed (exit $LASTEXITCODE)" }
