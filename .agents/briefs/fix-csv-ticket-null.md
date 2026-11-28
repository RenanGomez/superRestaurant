# Brief fix-csv-ticket-null (nivel B, escritor: dsh)

Trabajas en un worktree (rama `harness/fix-csv-ticket-null`). **No hagas commit ni push.** No Supabase, ni migraciones, ni Playwright.

Aplica Ponytail (AGENTS.md de DietrichGebert/ponytail): el cambio más pequeño correcto, sin recortar validación/errores/seguridad/tests.

Si `pnpm` no resuelve en tu worktree, dilo y entrega el diff; el orquestador corre las puertas.

## Bug (Ola 7, `docs/agentic/debt.md`)

`apps/api/src/reports/export/csv.ts` escribe `ticket=null` cuando el SQL devuelve `averageMinor: null` (un día sin órdenes pagadas). Hoy `averageTicket()` solo trata `undefined`. Un día vacío con la clave presente produjo la celda literal `ticket=null`.

## Archivos (solo estos)

1. `apps/api/src/reports/export/csv.ts`
2. `apps/api/src/reports/export/csv.test.ts`

## Cambio exacto

En `csv.ts`, `averageTicket()` pasa a:

```ts
function averageTicket(summary: BranchDaySummaryV1): string {
  const averageMinor = summary.ordersPaid.averageMinor;
  return averageMinor === undefined || averageMinor === null ? "" : String(averageMinor);
}
```

El tipo `BranchDaySummaryV1.ordersPaid.averageMinor` ya es `number | null | undefined` en `packages/shared-types/src/reports.ts`; **quita el cast** `(summary.ordersPaid as { readonly averageMinor?: number })`. Nada más del archivo cambia: ni columnas, ni secciones, ni `escapeField`.

En `csv.test.ts`:

- Caso nuevo: un resumen válido con `ordersPaid: { amountMinor: 0, count: 0, averageMinor: null }` → la fila `["ordenes","pagadas","","MXN","0","0","ticket="]` (vacío, **nunca** `ticket=null`).
- Caso nuevo: `averageMinor: 15000` en `richSummary()` (con `count: 3`) → la fila lleva `ticket=15000`.
- Se conserva el caso actual del día vacío **sin** la clave (`ticket=`), que debe seguir verde.

Ojo: el parser del contrato exige coherencia; no inventes resúmenes que no pasen `parseBranchDaySummaryV1`. Si añadir `averageMinor: 15000` a `richSummary()` rompe otra aserción existente, añade un resumen nuevo en vez de tocar el rico.

DoD de la prueba: los dos valores (`null` y número) quedan probados, y el archivo diario sigue con siete columnas y sin `fecha`.

## Hecho cuando

```powershell
pnpm --filter @super-restaurant/api exec tsc --project tsconfig.test.build.json
node .test-dist/reports/export/csv.test.js
pnpm --filter @super-restaurant/api run typecheck
pnpm --filter @super-restaurant/api run lint
```

## Reglas

- No commit, no push, no PR.
- Sin dependencias nuevas, sin tocar el contrato ni la migración del ticket promedio.
- Informe en `.agents/reports/fix-csv-ticket-null.md`, **máximo 15 líneas**, con bloque ``` de comandos y salida real (o `NO VERIFICADO` con motivo).
