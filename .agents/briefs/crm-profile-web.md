# crm-profile-web — segmentos en la ficha de clientes
Agente: gemini · Nivel: C · Tiempo estimado: 50 min · `GET /api/v1/customers/segments` ya está en `main`

## Objetivo
La ficha `/app/customers` gana una sección de segmentos: filtro por segmento que viaja al servidor, columnas de
segmento, frecuencia, gasto y última compra, resumen del periodo y «Cargar más» por cursor. Sin cálculo en el
navegador. `customer-editor.tsx` (55 KB) **no se toca**: la sección es un componente aparte importado desde la
página.

## Archivos (solo estos)
- Nuevo: `apps/web/src/lib/customer-segments.ts` (helpers puros + `readCustomerSegments`)
- Nuevo: `apps/web/src/app/app/customers/segments-action.ts` (`"use server"`)
- Nuevo: `apps/web/src/app/app/customers/customer-segments-panel.tsx` (cliente)
- Editable: `apps/web/src/app/app/customers/page.tsx`

Prohibido: `customer-editor.tsx`, `lib/customer-directory.ts`, `actions.ts`, `history-action.ts`,
`packages/**`, `apps/api/**`, `package.json`. No refactorices nada.

## Contexto exacto
- Contrato y parser: `packages/shared-types/src/customer-segments.ts` (`CustomerSegmentsV1`,
  `parseCustomerSegmentsV1`, `CUSTOMER_SEGMENT_CODES`, `CUSTOMER_SEGMENTS_LIMIT_DEFAULT`).
- Endpoint: `GET /customers/segments?restaurantId&branchId&from&to&segment&limit&cursor`; exige `reports.read`
  en la sucursal; `phone` solo con `customers.read` (no lo pidas ni lo pintes; usa `allowPhone: false`).
- Patrón de acción de servidor y autorización: `apps/web/src/app/app/customers/history-action.ts` y
  `segments-action` debe hacer lo mismo: sesión, cookie de sucursal, `listMemberships`, `findMembership`,
  `authorizeBranch`, y comparar el scope del input con el de la cookie.
- Patrón de fetch: `requestCustomerDirectory` en `lib/customer-directory.ts:177+` (Bearer, no-store, parser).
- Formato: `formatMinorUnits` de `lib/branch-order-work-tray.ts`; fecha/hora con
  `formatOrderWorkTime(iso, timeZone)` o `Intl` con la zona. `readBranchTimeZone(token, baseUrl, scope)` en
  `lib/deliveries.ts`.
- Roles con importes (D9-1): owner, admin, manager, supervisor. viewer/auditor **no** ven gasto: muestra una
  nota corta en su lugar y no pintes la tabla. cashier/waiter no tienen `reports.read`: no pintes la sección.

## Cambio exacto
1. **`lib/customer-segments.ts`** (puro + fetch, sin React):
   - `lastDaysRange(now: Date, timeZone: string, days: number): { from; to }` (hoy incluido, `YYYY-MM-DD`).
   - `segmentsQuery(scope, range, segment, cursor)` → `URLSearchParams` con
     `restaurantId`/`branchId`/`from`/`to`/`limit`/`segment` (solo si hay) y `cursor` (solo si hay).
   - `SEGMENT_LABELS = { new: "Nuevo", recurring: "Recurrente", inactive: "Inactivo" }`.
   - `buildSegmentsView(page: CustomerSegmentsV1)` → `{ empty, totals: [{label, customers}], rows:
     [{ customerId, name, segment, orders, spent, lastPurchase, channel }] }` con importes y fechas ya
     formateados y `—` cuando falte (`lastPurchaseAt: null`, `averageMinor: null`). Nunca sumes ni ordenes.
   - `readCustomerSegments(token, baseUrl, scope, query: URLSearchParams)` → GET con Bearer, no-store, timeout
     10 s, `parseCustomerSegmentsV1(raw, { allowPhone: false })`, `cache: no-store`.
2. **`segments-action.ts`**: `loadCustomerSegmentsAction(input)` valida `{ segment, cursor }`, obtiene
   sesión/scope/autorización como `history-action.ts`, llama a `readCustomerSegments` y devuelve
   `{ ok: true, value } | { ok: false }`. Nunca devuelve el token.
3. **`customer-segments-panel.tsx`** (cliente): props `{ scope, apiFrom, apiTo, initial, timeZone }`.
   - Filtro `select`/botones «Todos / Nuevos / Recurrentes / Inactivos» → llama a la acción con `cursor: null`
     (filtro en servidor, jamás en el cliente). Estado `aria-busy`, error `role="alert"` con «Reintentar».
   - Resumen del periodo: `totalsBySegment` («Nuevos: N», etc.).
   - Tabla: Cliente · Segmento · Pedidos · Gasto · Última compra · Canal (roles con importes). «Cargar más» si
     `nextCursor !== null`, con estado de carga y sin duplicar filas. Vacío: «No hay clientes en este segmento
     para el periodo».
   - `min-h-11` en controles, foco visible, textos en español, sin `alert/confirm/prompt`.
4. **`page.tsx`**: calcula la zona y el rango (últimos 30 días), hace la primera lectura en el servidor y pasa
   `initial` al panel bajo el editor; viewer/auditor reciben la nota; cashier/waiter, nada. No toques el resto.

## Hecho cuando (evidencia real en el informe)
```powershell
. .\tools\agentic\use-node24.ps1
pnpm --filter @super-restaurant/shared-types run build
pnpm --filter @super-restaurant/web run lint
pnpm --filter @super-restaurant/web run typecheck
```
Todo en 0. NO corras `test`, `build` ni servidores: el orquestador los corre una vez al integrar.

## Reglas
- Aplica Ponytail: cambio mínimo, reutiliza lo existente, sin recortar validación/errores/a11y.
- Nada de PII nueva en logs; no pidas `phone`. No commitees ni hagas push.
- Informe: `.agents/reports/crm-profile-web.md`, máximo 15 líneas con la salida real.
