# dash-unit-tests — pruebas de helpers puros de UI
Agente: dsh · Nivel: B · Tiempo estimado: 30 min · Con `dash-web-today`, `dash-web-manager` y `crm-profile-web` hechos

## Objetivo
Cubrir con `node:test` los helpers puros que crean las tres pantallas y la regresión de textos visibles. No
cambies la lógica: si un test descubre un bug, repórtalo y detente, no lo arregles.

## Archivos (solo estos)
- Nuevo: `apps/web/src/lib/dashboard-today.test.ts`
- Nuevo: `apps/web/src/lib/dashboard-period.test.ts`
- Nuevo: `apps/web/src/lib/customer-segments.test.ts`
- Editable: `apps/web/package.json` (solo añadir las tres líneas `node …` a la cadena de `test`)

Prohibido: los archivos de fuente de los helpers, componentes, `apps/api/**`, `packages/**`.

## Contexto exacto
- Fuentes a probar: `apps/web/src/lib/dashboard-today.ts`, `apps/web/src/lib/dashboard-period.ts`,
  `apps/web/src/lib/customer-segments.ts` (léelas antes; son las APIs exactas).
- Estilo: `apps/web/src/lib/day-summary.test.ts` y `apps/web/src/lib/range-summary.test.ts` (`node:test`,
  `assert/strict`, objetos congelados).
- Para añadir a `test`: mira cómo están encadenados `day-summary.test.js` y `range-summary.test.js`; los helpers
  importan sin extensión, así que usa `node --import ./test/proxy-esm-loader.mjs .test-dist/lib/<archivo>.test.js`.
- Contrato: `packages/shared-types/src/dashboard.ts`, `reports.ts` (`BranchRangeSummaryV1`) y
  `customer-segments.ts`.

## Qué probar
- `dashboard-today`: `moneyVisible=false` → importes `—` y `cash` omitido (nunca `0`); `stockAlerts:null` →
  sin bloque de stock; ticket promedio `null` → `—`; `hasMore` → «y N más» con el conteo exacto; estados de
  órdenes con sus etiquetas; cocina con `avgSeconds:null` → `—`; `empty` solo cuando no hay pagos ni órdenes
  pagadas; ningún texto contiene `null`, `undefined`, `recurring` ni cifras inventadas.
- `dashboard-period`: lunes y domingo, cruce de mes y de año, 29 de febrero, semana actual = lunes…hoy y anterior
  de igual longitud (−7 días); fechas `YYYY-MM-DD`; `buildWeekColumns` usa los totales literales y pone `—` en
  promedio `null`; los dos periodos tienen el mismo número de días.
- `customer-segments`: etiquetas en español, teléfono nunca presente, `lastPurchaseAt:null` → `—`,
  `segmentsQuery` con y sin segmento/cursor, `lastDaysRange` incluye hoy y respeta la zona, vista vacía,
  `nextCursor` intacto.

## Hecho cuando (evidencia real en el informe)
```powershell
. .\tools\agentic\use-node24.ps1
pnpm --filter @super-restaurant/shared-types run build
pnpm --filter @super-restaurant/web run test
pnpm --filter @super-restaurant/web run typecheck
pnpm --filter @super-restaurant/web run lint
```
Todo en 0; pega el resumen `tests/pass/fail` de las tres suites nuevas.

## Reglas
- Aplica Ponytail: tests mínimos con valor, sin duplicar los existentes.
- No commitees ni hagas push. Informe: `.agents/reports/dash-unit-tests.md`, máximo 15 líneas con salida real.
