# Fuentes de datos para venta bruta, neta, descuentos, cortesías e impuestos

Mapa verificado sobre el repositorio para evaluar `rep-gross-net-tax` (`docs/architecture/metrics-catalog.md:9,15,19`).

## 1. Descuentos

- **Dónde viven:** solo en el dominio y en el codec JSON de `app.orders.aggregate`, como claves opcionales: `orderDiscount` en la orden (`packages/domain/src/order.ts:81`, `apps/api/src/persistence/order-persistence-codec.ts:170,256,278`) y `items[].lineDiscount` en cada línea (`packages/domain/src/order-totals.ts:133`, `apps/api/src/persistence/order-persistence-codec.ts:151,410,420`). No existen columnas ni tablas SQL de descuentos en `app.orders` (`supabase/migrations/20260902000200_create_orders_realtime.sql:3-35`) ni en `app.payments` (`supabase/migrations/20260903000200_create_cash_registers_simple_payments.sql:64-105`).
- **Importe congelado vs. referencia:** son **importes congelados** en unidad menor más referencia de regla: `{ discountId, discountRuleVersion, amount: { amountMinor, currency } }` (`packages/domain/src/order-totals.ts:74-79`, `apps/api/src/persistence/order-persistence-codec.ts:93-97,579-590`); `orderDiscount` añade `allocationStrategy: "largest-remainder-post-tax-line-total-v1"` (`packages/domain/src/order-totals.ts:82-87`, `apps/api/src/persistence/order-persistence-codec.ts:99-101,592-604`).
- **Motivo y persistencia real hoy:** `app.orders.aggregate` **no guarda motivo ni autorización** en `orderDiscount`/`lineDiscount` (`exactRecord` rechaza claves adicionales en `order-persistence-codec.ts:584,597`). Además, `confirm_capture_order` rechaza ambas claves al crear la orden (`supabase/migrations/20261123000500_confirm_pizza_v2_and_zone_coverage.sql:128-140,536-538`) y no existe aún el flujo `orders.discount.apply` (`apps/web/e2e/journeys/journey-8-discount-courtesy.spec.ts:9`, `docs/agentic/coverage-m1.md:124`); `OrderDiscount` solo está declarado en el catálogo de sync (`packages/shared-types/src/sync.ts:68,80,140`).

## 2. Impuestos

- **Persistencia de `taxMinor`:** `app.orders.aggregate` **no persiste `taxMinor`** ni montos calculados (`apps/api/src/persistence/order-persistence-codec.ts:159-180`). Solo congela opcionalmente la regla fiscal por línea en `items[].snapshot.tax` cuando `app.menu_products.tax_id IS NOT NULL` (`supabase/migrations/20260902000100_create_menu_catalog.sql:45-50`, `supabase/migrations/20261123000500_confirm_pizza_v2_and_zone_coverage.sql:519-526`, `order-persistence-codec.ts:85-91,447,545-561`).
- **Cálculo en lectura:** `taxMinor` se deriva al vuelo en `OrderDetailTotalsV1` (opcional en el contrato `packages/shared-types/src/orders.ts:388,685-700`; emitido siempre por `apps/api/src/orders.ts:1077` como `totals.taxTotal.amountMinor`) y en la cotización efímera `CaptureLineQuoteResultV1` (`packages/shared-types/src/capture-line-quote.ts:45-49`, `apps/api/src/captures.ts:2079-2084`).
- **Incluido vs. excluido en `itemsTotalMinor`/`totalMinor`:** en dominio (`packages/domain/src/order-totals.ts:288-305`), `inclusion: "included"` extrae el impuesto del subtotal (`total = subtotal`) e `inclusion: "excluded"` lo suma (`total = subtotal + taxAmount`). En ambos casos, `itemsTotalMinor = subtotalBeforeOrderDiscount - orderDiscount` (`apps/api/src/orders.ts:1043`) y `totalMinor = itemsTotalMinor + deliveryChargeMinor + tipMinor` (`packages/shared-types/src/orders.ts:698`) **ya incluyen** el impuesto; `taxMinor` en `OrderDetailTotalsV1` es informativo, no se suma al total y se calcula antes de `orderDiscount` (`packages/shared-types/src/orders.ts:385-387`, `packages/domain/src/order-totals.ts:220,255-280`).
- **Desglose por tasa:** cada línea con `snapshot.tax` conserva `taxId`, `name`, `taxRuleVersion`, `rate: { numerator, denominator }` e `inclusion`, pero no guarda importes fiscales ni existe consulta SQL que agregue por tasa (`docs/architecture/metrics-catalog.md:19`); la API solo expone el agregado `taxMinor`.

## 3. Cortesías

No existe hoy un concepto persistido de cortesía/`comp` en dominio, contratos, API ni migraciones. Búsqueda demostrativa:

```powershell
git grep -n -i -E "cortes|courtesy|\bcomp\b|comped|complimentary" -- packages/domain/src packages/shared-types/src apps/api/src supabase/migrations ':!*test*'
# Salida: vacía (exit code 1)
```

Solo existe un literal de prueba `discountId: "comp"` en `packages/domain/src/order-totals.test.ts:439` y la prueba E2E diferida `apps/web/e2e/journeys/journey-8-discount-courtesy.spec.ts:9`.

## 4. Payload real de ejemplo

Fixture de línea con impuesto y descuento de línea en `apps/api/src/persistence/order-persistence-codec.test.ts:77-111` (serializado por `encodeOrderItem` en `order-persistence-codec.ts:405-456,545-590`, con `rate` verificado en `:215-218`):

```json
{
  "orderItemId": "item-1",
  "quantity": 2,
  "snapshot": {
    "catalogVersion": "catalog-v3",
    "productId": "product-1",
    "name": "Tacos",
    "sku": "TACO-1",
    "stationId": "station-1",
    "unit": "piece",
    "unitPrice": { "amountMinor": 3500, "currency": "MXN" },
    "modifiers": [
      { "modifierId": "modifier-1", "name": "Extra queso", "groupId": "group-1", "groupName": "Extras", "groupCatalogVersion": "group-v2", "unitPrice": { "amountMinor": 500, "currency": "MXN" }, "quantity": 1 }
    ],
    "tax": { "taxId": "tax-iva", "name": "IVA", "taxRuleVersion": "iva-v1", "rate": { "numerator": "16", "denominator": "100" }, "inclusion": "excluded" }
  },
  "lineDiscount": { "discountId": "discount-1", "discountRuleVersion": "discount-v1", "amount": { "amountMinor": 100, "currency": "MXN" } },
  "note": "Sin cebolla",
  "restaurantId": "restaurant-1",
  "branchId": "branch-1",
  "status": "pending"
}
```

Lleva `snapshot.tax` y `lineDiscount` (sin `orderDiscount`, sin motivo y sin cortesía). En pruebas SQL (`supabase/tests/capture_repeat_order_invariants.sql:77-91`), los `app.orders.aggregate` insertados no llevan ni `tax` ni descuentos.

## 5. Veredicto

Veredicto: faltan datos - faltan: (1) flujo persistido de descuentos (`orders.discount.apply`) con motivo y autorización en el agregado/auditoría; (2) marca o clasificación persistida de cortesía (`comp`); (3) **importe** fiscal congelado por línea: la regla de interacción ya existe en dominio — el impuesto se calcula por línea y el descuento de orden se reparte después con `ORDER_DISCOUNT_ALLOCATION_STRATEGY = "largest-remainder-post-tax-line-total-v1"` (`packages/domain/src/order-totals.ts:82,220,263`), pero ni la base gravable ni el impuesto resultante se persisten, así que el reporte no puede reconstruirlos sobre ventas históricas; (4) agregación SQL por tasa y modalidad (`included`/`excluded`) más tabla de reembolsos ejecutados para derivar venta bruta, neta e impuestos.

Nota: el punto 3 no reabre la estrategia de reparto — está decidida y probada en dominio; lo que falta es su resultado persistido y su agregación.

Se abre `adr-015-fiscal-tax-report` y `rep-gross-net-tax` **no** se implementa en esta etapa.
