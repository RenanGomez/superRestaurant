# dash-endpoint — GET del dashboard operativo
Agente: gemini · Nivel: B · Tiempo estimado: 60 min · La migración `20261130000100` ya está en dev y en `main`

## Objetivo
`GET /api/v1/reports/branches/:branchId/dashboard` devuelve `BranchOperationalDashboardV1` en una llamada, con `reports.read` resuelto en la sucursal exacta, `Cache-Control: no-store` y 403/503 honestos. Sin parámetros de fecha: es «hoy» de la sucursal.

## Archivos (solo estos)
- Editable: `apps/api/src/reports.ts`
- Editable: `apps/api/src/reports.controller.ts`
- Nuevo: `apps/api/src/reports.dashboard.test.ts`
- Editable: `apps/api/package.json` (solo añadir `node .test-dist/reports.dashboard.test.js` a la cadena de `test`)

## Contexto exacto
- `PostgresBranchDaySummary` (reports.ts:37-66) llama a la función SQL con `database.query(sql, [actorId, JSON.stringify(request)])` y espera una fila con una sola clave `result`.
- `ReportsService.daySummary` (reports.ts:76-96) es el patrón: `authorizeBranch(principal, scope, "reports.read")`, luego la función, luego `statusOf` (`denied` → `authorization`, `rejected` → `request`, otro → `unavailable`) y el parser, con comprobación de eco de scope/fecha.
- `ReportsController` usa `this.map(...)` para traducir `ReportsError`: `authorization` → `403 ACTION_NOT_AUTHORIZED`, `request`/`range` → 400, resto → `503` sin detalle SQL.
- El contrato y el parser están en `packages/shared-types/src/dashboard.ts` (`parseBranchOperationalDashboardV1`); no los cambies.

## Cambio exacto
1. **Fecha local de la sucursal:** añade al puerto `BranchDaySummaryPort` y a `PostgresBranchDaySummary` un método `branchToday(actorId: string, scope: { restaurantId: string; branchId: string }): Promise<string>` que ejecute
   `select (pg_catalog.now() at time zone r.time_zone)::date::text as today from app.restaurants r where r.id = $1 and exists (select 1 from app.branches b where b.id = $2 and b.restaurant_id = r.id)`.
   Una fila o `ReportsError("unavailable")`. Es la única consulta extra; el dashboard sigue siendo una sola llamada a la función.
2. **Puerto del dashboard:** `dashboard(actorId, request)` con `select app_private.read_branch_operational_dashboard($1, $2) as result` y la misma validación de fila que `readSummary`.
3. **Servicio:** `dashboard(principal, restaurantId, branchId)`:
   - valida `restaurantId`/`branchId` como UUID (si no, `ReportsError("request")`);
   - `authorizeBranch(principal, scope, "reports.read")`; fallo → `authorization`;
   - `today = branchToday(...)`; arma `{ schemaVersion: 1, scope, date: today }`;
   - llama a la función, aplica `statusOf` (`denied` → `authorization`, `rejected` → `request`, otro → `unavailable`);
   - `parseBranchOperationalDashboardV1`; falla o no coincide `restaurantId`, `branchId` o `date` → `unavailable`.
4. **Controller:** `@Get("branches/:branchId/dashboard")` con `@Header("Cache-Control", "private, no-store")`, `@Param("branchId")` y `@Query("restaurantId")`. Si falta `restaurantId` → 400 `REPORTS_REQUEST_REJECTED`. Devuelve el contrato.
5. **Pruebas** (`reports.dashboard.test.ts`, doble del puerto y de la autorización):
   - 200: el cuerpo es el contrato, el tipo y la disposición de caché son los esperados.
   - 403: `authorizeBranch` rechaza o la función responde `denied` → `ACTION_NOT_AUTHORIZED`.
   - 503: el puerto lanza → sin detalle SQL en el cuerpo.
   - Parser: una respuesta incoherente (`openOrders.total` distinto de la suma, importe numérico con `moneyVisible=false`) se rechaza y el servicio responde 503.
   - `branchId` no UUID → 400.

## Hecho cuando
```powershell
. .\tools\agentic\use-node24.ps1
pnpm --filter @super-restaurant/shared-types run build
pnpm --filter @super-restaurant/api run typecheck
pnpm --filter @super-restaurant/api run lint
pnpm --filter @super-restaurant/api run build
pnpm --filter @super-restaurant/api run test
```
Todo en 0; pega la salida real, incluida la línea de `reports.dashboard.test.js`.

## Reglas
- Aplica Ponytail: el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores/seguridad/tests.
- No commitees, no hagas push. No toques la web, el SQL ni `dashboard.ts`.
- Nada de aritmética de negocio en el servicio: solo fechas y permisos.
- Si `pnpm` no resuelve, dilo y entrega el diff.

## Informe
`.agents/reports/dash-endpoint.md`, máximo 15 líneas con la salida real.
