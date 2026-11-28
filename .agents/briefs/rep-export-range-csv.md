# Brief rep-export-range-csv (nivel B, escritor: dsh)

Trabajas en un worktree (rama `harness/rep-export-range-csv`) sobre `main` con **`rep-range-summary` y `fix-csv-ticket-null` ya fusionados**. **No hagas commit ni push.** No Supabase, ni migraciones, ni Playwright.

Aplica Ponytail (AGENTS.md de DietrichGebert/ponytail): el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores/seguridad/tests.

Si `pnpm` no resuelve en tu worktree, dilo y entrega el diff; el orquestador corre las puertas.

Regla del plan (`docs/plans/plan-2026-11-29-ola8-rango-y-formatos.md` §2.3): **extiendes** el serializador de la Ola 7, **no lo reescribes**.

## Archivos (solo estos)

1. `apps/api/src/reports/export/csv.ts`
2. `apps/api/src/reports/export/csv.test.ts`

## Cambio exacto

Añade a `csv.ts` (sin tocar `serializeRfc4180`, `daySummaryRows`, `averageTicket` ni `escapeField`):

```ts
const RANGE_HEADER = ["fecha", "seccion", "concepto", "zona", "moneda", "importe", "conteo", "detalle"] as const;

export function rangeSummaryRows(summary: BranchRangeSummaryV1): readonly (readonly string[])[] {
  // 1) RANGE_HEADER
  // 2) por cada día, en el orden de summary.days: daySummaryRows(day).slice(1) con summary.days[i].date delante
  // 3) bloque final de una fila (ver abajo)
}
```

Fila final, exactamente ocho columnas:

```
["rango", "totales", "", summary.timeZone, summary.currency, String(summary.totals.salesMinor),
 String(summary.totals.paymentCount),
 `propinas=${summary.totals.tipsMinor};efectivo=${summary.totals.cashTipsMinor};ordenes_pagadas=${summary.totals.ordersPaid};ticket=${ticket(summary.totals.averageMinor)}`]
```

donde `ticket()` devuelve `""` para `null` y `String(value)` si es número (misma regla que `fix-csv-ticket-null`, sin `ticket=null`).

- El archivo **diario no cambia**: `daySummaryRows` sigue con sus siete columnas y sin `fecha`.
- No filtres ni reordenes secciones: las filas del día salen tal cual, solo con la fecha delante.
- No sumes nada: todos los importes vienen del contrato.

Importa `BranchRangeSummaryV1` de `@super-restaurant/shared-types`. Si el tipo no existe en tu worktree, detente y dilo en el informe (significa que `rep-range-summary` no está fusionado).

## Pruebas (`csv.test.ts`)

Con `parseBranchRangeSummaryV1` (o `parsedRange()` que lance `TEST_RANGE_INVALID` si es `undefined`):

1. Rango de **dos días** (`2026-10-07` con pagos, `2026-10-08` vacío) → el array empieza por `RANGE_HEADER`, después **todas** las filas del día 1 con `"2026-10-07"` en la columna 0 y en el orden del día, después las del día 2 con `"2026-10-08"`, y la última fila es la de `rango`. Ninguna fila del día se mezcla con la otra.
2. La fila `rango` coincide **sin tolerancia** con `totals` del contrato: `salesMinor`, `paymentCount`, `propinas=`, `efectivo=`, `ordenes_pagadas=`, `ticket=`.
3. Día vacío en medio: `salesMinor` del bloque `rango` es la suma de los días y **no** cambia por el día vacío.
4. `averageMinor: null` en `totals` → `ticket=` (vacío), nunca `ticket=null`.
5. `serializeRfc4180(rangeSummaryRows(...))` sigue escapando coma/comilla/salto y cada fila acaba en `\r\n`; el número de columnas de cada fila es 8 (compruébalo con un lector mínimo o `readCsv` ya existente).
6. Regresión: `daySummaryRows(day)` sigue produciendo 7 columnas y la misma cabecera de la Ola 7.

## Hecho cuando

```powershell
pnpm --filter @super-restaurant/api exec tsc --project tsconfig.test.build.json
node .test-dist/reports/export/csv.test.js
pnpm --filter @super-restaurant/api run typecheck
pnpm --filter @super-restaurant/api run lint
```

## Reglas

- No commit, no push, no PR.
- Sin dependencias nuevas. No toques el caso `averageMinor` que ya corrigió `fix-csv-ticket-null`.
- Informe en `.agents/reports/rep-export-range-csv.md`, **máximo 15 líneas**, con bloque ``` de comandos y salida real (o `NO VERIFICADO` con motivo).
