# Mapa verificado de fuentes del dashboard

Mapa de solo lectura de las 6 fuentes candidatas del dashboard operativo, con referencias `archivo:línea`, forma exacta de respuesta, límites duros, permisos y veredicto. No define contratos nuevos.

---

## 1. Ventas, tickets, ticket promedio, propinas y cancelaciones del día

- **Veredicto**: **medible hoy** (con nota operativa sobre el tope silencioso de 50 turnos en `shifts`, que no afecta los totales monetarios ni de tickets).
- **Lector y cadena**:
  - SQL: `app_private.read_branch_day_summary(p_actor_id uuid, p_request jsonb)` en `supabase/migrations/20261128000100_branch_day_summary_average_ticket.sql:6-209`.
  - API: `PostgresBranchDaySummary.daySummary` y `ReportsService.daySummary` en `apps/api/src/reports.ts:17,41-45,76-96`; ruta `POST /reports/day-summary` en `apps/api/src/reports.controller.ts:32,36-40`.
- **Columnas/tablas citadas**:
  - Pagos capturados: `app.payments` (`id`, `order_id`, `method`, `amount_minor`, `tip_minor`, `currency`, `state='captured'`, `captured_at`) cruzado con `app.orders` (`channel`, `status`, `aggregate`) dentro del día local de `app.restaurants.time_zone` (`20261128000100_branch_day_summary_average_ticket.sql:61-81`).
  - Cancelaciones: `app.order_cancellations` (`received_at`, `captured_minor`, `captured_tip_minor`, `refund_obligation_status`, `currency`) y `app.capture_drafts` (`status='no_sale'`, `updated_at`) (`20261128000100_branch_day_summary_average_ticket.sql:128-139`).
  - Entregas liquidadas: `app.order_deliveries` (`state='settled'`, `settled_at`, `cash_to_collect_minor`) (`20261128000100_branch_day_summary_average_ticket.sql:119-124`).
- **Forma exacta de la respuesta** (`20261128000100_branch_day_summary_average_ticket.sql:84-111,141-181,189-208`):
  - Raíz: `schemaVersion` (`1`), `scope` (`{ restaurantId, branchId }`), `date`, `timeZone`, `currency`, `salesByChannel`, `salesByMethod`, `totals`, `ordersPaid`, `deliveryFees`, `deliveriesSettled`, `cancellations`, `shifts`.
  - `totals`: `{ paymentCount, salesMinor, tipsMinor, cashTipsMinor }`.
  - `ordersPaid`: `{ count, amountMinor, averageMinor }` (`averageMinor` es entero redondeado medio hacia arriba en SQL, o `null` si `count = 0`, líneas 198-202).
  - `salesByChannel`: 4 filas fijas (`table`, `counter`, `takeout`, `delivery`) con `{ channel, paymentCount, amountMinor, tipMinor }`.
  - `salesByMethod`: 3 filas fijas (`cash`, `card_manual`, `transfer`) con `{ method, paymentCount, amountMinor, tipMinor }`.
  - `deliveryFees`: `{ orderCount, amountMinor }`; `deliveriesSettled`: `{ count, cashCollectedMinor }`.
  - `cancellations`: `{ orders, captures, refundPendingMinor }`.
  - `shifts`: array de turnos traslapados con `{ shiftId, name, status, openedAt, closedAt, registers: [{ cashRegisterSessionId, registerId, cashierId, status, openedAt, closedAt, openingFloatMinor, expectedCashBalanceMinor, countedClosingBalanceMinor, differenceMinor, movements: [{ type, direction, count, amountMinor }] }] }`.
- **Día vacío y límites duros**:
  - **Día vacío**: devuelve estructura completa válida con `totals` en `0`, `ordersPaid: { count: 0, amountMinor: 0, averageMinor: null }`, `salesByChannel` (4 filas en `0`), `salesByMethod` (3 filas en `0`), `deliveryFees`, `deliveriesSettled` y `cancellations` en `0`, `shifts: []` (si no hubo turnos traslapados) y `currency` tomada de la última `app.cash_register_sessions.currency` de la sucursal o `'MXN'` por defecto (`20261128000100_branch_day_summary_average_ticket.sql:115-117,189-208`).
  - **Tope de 50 turnos**: `limit 50` en `shifts` (`20261128000100_branch_day_summary_average_ticket.sql:180`), sin bandera `hasMore`/`truncated`.
  - **Otros topes**: fecha entre `2000-01-01` y `2100-01-01` (línea 47); >1 moneda en el día o reembolso pendiente en otra moneda devuelve `{"status":"conflict"}` (líneas 113-114, 136); totales > `9007199254740991` devuelven `{"status":"conflict"}` (líneas 183-187).
- **Permisos**: `reports.read` en `ReportsService.daySummary` (`apps/api/src/reports.ts:81`) y roles `owner`, `admin`, `manager`, `supervisor`, `viewer`, `auditor` en SQL (`20261128000100_branch_day_summary_average_ticket.sql:58`; matriz en `packages/shared-types/src/index.ts:1880,1914,1979-1980`).

---

## 2. Órdenes abiertas por estado

- **Veredicto**: **medible con recorte** (hoy no existe lector agregado `COUNT(*) GROUP BY status`; `branch-order-work-tray` pagina órdenes completas hasta 100 por petición y omite `paid` fuera del filtro de entregas sin asignar).
- **Lector y fuentes**:
  - Tabla: `app.orders` (`id`, `restaurant_id`, `branch_id`, `table_id`, `channel`, `status`, `aggregate`, `version`, `created_at`, `updated_at`) con `check (status in ('draft','open','partially_paid','paid','closed','cancelled'))` e índices `orders_branch_status_idx (restaurant_id, branch_id, status, updated_at, id)` y `orders_table_open_idx` (`supabase/migrations/20260902000200_create_orders_realtime.sql:3-39`).
  - Máquina de estados: `OrderState`, `orderTransitions` y `orderAcceptsNewLines` en `packages/domain/src/order-state.ts:12,66-73,89-94`.
  - Bandeja operativa: `app_private.list_branch_order_work_items(p_actor_id, p_request)` (`supabase/migrations/20261102000200_order_account_label.sql:179-281`), `BranchOrderWorkTrayService.list` (`apps/api/src/branch-order-work-tray.ts:21,73-116`) y cliente web `apps/web/src/lib/branch-order-work-tray.ts:17-42,137-146`.
- **Qué estados cuentan como «abierta»**:
  - En dominio (`packages/domain/src/order-state.ts:66-73,93`): terminales son `closed` y `cancelled`; aceptan ítems nuevos `draft`, `open`, `partially_paid` (`orderAcceptsNewLines`). `paid` aún puede transicionar a `closed` o `cancelled`, pero ya no acepta líneas.
  - En SQL operativo (`20261102000200_order_account_label.sql:249-250,305,331`): la bandeja general (`unassignedDeliveriesOnly = false`) y `list_table_board` consideran activas/abiertas exactamente `('draft','open','partially_paid')`. Con `unassignedDeliveriesOnly = true`, incluye `('open','partially_paid','paid')` únicamente para `channel='delivery'` sin reparto asignado o fallido (`20261102000200_order_account_label.sql:249-252`).
- **¿Tiene `branch-order-work-tray` función reutilizable?**: **No para conteos**. `apps/web/src/lib/branch-order-work-tray.ts` solo provee `requestBranchOrderWorkTray` (fetch paginado), `filterBranchOrderWorkItems` (por canal, líneas 141-146), `isPayableBranchOrderWorkStatus` (líneas 137-139) y formateadores.
- **Forma exacta de la respuesta y límites duros**:
  - SQL: `{ schemaVersion: 1, scope: { restaurantId, branchId }, orders: [{ orderId, channel, status, version, accountLabel, createdAt, updatedAt, confirmedAt, order, snapshot, deliveryState }], next: { updatedAt, orderId } | null }` (`20261102000200_order_account_label.sql:261-279`).
  - API: `{ schemaVersion: 1, scope, items: BranchOrderWorkItemV1[], nextCursor }` (`apps/api/src/branch-order-work-tray.ts:111-113,180-204`).
  - Límite duro: `limit` entre `1` y `100` (`20261102000200_order_account_label.sql:222`), sin conteo total. Contar sobre la bandeja solo es exacto si `nextCursor === null` (≤100 órdenes) o paginando todas las páginas; falta un agregador SQL directo sobre `orders_branch_status_idx`.
- **Permisos**: exige `orders.read` (`apps/api/src/branch-order-work-tray.ts:79`; SQL línea 237: `owner`, `admin`, `manager`, `supervisor`, `cashier`, `waiter`, `kitchen`, `viewer`, `auditor`). `customers.read` es opcional: si el actor no lo tiene, no falla, solo anula `customerLabel` y `addressLabel` (`apps/api/src/branch-order-work-tray.ts:81-84,182,185`).

---

## 3. Stock bajo mínimo

- **Veredicto**: **medible hoy** (devuelve la lista completa ordenada por déficit descendente; el consumidor debe aplicar tope de despliegue y calcular «hay más» a partir del tamaño total o paginar si se agrega un lector acotado).
- **Lector y cadena**:
  - SQL: `app_private.list_inventory_alerts(p_actor_id, p_restaurant_id, p_branch_id)` en `supabase/migrations/20261126001100_inventory_costing_api.sql:7-83`.
  - API: `CostingService.listAlerts` (`apps/api/src/inventory/costing.service.ts:22,112-134`) y `GET /inventory/alerts` (`apps/api/src/inventory/costing.controller.ts:25,31-37`).
- **Conjunto que devuelve y columnas**:
  - `app.inventory_items` (`id`, `name`, `unit_code`, `min_quantity`, `deleted_at is null`, `active`, `min_quantity > 0`) × `app.inventory_warehouses` (`id`, `name`, `branch_id`, `active`) `left join app.inventory_balances` (`quantity`), filtrando `coalesce(b.quantity, 0) < i.min_quantity` (`20261126001100_inventory_costing_api.sql:55-81`). Una fila faltante en `inventory_balances` cuenta como stock `0` (líneas 53-54, 61).
  - Orden determinista: `deficit desc, i.name, w.name, i.id, w.id` (líneas 77-81).
- **Forma exacta de la respuesta**:
  - SQL: tabla `(item_id, item_name, unit_code, warehouse_id, warehouse_name, quantity, min_quantity, deficit)` (`20261126001100_inventory_costing_api.sql:12-21`).
  - API (`InventoryStockAlertListV1`, `apps/api/src/inventory/costing.service.ts:44-60,128-133`): `{ schemaVersion: 1, restaurantId, branchId, alerts: [{ itemId, itemName, unitCode, warehouseId, warehouseName, quantity, minQuantity, deficit }] }`.
- **Límites duros, `limit` útil y «hay más»**:
  - **Sin `LIMIT` ni paginación** en SQL ni en el query parser (`apps/api/src/inventory/costing.service.ts:30,271-277`).
  - Para una tarjeta de dashboard resulta práctico mostrar un recorte superior (p. ej. 5–10 alertas con mayor `deficit`, aprovechando el orden ya garantizado) y señalar «hay más» usando `totalAlerts > shown` (el total ya se obtiene de `alerts.length`, o con `limit N + 1` / `count(*) over ()` en un lector consolidado).
- **Permisos**:
  - API: exige `catalog.read` (`apps/api/src/inventory/costing.service.ts:115,205`; roles `owner`, `admin`, `manager`, `supervisor`, `cashier`, `waiter`, `viewer`, `auditor` en `packages/shared-types/src/index.ts:1931-1981`).
  - SQL: solo valida membresía activa con algún rol vigente sin filtrar `role_code` (`20261126001100_inventory_costing_api.sql:32-51`); el filtro de `catalog.read` lo aplica NestJS.

---

## 4. Turno y caja esperada

- **Veredicto**: **medible con recorte** (no existe un lector único de caja esperada por sucursal independiente de `register_id`/`device_id` y compatible con todos los roles; `read_branch_day_summary.shifts` cubre todas las cajas para `reports.read` con tope de 50 turnos, mientras `read_cash_register_operational_report` solo lee 1 caja y excluye a `viewer`/`auditor`).
- **Lectores y tablas**:
  - Turnos: `app.operational_shifts` (`id`, `restaurant_id`, `branch_id`, `name`, `status`, `version`, `opened_at`, `opened_by`, `closed_at`, `closed_by`) y `app_private.list_active_operational_shifts(actor_id, target_restaurant_id, target_branch_id)` (`supabase/migrations/20260905000100_create_operational_shifts.sql:3-83`); servicio `OperationalShiftService.listActive` (`apps/api/src/operational-shifts.ts:17,103-118`).
  - Sesiones de caja: `app.cash_register_sessions` (`id`, `register_id`, `shift_id`, `cashier_id`, `currency`, `status`, `opening_float_minor`, `expected_closing_balance_minor`, `counted_closing_balance_minor`, `difference_minor`, `opened_at`, `closed_at`) (`supabase/migrations/20260903000200_create_cash_registers_simple_payments.sql:3-62`).
  - Reporte operativo de caja: `app_private.read_cash_register_operational_report(actor, restaurant, branch, register_id, session_id, device_id)` (`supabase/migrations/20261007000200_payments_transfer_method.sql:300-430`), `PaymentsService.report` (`apps/api/src/payments.ts:64,208-231,319-324`).
  - Alternativa ya existente en el día: `read_branch_day_summary` calcula `expectedCashBalanceMinor` por caja abierta/cerrada dentro de `shifts[].registers[]` (`20261128000100_branch_day_summary_average_ticket.sql:146-173`).
- **Forma exacta de la respuesta y límites duros**:
  - `list_active_operational_shifts` (`20260905000100_create_operational_shifts.sql:62-75`): `{ schemaVersion: 1, scope: { branchId, restaurantId }, shifts: [{ schemaVersion: 1, scope, shiftId, name, status, openedAt, openedBy, version }] }`.
  - `read_cash_register_operational_report` (`20261007000200_payments_transfer_method.sql:391-429`): `{ schemaVersion: 1, scope, register: { schemaVersion, scope, cashRegisterSessionId, registerId, shiftId, cashierId, currency, status, openingFloatMinor, expectedCashBalanceMinor, countedClosingBalanceMinor, differenceMinor, version, openedAt, closedAt, replayed }, paymentCount, cashCapturedMinor, cardManualCapturedMinor, transferCapturedMinor, totalCapturedMinor, tipsMinor, cashTipsMinor, movementCount, movements, nextLocalSequence }`.
  - Límites duros: `read_cash_register_operational_report` exige `p_register_id` y `p_device_id` no nulos (líneas 321-323), devuelve `null` (`not_found` en API, `apps/api/src/payments.ts:565`) si no hay sesión abierta en ese `register_id`, topea `movements` a `200` (línea 376) y valida montos ≤ `9007199254740991` (líneas 385-389).
- **Qué hacer con varios turnos o ninguno abierto**:
  - **Varios turnos abiertos**: imposible por BD gracias al índice único parcial `operational_shifts_one_open_per_branch_idx` (`where status = 'open'`, `20260905000100_create_operational_shifts.sql:30-32`). Solo puede haber `0` o `1` turno abierto. En cambio, **sí puede haber varias sesiones de caja abiertas** (distintos `register_id`), porque `cash_register_one_open_session_idx` es único por `(restaurant_id, branch_id, register_id)` (`20260903000200_create_cash_registers_simple_payments.sql:58-60`); deben mostrarse listadas o sumadas por moneda si comparten turno.
  - **Ningún turno abierto**: `list_active_operational_shifts` retorna `shifts: []`; `read_cash_register_operational_report` retorna `null` si tampoco hay caja abierta. Mostrar estado vacío explícito («Sin turno abierto» / «Sin caja abierta»).
- **Permisos**:
  - `list_active_operational_shifts`: `branch.select` (`apps/api/src/operational-shifts.ts:108`; SQL líneas 56-60 cualquier membresía activa).
  - `read_cash_register_operational_report`: `cash-register.manage` (`apps/api/src/payments.ts:322`; SQL `20261007000200_payments_transfer_method.sql:329` roles `owner`, `admin`, `manager`, `supervisor`, `cashier`). **Excluye a `viewer` y `auditor`**.
  - Vía `read_branch_day_summary.shifts`: `reports.read` (`owner`, `admin`, `manager`, `supervisor`, `viewer`, `auditor`; **excluye a `cashier`**).

---

## 5. Tiempos de cocina

- **Veredicto**: **medible con recorte** (la tabla `app.kds_events` ya almacena timestamps por ítem y estación, pero **no existe ningún lector de tiempos/métricas**, no hay eventos a nivel de «ticket», y falta índice por fecha para agregación diaria).
- **Tabla, columnas y lectores existentes**:
  - Tabla: `app.kds_events` (`supabase/migrations/20260902000200_create_orders_realtime.sql:111-138`).
  - Columnas exactas: `event_id` (uuid PK), `restaurant_id` (uuid), `branch_id` (uuid), `cursor` (bigint), `order_id` (uuid), `order_item_id` (uuid NOT NULL), `station_id` (text 1..64), `operation` (`'order_item.created'` | `'order_item.status_changed'`), `status` (`'pending'` | `'sent'` | `'preparing'` | `'ready'` | `'delivered'` | `'cancelled'`), `occurred_at` (timestamptz dispositivo), `received_at` (timestamptz servidor). Único índice de consulta: `kds_events_recovery_idx (restaurant_id, branch_id, station_id, cursor)` (líneas 137-138).
  - Lectores actuales:
    - `app_private.recover_kds_events(actor, restaurant, branch, station_id, after_cursor, limit)` (`20260902000200_create_orders_realtime.sql:379-429`): devuelve `{ schemaVersion: 1, scope, stationId, events: [{ schemaVersion, scope, cursor, eventId, orderId, orderItemId, stationId, operation, status, occurredAt, receivedAt }], nextCursor, hasMore }`; límite duro `1..200` por estación (línea 391).
    - `app_private.list_kds_tickets(actor, restaurant, branch, station_id)` (`supabase/migrations/20261006000400_catalog_halves.sql:1185-1270`; base en `20260903000100_create_kds_ticket_read_model.sql:7-108`): devuelve `{ schemaVersion: 1, scope, stationId, tickets: [{ ..., orderId, orderItemId, status, queuedAt }], truncated }`; límite duro `500` ítems activos (`o.status='open'` y `item.status in ('sent','preparing','ready')`), solo para una estación a la vez.
- **¿Evento «listo» por ítem o por ticket? ¿Permite «creación → listo» por estación?**:
  - **Es estrictamente por ítem (`order_item_id`)**, no por ticket: `order_item_id` es `not null` (`20260902000200_create_orders_realtime.sql:117`) y todas las inserciones (`20260902000200_create_orders_realtime.sql:360`, `20260905000300_enable_order_item_cancellations.sql:234`, `20261007000400_cancel_order.sql:285`) registran transiciones de `order_item`. No existe tabla ni evento de «ticket listo».
  - **Sí permite medir «creación/envío → listo» por ítem y estación** desde `app.kds_events` usando `received_at` (servidor): `operation='order_item.created'` (`status='pending'`) o primera transición `status='sent'` hasta `status='ready'` por `(order_item_id, station_id)`. Nota: `pending → ready` incluye tiempo antes de enviar a cocina; `sent → ready` mide preparación real en cocina.
  - **Qué sí se puede medir sin inventar fuente**:
    1. Con un lector SQL dedicado sobre `app.kds_events`: mediana/promedio de `sent → ready` (o `created → ready`) por `station_id` a nivel de ítem para ítems que alcanzaron `ready` en el día local (y, si se requiere vista por orden en estación, `min(sent.received_at)` a `max(ready.received_at)` por `(order_id, station_id)`). Faltaría dicho lector y evaluar un índice por `(restaurant_id, branch_id, received_at)` para no escanear todo el historial.
    2. Sin SQL nuevo (usando `list_kds_tickets`): solo tiempo en cola (`ahora - queuedAt`) de ítems actualmente abiertos por estación conocida; no sirve para métricas históricas del día porque los ítems `delivered` o de órdenes cerradas desaparecen.
- **Permisos**: `kds.read` en `OrdersService.recoverKds` y `OrdersService.listKdsTickets` (`apps/api/src/orders.ts:765,782`); SQL permite `owner`, `admin`, `manager`, `supervisor`, `waiter`, `kitchen`, `viewer`, `auditor` (`20260902000200_create_orders_realtime.sql:396`, `20261006000400_catalog_halves.sql:1190`). Excluye a `cashier` y `courier`.

---

## 6. Sync

- **Veredicto**: **medible con recorte** (la tarjeta puede mostrar el estado del dispositivo actual reutilizando la misma combinación que `SyncStatusBar`, pero `/api/sync` no tiene endpoint de estado/resumen, los pendientes son solo locales del navegador de la pestaña líder y `manual-review` rechaza a `viewer`/`auditor`).
- **Lectores y módulos**:
  - Proxy web `/api/sync/[action]`: `apps/web/src/app/api/sync/[action]/route.ts:25-68` y `apps/web/src/app/api/sync/sync-proxy.ts:3,56-113`. Solo acepta `POST` para `push`, `pull`, `snapshot`, `devices` y reenvía a `POST /api/v1/sync/{action}`. (Nota: en `apps/api/src/sync/` existen `POST sync/push`, `POST sync/devices`, `POST sync/pull`, `GET sync/manual-review` y `POST sync/manual-review` en `apps/api/src/sync/sync.controller.ts:15-32` y `apps/api/src/sync/sync-review.controller.ts:9-14`; no se encontró controlador `snapshot` en `apps/api/src/sync/`).
  - Runner de liderazgo: `apps/web/src/lib/offline/runtime-sync-runner.ts:6-7,49-61,78-195`.
  - Bridge local y UI: `apps/web/src/lib/sync-ui.ts:75-85,98-103,122-126,183-258`, `apps/web/src/lib/offline/web-sync-bridge.ts:612,795`, `apps/web/src/components/sync-status-bar.tsx:51-251`, `apps/web/src/app/app/sync/actions.ts:121-165` y `apps/web/src/app/app/sync/server-fetch.ts:18-59`.
  - SQL de revisiones: `app_private.sync_read_reviews(p_actor, p_restaurant, p_branch)` en `supabase/migrations/20261123000600_sync_pull_review.sql:42-47` y `SyncManualReviewService.list` en `apps/api/src/sync/sync-manual-review.service.ts:8-25`.
- **Qué expone hoy exactamente**:
  - **Pendientes**: solo en cliente vía `getWebSyncBridge()?.getSnapshot(scope)` → `WebSyncUiSnapshot` (`{ storageReady, storageQuarantined, scopeRevoked, resyncRequired, schemaOutdated, syncing, lastConfirmedSyncAt, events, localManualReviewCases? }`, `apps/web/src/lib/sync-ui.ts:75-85`), resumido por `summarizeSyncEvents(events)` (`pendingCount = pending + sending + retry_wait`, `retryWaitCount`, `blockedCount`, `rejectedCount`, `conflictCount`, `manualReviewCount`, `apps/web/src/lib/sync-ui.ts:183-258`). Si la pestaña no es líder, `runtime-sync-runner` no abre el bridge (`runtime-sync-runner.ts:159-165`), por lo que el conteo local cae a `0`.
  - **Revisiones manuales**: en servidor vía `GET /api/v1/sync/manual-review?restaurantId=&branchId=` (devuelve array de `ManualReviewCaseV1`; `checkSyncConnectivityAction` cuenta `status === "open"`, `apps/web/src/app/app/sync/actions.ts:137`) y en cliente vía `snapshot.localManualReviewCases` (`apps/web/src/components/sync-status-bar.tsx:174-175`).
  - **Última confirmación**: `snapshot.lastConfirmedSyncAt` del bridge local o `syncConfirmedAt` de `checkSyncConnectivityAction` (`new Date().toISOString()` cuando `GET /api/v1/sync/manual-review` devuelve `200`, `apps/web/src/app/app/sync/server-fetch.ts:58`; `null` si `404`/`501`/`403`, `apps/web/src/app/app/sync/actions.ts:146-162`).
  - **Motivo de no ser líder**: `getSyncFollowerNotice()` (`apps/web/src/lib/offline/runtime-sync-runner.ts:59-61`), que devuelve `SYNC_FOLLOWER_NOTICE` (otra pestaña lidera, línea 6), `SYNC_UNSUPPORTED_NOTICE` (navegador sin bloqueo entre pestañas, línea 7), o `null` (esta pestaña lidera).
- **Límites duros**:
  - Proxy `/api/sync/[action]`: cuerpo máx. `8 MiB` (`sync-proxy.ts:5`), timeout `30 s` (`route.ts:13`).
  - API sync: rate limit `60 req/min` (`sync.controller.ts:15,25`, `sync-review.controller.ts:9,11,13`).
  - `app_private.sync_read_reviews`: **sin `LIMIT`** (`20261123000600_sync_pull_review.sql:46`).
  - `SyncStatusBar`: throttle de `30 s` para el probe al servidor (`sync-status-bar.tsx:21,102`).
- **Permisos**:
  - Proxy `/api/sync/[action]`: sesión Supabase + cookie de sucursal coincidente + `authorizeBranch` (`apps/web/src/app/api/sync/[action]/route.ts:33-34,60-66`).
  - `GET /api/v1/sync/manual-review` (`app_private.sync_read_reviews`): exige rol en `('owner','admin','manager','supervisor')` (`20261123000600_sync_pull_review.sql:45`; `42501` → `403` en `sync-manual-review.service.ts:42`). **Rechaza a `viewer`, `auditor`, `cashier`, `waiter` y `kitchen`** (`openManualReviewCount: null`, `syncConfirmedAt: null` en `actions.ts:155-162`).
  - `runtime-sync-runner` y `WebSyncBridge`: estado local del navegador sin permiso RBAC extra.
