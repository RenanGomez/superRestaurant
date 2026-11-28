# Brief sql-average-ticket-contract (nivel A, escritor: dsh)

Trabajas en un worktree (rama `harness/sql-average-ticket-contract`), desde `main` con la exportación CSV ya fusionada (#160). **No hagas commit ni push.** No toques SQL, ni migraciones, ni Supabase.

Aplica Ponytail: el cambio más pequeño correcto.

Si `pnpm` no resuelve en tu worktree, dilo y entrega el diff; el orquestador corre las puertas.

## Objetivo

Ampliar el contrato `BranchDaySummaryV1` con `ordersPaid.averageMinor` **opcional al parsear**, mostrarlo en `/app/reports/day` como tarjeta «Ticket promedio» y **no calcularlo nunca en el cliente**. La migración y el cálculo en SQL los escribe otra tarea en paralelo.

## Archivos (solo estos)

1. `packages/shared-types/src/reports.ts`
2. `packages/shared-types/src/reports.runtime.test.ts`
3. `apps/web/src/lib/day-summary.ts`
4. `apps/web/src/lib/day-summary.test.ts`

## 1. Contrato

Interfaz:

```ts
readonly ordersPaid: { readonly count: number; readonly amountMinor: number; readonly averageMinor?: number | null };
```

- El campo es **opcional** al parsear (productores viejos siguen siendo válidos durante una release); cuando viene, debe ser `null` o un entero `>= 0` y seguro (`Number.isSafeInteger`). Cualquier otro tipo invalida el resumen (fail closed). **No** recalcules ni compares el cociente en el parser.
- `parseBranchDaySummaryV1` usa hoy `parsePair(own(record, "ordersPaid"), "count", "amountMinor")` (línea ~130) y `exactRecord` con claves exactas. Cambia **solo** el parsing de `ordersPaid` por uno propio que acepte `count`, `amountMinor` y, si está, `averageMinor`. Deja `deliveryFees` y `deliveriesSettled` con `parsePair`.
- El valor devuelto incluye `averageMinor` **solo si el productor lo trajo** (no inventes `null` cuando el campo no viene).
- Dos líneas de comentario explicando la compatibilidad hacia atrás.

## 2. Pruebas (`reports.runtime.test.ts`)

Con el estilo que ya usa el archivo:

1. Un resumen **sin** `averageMinor` sigue parseando y el objeto devuelto no tiene la clave.
2. `averageMinor: 33334` con `count: 3` parsea y conserva el valor.
3. `averageMinor: null` parsea y conserva `null`.
4. `averageMinor: -1`, `1.5`, `"33334"` y `Number.MAX_SAFE_INTEGER + 2` invalidan el resumen (`undefined`).
5. La coherencia existente (canales/métodos = totales) sigue intacta.

## 3. Pantalla (`apps/web/src/lib/day-summary.ts`)

- En `buildDaySummaryView`, añade la tarjeta **«Ticket promedio»** justo después de la de canceladas, con:
  - `value` = `money(ordersPaid.averageMinor)` cuando el campo es un número; `"—"` cuando es `null` **o no viene**;
  - `detail` = `"Promedio por orden pagada"` cuando hay número; `"Sin órdenes pagadas"` cuando es `null`; `"Sin dato del servidor"` cuando no viene.
- **Prohibido** dividir `amountMinor / count`, `toFixed`, `toLocaleString` o cualquier aritmética: usa el helper `money` que ya existe en el archivo.
- `day-summary.test.ts`: cubre los tres casos (número, `null`, ausente) y que `ordersPaid.amountMinor`/`count` no cambian.

## Hecho cuando

```
pnpm --filter @super-restaurant/shared-types run build
pnpm --filter @super-restaurant/shared-types run test
pnpm --filter @super-restaurant/web run test
pnpm --filter @super-restaurant/web run typecheck
pnpm --filter @super-restaurant/web run lint
```

Todo en 0. Si alguna no resuelve, dilo con el comando exacto.

## Reglas

- No commit, no push, no Supabase, no SQL.
- Nada de dinero calculado en la web.
- Informe en `.agents/reports/sql-average-ticket-contract.md`, máximo 12 líneas, con la salida real.
