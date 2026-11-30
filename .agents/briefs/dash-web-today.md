# dash-web-today — bloque «Hoy» en /app
Agente: gemini · Nivel: C · Tiempo estimado: 50 min · El endpoint del dashboard ya está en `main` y en dev

## Objetivo
`/app` deja de redirigir a `/app/tables` cuando hay sucursal elegida y muestra el bloque «Hoy» con lo que trae
`GET /api/v1/reports/branches/:branchId/dashboard`. El navegador solo pinta; `—` donde el servidor manda `null`;
fecha/hora en la zona de la sucursal; sin aritmética de dinero.

## Archivos (solo estos)
- Nuevo: `apps/web/src/app/app/dashboard-today.tsx` (componente servidor del bloque y sus tarjetas)
- Nuevo: `apps/web/src/lib/dashboard-today.ts` (mapper puro `buildTodayView`, sin React)
- Editable: `apps/web/src/app/app/page.tsx`
- Editable: `apps/web/src/lib/reports.ts` (solo añadir `readBranchDashboard`)
- Editable solo si falta: `apps/web/src/app/app/loading.tsx` (debe tener `role="status"`)

Prohibido: `lib/customer-*`, `app/customers/**`, `app/reports/**`, `customer-editor.tsx`, `app-nav.tsx`,
`packages/**`, `apps/api/**`, `package.json`. No refactorices.

## Contexto exacto
- Contrato y parser: `packages/shared-types/src/dashboard.ts` (`BranchOperationalDashboardV1`,
  `parseBranchOperationalDashboardV1`). `moneyVisible` es false para viewer/auditor: importes y `cash` llegan
  `null`; `stockAlerts` es `null` solo sin `catalog.read`.
- Patrón de cliente HTTP: `apps/web/src/lib/reports.ts` (`readDaySummary`: fetch no-store, Bearer, timeout 10 s,
  parser, eco de scope). Copia ese patrón para el GET con query `restaurantId`.
- Patrón de página: `apps/web/src/app/app/reports/day/page.tsx:41-70` (sesión, cookie de sucursal, membresía,
  `getRequestAuthorizedBranch`, `redirect("/app?branchError=not_authorized")`).
- Formato: `formatMinorUnits(amountMinor, currency)` y `formatOrderWorkTime(iso, timeZone)` en
  `apps/web/src/lib/branch-order-work-tray.ts`; `formatInventoryNumber` en `lib/inventory-ui.ts`.
  Reutilízalos; no crees otro formateador de dinero.
- Tarjeta de sync: `<SyncHealthCard timeZone={...} initialConfirmedAt={null} />` de
  `apps/web/src/components/sync-health-card.tsx` (revisa sus props; no la reescribas).
- Roles con `reports.read`: owner, admin, manager, supervisor, viewer, auditor. Sin él (cashier/waiter) el bloque
  se omite entero: nunca ceros ni tarjetas vacías.

## Cambio exacto
1. **`readBranchDashboard(token, baseUrl, scope)`** en `lib/reports.ts`: GET
   `${baseUrl}/api/v1/reports/branches/${scope.branchId}/dashboard?restaurantId=${scope.restaurantId}`,
   `cache: "no-store"`, Bearer, `AbortSignal.timeout(10_000)`. `parseBranchOperationalDashboardV1`; falla o no
   coinciden restaurantId/branchId → `unavailable`; 400 → `invalid`, 401/403 → `unauthorized`.
2. **`buildTodayView(dashboard)`** en `lib/dashboard-today.ts`, puro y determinista (lo probará dsh):
   - `metrics`: ventas (`salesMinor`), tickets (`ordersPaid.count`), ticket promedio (`ordersPaid.averageMinor`),
     propinas (`tipsMinor`), cancelaciones (`cancellations.orders` y `captures`, nota con
     `refundPendingMinor`), caja esperada (`cash.openShifts` y cada `registers[i].expectedCashBalanceMinor`,
     etiquetadas «Caja 1…n»). Cada métrica con `href` a su pantalla de origen.
   - `openOrders`: los tres estados con etiquetas «Borrador», «Abierta», «Parcialmente pagada» y su `count`.
   - `stock`: `null` si `stockAlerts === null`; si no `{ count, more, rows }` con `more = max(0, count - items.length)`
     y filas «nombre · déficit unidad»; `hasMore` se usa para pintar «y N más».
   - `kitchen`: por estación `{ station, count, average, p90 }`; `avgSeconds`/`p90Seconds` a «m min s» o `—`.
   - `empty`: `today.paymentCount === 0 && today.ordersPaid.count === 0`.
   - Importe `null` → `"—"` (nunca `0`, nunca `null`). No sumes ni restes importes.
3. **`dashboard-today.tsx`**: header (restaurante · sucursal, fecha y zona) + enlace «Ver tablero» a
   `/app/reports/dashboard` + `<SyncHealthCard>`. Tarjetas con `min-h-11`, enlaces reales a `/app/reports/day`
   (ventas/tickets/promedio/propinas), `/app/orders` (abiertas/cancelaciones), `/app/caja` (caja),
   `/app/inventario` (stock). Stock: lista y «y N más» cuando `hasMore`. Cocina: tabla por estación, ventana
   «últimos 7 días». Estado vacío: aviso «Aún no hay ventas hoy» sin ocultar el resto. Error
   (`unavailable`/`unauthorized`): tarjeta `role="alert"` con enlace «Reintentar» a `/app`; nunca ceros.
4. **`page.tsx`**: cuando `current !== undefined && !forceChange`, si sus roles incluyen `reports.read` pinta el
   bloque (fetch en el servidor); si no, `NoticeState` «Tu rol no incluye el tablero operativo» con enlace a
   Mesas. Conserva sin cambios la rama `edit=1` y el selector de sucursal. No redirijas a `/app/tables` en el
   camino normal.

## Hecho cuando (evidencia real en el informe)
```powershell
. .\tools\agentic\use-node24.ps1
pnpm --filter @super-restaurant/shared-types run build
pnpm --filter @super-restaurant/web run lint
pnpm --filter @super-restaurant/web run typecheck
```
Todo en 0. NO corras `test`, `build` ni servidores: el orquestador corre `test`/`build` una vez al integrar
(evita colisiones con las otras tareas de la ola).

## Reglas
- Aplica Ponytail: el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores/a11y.
- Textos en español; `—` para nulos; sin `alert/confirm/prompt`; targets ≥44 px y foco visible.
- No commitees ni hagas push. No toques archivos fuera de la lista.
- Informe: `.agents/reports/dash-web-today.md`, máximo 15 líneas, con la salida real de los comandos.
