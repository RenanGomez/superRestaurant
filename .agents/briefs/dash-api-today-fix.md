# dash-api-today-fix — fecha local del dashboard sin permiso directo sobre `app`
Agente: gemini · Nivel: B · Tiempo estimado: 20 min · Bug reproducido en dev: el endpoint devuelve 503

## Objetivo
`GET /api/v1/reports/branches/:branchId/dashboard` falla con 503 porque `PostgresBranchDaySummary.branchToday`
ejecuta un `select … from app.restaurants` con el rol `app_api`, que no tiene `SELECT` en `app.*`. Sustituye esa
consulta por el RPC `app_private.read_branch_operational_context` (ya existe, `SECURITY DEFINER`, `EXECUTE` para
`app_api`) y calcula la fecha local en SQL. Sin migración y sin cambiar el contrato.

## Archivos (solo estos)
- Editable: `apps/api/src/reports.ts` (solo `branchTodaySql` y `branchToday`)
- Editable: `apps/api/src/reports.dashboard.test.ts` (el caso de `branchToday`)

Prohibido: `packages/**`, `apps/web/**`, `supabase/**`, `package.json`. No refactorices.

## Cambio exacto
1. SQL único (misma clave de fila `today`, un solo viaje, fecha autoritativa de la base):
   ```sql
   select (pg_catalog.now() at time zone ctx.tz)::date::text as today
   from (select app_private.read_branch_operational_context($1::uuid, $2::uuid, $3::uuid) ->> 'timeZone' as tz) as ctx
   ```
2. `branchToday` pasa `[actorId, scope.restaurantId, scope.branchId]` (antes solo restaurant/branch). Conserva
   toda la validación defensiva de la fila de una clave y el patrón `YYYY-MM-DD`. Si no hay membresía, `tz` es
   `null`, `today` es `null` y ya cae en `ReportsError("unavailable")`.
3. Actualiza el test de `reports.dashboard.test.ts` que hoy comprueba el SQL anterior: debe verificar el nuevo
   texto/params `[actorId, restaurantId, branchId]`, que una fila `{ today: "2026-12-01" }` se acepta y que
   `{ today: null }` da `REPORTS_UNAVAILABLE`. No toques las pruebas del controlador con dobles.

## Hecho cuando (evidencia real en el informe)
```powershell
. .\tools\agentic\use-node24.ps1
pnpm --filter @super-restaurant/shared-types run build
pnpm --filter @super-restaurant/api run typecheck
pnpm --filter @super-restaurant/api run lint
pnpm --filter @super-restaurant/api run test
```
Todo en 0; pega la línea del test de `branchToday`. El orquestador recompila y reinicia el API para comprobar el
200 real.

## Reglas
- Aplica Ponytail: el cambio más pequeño correcto, sin tocar el contrato ni el parser.
- No commitees ni hagas push. Informe: `.agents/reports/dash-api-today-fix.md`, máximo 15 líneas.
