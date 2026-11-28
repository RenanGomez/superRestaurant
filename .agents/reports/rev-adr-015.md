VEREDICTO: APROBAR CON CAMBIOS  
P1: ninguno  
P2/P3: La §2 plantea una falsa disyuntiva: el impuesto también puede recalcularse desde la regla congelada, como ya hace la API; eso no equivale a usar el catálogo vigente. Aclarar que el importe histórico no está persistido y que reconstruirlo exige un recálculo.  
NO VERIFICADO: creación de `.agents/reports/rev-adr-015.md`; la sesión permite solo lectura.  
EVIDENCIA:
```text
rg -n 'taxMinor: totals.taxTotal|ORDER_DISCOUNT_ALLOCATION_STRATEGY =|ningún total se calcula en el cliente|Veredicto: faltan datos' apps/api/src/orders.ts packages/domain/src/order-totals.ts docs/architecture/metrics-catalog.md docs/architecture/report-tax-sources.md
packages/domain/src/order-totals.ts:82:export const ORDER_DISCOUNT_ALLOCATION_STRATEGY = "largest-remainder-post-tax-line-total-v1";
docs/architecture/metrics-catalog.md:4:Regla operativa: **ningún total se calcula en el cliente; el cliente solo formatea** enteros en unidad menor y marcas de tiempo (`apps/web/src/lib/day-summary.ts:50`).
apps/api/src/orders.ts:1077:      taxMinor: totals.taxTotal.amountMinor,
docs/architecture/report-tax-sources.md:62:Veredicto: faltan datos - faltan: (1) flujo persistido de descuentos (`orders.discount.apply`) con motivo y autorización en el agregado/auditoría; (2) marca o clasificación persistida de cortesía (`comp`); (3) **importe** fiscal congelado por línea: la regla de interacción ya existe en dominio — el impuesto se calcula por línea y el descuento de orden se reparte después con `ORDER_DISCOUNT_ALLOCATION_STRATEGY = "largest-remainder-post-tax-line-total-v1"` (`packages/domain/src/order-totals.ts:82,220,263`), pero ni la base gravable ni el impuesto resultante se persisten, así que el reporte no puede reconstruirlos sobre ventas históricas; (4) agregación SQL por tasa y modalidad (`included`/`excluded`) más tabla de reembolsos ejecutados para derivar venta bruta, neta e impuestos.
```