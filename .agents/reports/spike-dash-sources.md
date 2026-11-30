# Informe: spike-dash-sources
- **Estado**: completed (solo lectura; cero código/migraciones tocados)
- **Entregable**: `docs/architecture/dashboard-sources.md`
- **Veredictos por tarjeta**:
  1. Ventas/tickets/promedio/propinas/cancelaciones: **medible hoy** (`read_branch_day_summary`, `reports.read`; tope silencioso de 50 turnos en `shifts`, día vacío válido con `averageMinor: null`).
  2. Órdenes abiertas por estado: **medible con recorte** (`draft`/`open`/`partially_paid`; `branch-order-work-tray` pagina máx. 100 sin `COUNT GROUP BY`; `orders.read`, `customers.read` opcional).
  3. Stock bajo mínimo: **medible hoy** (`list_inventory_alerts`, `catalog.read`; sin `LIMIT`, ordenado por `deficit desc`, recortar en proyección para «hay más»).
  4. Turno y caja esperada: **medible con recorte** (máx. 1 turno abierto por índice único, pero múltiples cajas abiertas; `read_cash_register_operational_report` requiere `register_id`/`device_id` y `cash-register.manage` excluyendo `viewer`/`auditor`; `read_branch_day_summary.shifts` cubre todas las cajas para `reports.read`).
  5. Tiempos de cocina: **medible con recorte** (`app.kds_events` tiene `received_at` por `order_item_id` y `station_id` —no por ticket—, pero falta lector SQL agregado e índice por fecha; `kds.read`).
  6. Sync: **medible con recorte** (`/api/sync` no tiene resumen; pendientes y `getSyncFollowerNotice()` son locales de pestaña líder; `manual-review` solo admite `owner`/`admin`/`manager`/`supervisor`).
- **Hallazgo de permisos**: no existe un permiso único para las 6 tarjetas (`reports.read`, `orders.read`, `catalog.read`, `cash-register.manage`, `kds.read` y roles supervisor en `sync_read_reviews`).
