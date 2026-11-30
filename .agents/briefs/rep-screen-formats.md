# rep-screen-formats — tres botones de exportación
Agente: dsh · Nivel: C · Tiempo estimado: 30 min

## Objetivo
La pantalla `/app/reports/day` ofrece CSV, Excel y PDF con estado independiente por formato; un formato que falla no bloquea a los otros.

## Archivos (solo estos)
- Editable: `apps/web/src/app/app/reports/day/range-export-button.tsx`
- Editable: `apps/web/src/lib/report-export.ts`
- Editable: `apps/web/src/lib/report-export.test.ts`
- Editable: `apps/web/e2e/visual/reports-day.spec.ts`

## Contexto exacto
`range-export-button.tsx` hoy: un botón `Descargar CSV del periodo`, un `busy` y un `error`, `fetch("/api/reports/branch-range/export?from&to")`, `parseExportFilename`, `role="alert"` y `min-h-11`. `report-export.ts` tiene `exportErrorMessage(status)`, `exportButtonLabel(state)` y `parseExportFilename(disposition)`.
`apps/web/src/app/app/reports/day/page.tsx` ya renderiza `<RangeExportButton from={...} to={...} />`: **no cambies sus props ni `page.tsx`**.

## Cambio exacto
1. `range-export-button.tsx`: tres botones `CSV`, `Excel`, `PDF` (`type="button"`, `min-h-11`, foco visible). Cada uno con su propio `busy` (`aria-busy`) y su propio `error` en un `role="alert"`; `disabled` solo mientras ese formato trabaja. Cada uno añade `format=csv|xlsx|pdf` al query. Un fallo de un formato no deshabilita ni altera los otros dos.
2. `report-export.ts`: extrae helpers puros, por ejemplo `rangeExportUrl(from, to, format)` y `RANGE_FORMAT_LABELS`/mensajes por formato. 400 y 413 dicen el límite de 31 días/50 000 filas; 504 el timeout; 401/403 sus mensajes. Sin `alert/confirm/prompt`.
3. `report-export.test.ts`: pruebas de `rangeExportUrl` (tres formatos, escapado del query) y del mapeo de errores por formato.
4. `reports-day.spec.ts`: descarga real de los tres formatos; comprueba `range-summary_*.csv`, `.xlsx` y `.pdf` y que consola y red siguen limpias. El pase visual lo corre el orquestador; deja el spec listo para `E2E_VISUAL=1`.

## Hecho cuando
```powershell
. .\tools\agentic\use-node24.ps1
pnpm --filter @super-restaurant/web run test
pnpm --filter @super-restaurant/web run typecheck
pnpm --filter @super-restaurant/web run lint
pnpm --filter @super-restaurant/web run e2e:typecheck
```
Todo en 0; pega en el informe la salida real de cada comando.

## Reglas
- Aplica Ponytail (AGENTS.md de DietrichGebert/ponytail): el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores/seguridad/tests.
- No commitees, no hagas push, no toques Supabase remoto, migraciones ni el API. No toques `page.tsx` ni `apps/web/package.json`.
- Targets de 44 px, texto en español, sin overlays sobre el área operativa.
- Si `pnpm` no resuelve, dilo y entrega el diff; el orquestador corre las puertas.

## Informe
`.agents/reports/rep-screen-formats.md`, máximo 15 líneas con la salida real.
