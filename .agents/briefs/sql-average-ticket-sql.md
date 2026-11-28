# Brief sql-average-ticket-sql (nivel A, escritor: codex)

Trabajas en un worktree (rama `harness/sql-average-ticket-sql`), desde `main` con la exportación CSV ya fusionada (#160). **No hagas commit ni push. No toques la base remota, ni `supabase db push`.** El orquestador aplica la migración con §19.6.

Aplica Ponytail: el cambio más pequeño correcto; no reorganices la función de resumen.

Si `pnpm` no resuelve o Docker no está disponible, **dilo en el informe** y entrega el diff; el orquestador corre las puertas.

> Reintento: la corrida anterior murió porque el ejecutor de comandos no respondió. Si vuelve a pasar, escribe el informe con lo que llevas y sal.

## Objetivo

Métrica «Ticket promedio» (`sql-average-ticket`): el promedio se calcula **en SQL**. `averageMinor = null` si `ordersPaid.count = 0`; si no, `amountMinor / count` con división entera y redondeo **medio hacia arriba**.

El contrato (`packages/shared-types`) lo escribe otra tarea en paralelo; aquí **no** lo toques.

## Archivos (solo estos)

1. `supabase/migrations/20261128000100_branch_day_summary_average_ticket.sql` — **nuevo**
2. `supabase/tests/branch_day_summary_invariants.sql`
3. `apps/api/src/operations/run-branch-day-summary-schema-verification.ts`

## 1. Migración

`create or replace function app_private.read_branch_day_summary(p_actor_id uuid, p_request jsonb)` con **el cuerpo actual completo** copiado de `supabase/migrations/20261007000700_cancellation_actor_and_summary.sql:117-316` y **un solo cambio** en el `return`:

```sql
'ordersPaid', v_paid || pg_catalog.jsonb_build_object('averageMinor',
  case when (v_paid->>'count')::bigint = 0 then null
       else (((v_paid->>'amountMinor')::bigint * 2) + (v_paid->>'count')::bigint)
            / (2 * (v_paid->>'count')::bigint)
  end),
```

- División entera de `bigint` (Postgres trunca) con el `*2 + count`: medio hacia arriba en importes no negativos.
- No toques cálculos, grants, `security definer`, `search_path`, ni los demás campos. No reescribas la migración vieja.
- Cabecera de 2 líneas: qué sustituye y por qué (métrica `sql-average-ticket`, ADR-014).

## 2. Verificador

Hoy `run-branch-day-summary-schema-verification.ts` aplica **solo** `20261007000500_branch_day_summary.sql` (`candidateName`, línea ~96) y por eso no probaría la tuya. Cambio mínimo:

- Tras aplicar el cuerpo de la candidata (línea ~123), aplica **también**, en la misma transacción, el cuerpo de `20261128000100_branch_day_summary_average_ticket.sql`. Si el archivo no existe, falla cerrado con `LOCAL_AVERAGE_TICKET_MIGRATION_MISSING`.
- No reorganices nada más; una constante con comentario de una línea basta.

## 3. Invariantes SQL (`supabase/tests/branch_day_summary_invariants.sql`)

Al final, con los helpers `pg_temp` que ya usa el archivo:

1. Día con 3 órdenes pagadas y venta `100001` → `ordersPaid.averageMinor = 33334` y `count = 3`.
2. Día sin órdenes pagadas → `averageMinor` es **`null`** (ni `0` ni ausente).
3. Propiedad de redondeo: `averageMinor = floor((amountMinor*2 + count) / (2*count))` y `abs(averageMinor*count - amountMinor) < count`.

## Hecho cuando

```
pnpm --filter @super-restaurant/api run verify:branch-day-summary-schema:rollback
```

Necesita `postgres:17` (Docker). Si no está: `NO VERIFICADO (Docker)` y entrega el diff.

Y además, si compila:

```
pnpm --filter @super-restaurant/api exec tsc --noEmit --project tsconfig.json
```

## Reglas

- No commit, no push, no PR, no Supabase remoto, no datos reales.
- **No se edita una migración aplicada**: la tuya es nueva y aditiva.
- No toques `packages/shared-types` ni `apps/web` (los escribe otra tarea).
- Informe en `.agents/reports/sql-average-ticket-sql.md`, máximo 15 líneas, con el bloque ``` y la salida real.
