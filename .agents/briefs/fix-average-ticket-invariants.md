# Brief fix-average-ticket-invariants (nivel A, escritor: gemini)

CI falló en **PostgreSQL verification** con tu migración. Trabajas en el repo del orquestador, rama `feat/o7-sql-average-ticket` (ya tiene tus tres archivos). **No hagas commit.** No toques la base remota.

## Fallo real (CI, `PASS` con `ON_ERROR_STOP`)

```
ERROR:  DAY_SUMMARY_ORDERS_PAID_WRONG {"count": 4, "amountMinor": 22600}
CONTEXT:  PL/pgSQL function inline_code_block line 182 at RAISE
```

## Causa

`.github/workflows/ci.yml:155-156` ejecuta `supabase/tests/branch_day_summary_invariants.sql` **justo después** de `20261007000500_branch_day_summary.sql`, es decir **antes** de tu migración: en ese punto la función todavía no emite `averageMinor`, y tu versión del archivo exige la clave nueva. Ese archivo se ejecuta en un punto histórico del esquema y no puede exigir campos que llegan después.

## Cambios exactos

1. **`supabase/tests/branch_day_summary_invariants.sql`** — vuelve a la versión de `main` (`git show main:supabase/tests/branch_day_summary_invariants.sql`) y hazla **tolerante** al campo additivo: en sus tres comparaciones de `ordersPaid` usa `(result->'ordersPaid' - 'averageMinor')` en vez de `result->'ordersPaid'`. Nada más cambia en ese archivo (ni fixtures, ni las aserciones de cancelaciones).

2. **`supabase/tests/branch_day_summary_average_ticket_invariants.sql`** — **nuevo**. Autocontenido, con sus propios helpers `pg_temp` (mismo estilo que el archivo histórico, sin depender de él) y las tres comprobaciones:
   - 3 órdenes pagadas con venta `100001` → `ordersPaid.averageMinor = 33334` y `count = 3`;
   - día sin órdenes pagadas → la clave **existe** y es `null` (`jsonb_typeof = 'null'`), `count = 0`;
   - propiedad de redondeo: `averageMinor = floor((amountMinor*2 + count) / (2*count))` y `abs(averageMinor*count - amountMinor) < count`.
   Debe poder correrse con el esquema completo (todas las migraciones aplicadas) y terminar sin residuos.

3. **`.github/workflows/ci.yml`** — añade el hook junto a los demás, para que CI ejecute el archivo nuevo cuando aplique tu migración:

   ```yaml
   if [[ "$file" == *20261128000100_branch_day_summary_average_ticket.sql ]]; then
     run_invariant branch_day_summary_average_ticket_invariants.sql
   fi
   ```

   Respeta la indentación y el estilo del bloque `for file in supabase/migrations/*.sql`.

4. **`apps/api/src/operations/run-branch-day-summary-schema-verification.ts`** — el verificador ya aplica tu migración; añade la ejecución del archivo nuevo a la lista de invariantes que corre (junto a `branch_day_summary_invariants.sql`), dentro del mismo `SAVEPOINT`/`ROLLBACK TO SAVEPOINT` que usa hoy.

## Hecho cuando

```
pnpm --filter @super-restaurant/api run verify:branch-day-summary-schema:rollback
```

Debe seguir en `{"status":"ok"}` con `local_cleanup stopped:true`, y **ambos** archivos de invariantes en verde. Además:

```
pnpm --filter @super-restaurant/api run typecheck
pnpm --filter @super-restaurant/api run lint
```

Si el verificador no puede correr, dilo: `NO VERIFICADO (Docker)`.

## Reglas

- No commit, no push, no Supabase remoto, no datos reales.
- No edites la migración `20261128000100` (ya está bien y es nueva): el problema es dónde corre la aserción.
- No toques `packages/shared-types` ni `apps/web`.
- Informe en `.agents/reports/fix-average-ticket-invariants.md`, máximo 15 líneas, con la salida real.
