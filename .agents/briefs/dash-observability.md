# dash-observability — log estructurado de `dashboard.read`
Agente: dsh · Nivel: B · Tiempo estimado: 30 min · Misma rama que `dash-endpoint`

## Objetivo
Un log estructurado por lectura del dashboard, con `correlationId`, `restaurantId`, `branchId`, `durationMs` y `outcome`, y una prueba de **lista blanca** que falla si alguien añade un campo (PII). Sin correo, teléfono, nombre ni dirección.

## Archivos (solo estos)
- Nuevo: `apps/api/src/reports/dashboard-observability.ts`
- Nuevo: `apps/api/src/reports/dashboard-observability.test.ts`
- Editable: `apps/api/src/reports.controller.ts` (solo el método `dashboard`)
- Editable: `apps/api/src/app-setup.ts` (adjuntar el `correlationId` ya generado al request)
- Editable: `apps/api/package.json` (solo añadir `node .test-dist/reports/dashboard-observability.test.js` a la cadena de `test`)

## Contexto exacto
- `app-setup.ts` genera `correlationId` (cabecera `x-correlation-id` o `randomUUID()`), lo pone en la respuesta y no lo adjunta al request.
- `ReportsController.dashboard` llama a `this.reports.dashboard(...)` dentro de `this.map(...)`; `this.map` traduce `ReportsError` a 400/403/503.
- No añadas dependencias. Usa `performance.now()` y `Logger` de `@nestjs/common`.

## Cambio exacto
1. `dashboard-observability.ts`:
   - `export const DASHBOARD_READ_FIELDS = ["event","correlationId","restaurantId","branchId","durationMs","outcome"] as const;`
   - `export type DashboardReadOutcome = "ok" | "forbidden" | "rejected" | "unavailable";`
   - `export function buildDashboardReadLog(input): Readonly<...>` que devuelve **exactamente** esas seis claves, con `event: "dashboard.read"`, `durationMs` entero no negativo y `outcome` del enum. Sin campos opcionales ni `...input`.
   - `export function dashboardOutcome(error: unknown): DashboardReadOutcome` que traduce un `ReportsError` (`authorization` → forbidden, `request` → rejected, resto → unavailable).
2. `app-setup.ts`: en el middleware, adjunta el id al request (`(req as Request & { correlationId?: string }).correlationId = correlationId`) sin cambiar cabeceras ni métricas.
3. `reports.controller.ts`: en `dashboard`, mide con `performance.now()`, lee el id del request (si falta, `"unknown"`), y emite un `logger.log(JSON.stringify(buildDashboardReadLog(...)))` en éxito (`ok`) y en el `catch` antes de relanzar (outcome del error). No loguees el cuerpo ni la query completa.
4. `dashboard-observability.test.ts`:
   - `Object.keys(log).sort()` es **exactamente** la lista blanca (falla si se añade un campo).
   - `outcome` siempre del enum; `durationMs` entero ≥ 0.
   - `dashboardOutcome` mapea los cuatro casos.
   - La prueba no nombra teléfono, correo ni nombre: la lista blanca es la garantía.

## Hecho cuando
```powershell
. .\tools\agentic\use-node24.ps1
pnpm --filter @super-restaurant/api run typecheck
pnpm --filter @super-restaurant/api run lint
pnpm --filter @super-restaurant/api run build
pnpm --filter @super-restaurant/api run test
```
Todo en 0; pega la salida real, incluida la línea de `dashboard-observability.test.js`.

## Reglas
- Aplica Ponytail: el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores/seguridad/tests.
- No commitees, no hagas push. No toques la web ni el SQL.
- Nada de PII en el log; no loguees el objeto de respuesta.

## Informe
`.agents/reports/dash-observability.md`, máximo 15 líneas.
