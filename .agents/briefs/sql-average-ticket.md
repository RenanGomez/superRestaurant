# Brief sql-average-ticket (nivel A, escritor: codex)

Trabajas en un worktree (rama `harness/sql-average-ticket`), a partir de `main` con `report-export-web` fusionado.

**No hagas commit ni push. No toques la base remota, ni `supabase db push`, ni la CLI de Supabase.** El orquestador aplica la migración con el protocolo §19.6.

Aplica Ponytail (AGENTS.md de DietrichGebert/ponytail): el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores/seguridad/tests.

Si `pnpm` no resuelve en tu worktree por falta de `node_modules`, dilo y entrega el diff; el orquestador corre las puertas. Si Docker no está disponible, entrega el diff y di qué verificador no pudo correrse.

## Objetivo

La métrica «Ticket promedio» del catálogo (`docs/architecture/metrics-catalog.md`, hueco `sql-average-ticket`). **El promedio se calcula en SQL**, nunca en la web ni en el serializador CSV.

Regla: `averageMinor = null` si `ordersPaid.count = 0`; si no, `ordersPaid.amountMinor / ordersPaid.count` con **división entera y redondeo medio hacia arriba**.

## Archivos (solo estos)

1. `packages/shared-types/src/reports.ts`
2. `packages/shared-types/src/reports.runtime.test.ts`
3. `supabase/migrations/20261128000100_branch_day_summary_average_ticket.sql` — **nuevo**
4. `supabase/tests/branch_day_summary_invariants.sql`
5. `apps/api/src/operations/run-branch-day-summary-schema-verification.ts`
6. `apps/web/src/lib/day-summary.ts`
7. `apps/web/src/lib/day-summary.test.ts`
8. `apps/api/src/reports.ts` — **solo si** hace falta para proyectar el campo (debería pasar tal cual por el parser; si no toca, mejor)

## 1. Contrato (`packages/shared-types/src/reports.ts`)

- `ordersPaid` pasa a:
  ```ts
  readonly ordersPaid: { readonly count: number; readonly amountMinor: number; readonly averageMinor: number | null };
  ```
  **Opcional al parsear** (`averageMinor?: number | null` en el valor devuelto solo si el productor lo manda) para no romper consumidores con forma vieja durante una release. Documenta en 2 líneas que el API siempre lo emite y que la forma sin el campo sigue siendo válida al parsear.
- El parser de `ordersPaid` deja de usar `parsePair` genérico y usa uno propio que acepta claves `count`, `amountMinor` y, **opcionalmente**, `averageMinor` (`null` o entero no negativo y seguro). Un `averageMinor` de otro tipo invalida el resumen (fail closed). No recalcules ni compares el cociente en el parser.
- `apps/api/src/reports.ts` devuelve el resumen parseado: el campo viaja sin cambios. No añadas aritmética en TS.

## 2. Migración (`20261128000100_branch_day_summary_average_ticket.sql`)

`create or replace function app_private.read_branch_day_summary(p_actor_id uuid, p_request jsonb)` con **el cuerpo actual completo** copiado de `supabase/migrations/20261007000700_cancellation_actor_and_summary.sql:117-316` (es la última definición vigente) y **un solo cambio** en el `return`: `ordersPaid` se emite con el campo nuevo.

Con `v_paid` ya calculado como `{count, amountMinor}`:

```sql
'ordersPaid', v_paid || pg_catalog.jsonb_build_object('averageMinor',
  case when (v_paid->>'count')::bigint = 0 then null
       else (((v_paid->>'amountMinor')::bigint * 2) + (v_paid->>'count')::bigint)
            / (2 * (v_paid->>'count')::bigint)
  end),
```

- División entera de `bigint` (Postgres trunca), con el `*2 + count` que da medio hacia arriba en importes no negativos.
- No toques cálculos, grants, `security definer`, `search_path` ni los demás campos. No reescribas la migración vieja.
- Si el cuerpo usa `9007199254740991` como techo, no cambies esa guarda.
- Cabecera de la migración: 2 líneas de comentario con qué sustituye y por qué (métrica `sql-average-ticket`).

## 3. Verificador (`run-branch-day-summary-schema-verification.ts`)

Hoy aplica **solo** `20261007000500_branch_day_summary.sql` como candidata e ignora migraciones posteriores, así que no probaría la tuya. Cambio mínimo:

- Después de aplicar el cuerpo de la candidata (`line ~123`), aplica también, en la misma transacción, el cuerpo de `20261128000100_branch_day_summary_average_ticket.sql`; si el archivo no existe, falla cerrado con código `LOCAL_AVERAGE_TICKET_MIGRATION_MISSING`.
- Añade el nombre del archivo a una constante con comentario de una línea; no reorganices el resto del verificador.

## 4. Pruebas SQL (`supabase/tests/branch_day_summary_invariants.sql`)

Añade los tres casos al final, con el estilo de helpers `pg_temp` que ya usa el archivo:

1. Día con 3 órdenes pagadas y venta `100001` → `ordersPaid.averageMinor = 33334` y `ordersPaid.count = 3`.
2. Día sin órdenes pagadas → `averageMinor` es `null` (no `0`, no ausente).
3. Identidad: `averageMinor * count` está entre `amountMinor - count` y `averageMinor * count` … comprueba la propiedad real: `averageMinor = floor((amountMinor*2 + count) / (2*count))`, y además que `averageMinor * count` difiere de `amountMinor` en menos de `count`.

## 5. Pantalla (`apps/web/src/lib/day-summary.ts` + `page.tsx` **no** se toca)

- `buildDaySummaryView` añade una tarjeta **«Ticket promedio»** con `value` formateado por el helper de dinero existente (`money(...)` del propio archivo) y `detail: "Promedio por orden pagada"`.
- Si `ordersPaid.averageMinor` no viene o es `null`, el valor es `"—"` y el `detail` explica `"Sin órdenes pagadas"`. **Prohibido** dividir `amountMinor / count` en el cliente.
- La tarjeta va después de los totales, en el mismo array `cards`.
- `day-summary.test.ts`: cubre `averageMinor` presente, `null` y ausente; y que la vista **no** cambia `amountMinor`.

## 6. Hecho cuando

```
pnpm --filter @super-restaurant/shared-types run build
pnpm --filter @super-restaurant/shared-types run test
pnpm --filter @super-restaurant/web run test
pnpm --filter @super-restaurant/web run typecheck
pnpm --filter @super-restaurant/web run build
pnpm --filter @super-restaurant/api run test
pnpm --filter @super-restaurant/api run typecheck
pnpm --filter @super-restaurant/api run lint
pnpm --filter @super-restaurant/api run verify:branch-day-summary-schema:rollback
```

El verificador SQL necesita `postgres:17` local (Docker). Si no está, dilo: `NO VERIFICADO (Docker)`.

## Reglas

- No commit, no push, no PR. No Supabase remoto, no `db push`, no datos reales.
- **No se edita una migración aplicada**: la tuya es nueva y aditiva.
- Nada de promedios ni dinero en el cliente.
- Informe en `.agents/reports/sql-average-ticket.md`, **máximo 15 líneas**, con el bloque ``` de comandos y salida real (o `NO VERIFICADO` con motivo).
