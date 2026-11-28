# Brief o7-visual-reports-spec (nivel C, escritor: dsh)

Trabajas en un worktree (rama `harness/o7-visual-reports-spec`), a partir de `main` con `report-export-web` fusionado. **No hagas commit ni push.** No Supabase.

Aplica Ponytail: reutiliza lo que ya existe; no añadas utilidades nuevas si `apps/web/src/lib/visual-assert.ts` ya las tiene.

Si `pnpm` no resuelve en tu worktree por falta de `node_modules`, dilo: el orquestador corre el pase.

## Objetivo

Una spec visual para `/app/reports/day` con el mismo patrón que `apps/web/e2e/visual/inventario.spec.ts`: desktop 1366×800 y móvil 390×844, consola y red limpias, sin desborde horizontal, y el botón «Descargar CSV» presente, accesible y descargando un archivo `.csv`.

## Archivos (solo estos)

1. `apps/web/e2e/visual/reports-day.spec.ts` — **nuevo**
2. `apps/web/e2e/visual/reports-day.spec.ts` debe usar únicamente helpers ya existentes de `apps/web/src/lib/visual-assert.ts` (`expectFinalRoute`, `assertBranchState`, el auditor de desborde, etc.).

Nada más: ni `package.json`, ni `playwright.config.ts`, ni componentes.

## Requisitos de la spec

- Solo se ejecuta con `E2E_VISUAL=1` (mismo guard que `inventario.spec.ts`).
- Proyecto `desktop` y `mobile` (el config ya los define).
- Navega a `/app/reports/day` con la sesión guardada (`storageState` del config).
- Acepta una fecha con datos: si la ruta redirige a `/app` es un fallo (usa la guarda de ruta final).
- Afirma: `h1` con «Resumen del día», tarjetas de totales visibles, el botón `Descargar CSV` con `min-h-11` y nombre accesible.
- Click en el botón → `page.waitForEvent("download")` con timeout explícito; el nombre sugerido debe empezar por `day-summary_` y terminar en `.csv`. **No** escribas el archivo descargado en el repo (`suggestedFilename()` y `cancel()`/`delete()` bastan).
- Consola: cero `console.error`; red: ninguna respuesta `>= 400` del propio origen (`/api/` incluido), sin `catch` silencioso.
- Captura en `docs/agentic/visual-2026-11-28/reports-day-<proyecto>.png` (`fullPage`).
- Sin `networkidle` con `catch`; sin `page.waitForTimeout` como sustituto de una espera real.

## Hecho cuando

```
$env:E2E_VISUAL='1'; pnpm --filter @super-restaurant/web exec playwright test e2e/visual/reports-day.spec.ts --project desktop --project mobile
pnpm --filter @super-restaurant/web run e2e:typecheck
```

Si el stack no está levantado en tu worktree, dilo con `NO VERIFICADO (stack)` y entrega la spec; el orquestador la corre contra los servidores locales que ya están arriba (API 3000, web 8082).

## Reglas

- No commit, no push, no PR, no Supabase.
- No toques producto: si la spec descubre un defecto visual, **repórtalo** en el informe, no lo arregles.
- Informe en `.agents/reports/o7-visual-reports-spec.md`, **máximo 15 líneas**, con el bloque ``` y la salida real o `NO VERIFICADO` con motivo.
