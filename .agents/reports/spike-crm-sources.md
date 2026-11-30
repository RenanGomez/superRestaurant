# spike-crm-sources — hecha

Documento creado: `docs/architecture/crm-sources.md`. Estado: completado (solo lectura; sin cambios de código ni migraciones).

Hallazgos clave verificados (`archivo:línea` en el entregable):
- Tablas reales: `app.customers`, `app.customer_phones`, `app.customer_addresses` y `app.customer_command_events` llevan `restaurant_id` y RLS forzado; solo `customer_command_events` lleva `branch_id`.
- Pedidos pagados: `app.orders` no tiene `customer_id`; el enlace vive en `app.order_fulfillment_snapshots.customer_id` (nullable, solo captura confirmada) unido a `app.orders (status in ('paid','closed'))` y `app.payments (state='captured')`, usando `p.amount_minor` sin `p.tip_minor` igual que `read_branch_day_summary`.
- Contacto y eventos: teléfonos y direcciones salen sin enmascarar por `POST /customers/search` y `POST /customers/detail` bajo `customers.read` (`RBAC_MATRIX_V1.md:48`); no existe correo de cliente. `customer_command_events` sirve para altas (`profile_saved` con `expected_version=0`), no para supresiones (`deletedAt` forzado a `null`).
- Brechas y riesgos para ADR-017: sin segmentos, preferencias estructuradas (fuera de `fraction-exclusion` en mitades/pizza) ni consentimiento; desacople de scope (`customers` por restaurante vs pedidos por sucursal) y desalineación RBAC (`reports.read` incluye `viewer`/`auditor` que no tienen `customers.read`).

Verificación: inspección directa de migraciones SQL, `apps/api/src`, `packages/shared-types/src` y `docs/architecture/RBAC_MATRIX_V1.md`; sin modificaciones a código ni migraciones.
