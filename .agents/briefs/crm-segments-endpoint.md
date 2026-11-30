# crm-segments-endpoint — endpoint de segmentos
Agente: gemini · Nivel: B · Tiempo estimado: 45 min · La función SQL ya está en `main` y aplicada a dev

## Objetivo
`GET /api/v1/customers/segments` devuelve `CustomerSegmentsV1` con `reports.read` en la sucursal exacta, 200/400/403/503 honestos y `Cache-Control: private, no-store`. Controlador y servicio propios; no amplíes `customer-directory.ts`.

## Archivos (solo estos)
- Nuevo: `apps/api/src/customer-segments.ts` (servicio + puerto)
- Nuevo: `apps/api/src/customer-segments.controller.ts`
- Nuevo: `apps/api/src/customer-segments.test.ts`
- Editable: `apps/api/src/app.module.ts` (registrar controlador y servicio como los demás)
- Editable: `apps/api/package.json` (solo añadir `node .test-dist/customer-segments.test.js` a la cadena de `test`)

## Contexto exacto
- La función `app_private.list_customer_segments(uuid, jsonb)` ya existe y devuelve `{status}` en error o el contrato.
- `ReportsService` (`apps/api/src/reports.ts:76-96`) es el patrón: `authorizeBranch(principal, scope, permiso)`, luego `select ... as result`, `statusOf` (`denied` → authorization, `rejected` → request, otro → unavailable), parser y eco de scope/fecha.
- El contrato y el parser están en `packages/shared-types/src/customer-segments.ts` (`parseCustomerSegmentsV1`); no los cambies.

## Cambio exacto
1. **Puerto** `CustomerSegmentsPort.segments(actorId, request)` con
   `select app_private.list_customer_segments($1::uuid, $2::jsonb) as result` y la misma validación de fila de una sola clave que `readSummary`.
2. **Servicio** `CustomerSegmentsService.segments(principal, query)`:
   - `restaurantId` y `branchId` obligatorios y UUID (en este corte `branchId` no puede ser nulo: el endpoint de restaurante completo espera a una autorización de restaurante; si falta → 400 `REPORTS_REQUEST_REJECTED`);
   - `authorizeBranch(principal, scope, "reports.read")`; fallo → `403`;
   - arma `{ schemaVersion: 1, restaurantId, branchId, from, to, minOrders?, segment?, limit?, cursor? }` y deja que la función valide (`rejected` → 400 con `from`, `to` y `maxDays`);
   - `parseCustomerSegmentsV1`; falla o no coincide `restaurantId`/`branchId`/`from`/`to` → `503`.
3. **Controller** `@Controller("customers")` + `@Get("segments")` con `@Header("Cache-Control", "private, no-store")`. Query: `restaurantId`, `branchId`, `from`, `to`, `segment`, `limit`, `cursor`.
4. **Pruebas** (dobles del puerto y la autorización):
   - 200 con un contrato válido y sus cabeceras;
   - 400 por `branchId` ausente y por rango rechazado;
   - 403 si la autorización falla o la función responde `denied`;
   - 503 si el puerto lanza o el parser rechaza (p. ej. `totalsBySegment` que no suma);
   - una respuesta sin `phone` llega sin `phone` (el servicio no añade campos).

## Hecho cuando
```powershell
. .\tools\agentic\use-node24.ps1
pnpm --filter @super-restaurant/shared-types run build
pnpm --filter @super-restaurant/api run typecheck
pnpm --filter @super-restaurant/api run lint
pnpm --filter @super-restaurant/api run build
pnpm --filter @super-restaurant/api run test
```
Todo en 0; pega la salida real, incluida la línea de `customer-segments.test.js`.

## Reglas
- Aplica Ponytail: el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores/seguridad/tests.
- No commitees, no hagas push. No toques la web, el SQL ni `customer-directory.ts`.
- Nada de PII nueva ni de aritmética de negocio en el servicio.

## Informe
`.agents/reports/crm-segments-endpoint.md`, máximo 15 líneas con la salida real.
