# dash-kpi-function — función del dashboard operativo y tiempos de cocina
Agente: gemini · Nivel: A · Tiempo estimado: 90 min · Una migración

## Objetivo
Una sola llamada `app_private.read_branch_operational_dashboard(actor, request)` que devuelve todas las tarjetas
«Hoy», más la función hermana `app_private.read_branch_kitchen_times(actor, request)` para los tiempos de cocina.
Misma migración, sin tablas nuevas. El contrato lo fija este brief; nadie lo reinventa.

## Antes de escribir
Lee `docs/architecture/dashboard-sources.md` (mapa verificado con `archivo:línea`). Usa esas fuentes tal cual:
`read_branch_day_summary`, `list_inventory_alerts`, `app.orders`, `app.kds_events`. No reimplementes fórmulas.

## Archivos (solo estos)
- Nuevo: `supabase/migrations/20261130000100_branch_operational_dashboard.sql`
- Nuevo: `packages/shared-types/src/dashboard.ts` (+ export en `packages/shared-types/src/index.ts`)
- Nuevo: `packages/shared-types/src/dashboard.runtime.test.ts`
- Nuevo: `supabase/tests/branch_operational_dashboard_invariants.sql`
- Editable: `apps/api/src/operations/run-branch-day-summary-schema-verification.ts` (aplicar la migración nueva y correr el archivo nuevo)
- Editable: `.github/workflows/ci.yml` (hook `run_invariant` como el de `branch_range_summary_invariants.sql`)

## Contrato exacto
```ts
export const BRANCH_OPERATIONAL_DASHBOARD_SCHEMA_VERSION = 1;
export interface DashboardStockAlertV1 { itemId; itemName; unitCode; warehouseId; warehouseName; quantity; minQuantity; deficit }
export interface DashboardKitchenStationV1 { stationId: string; count: number; avgSeconds: number | null; p90Seconds: number | null }
export interface DashboardKitchenTimesV1 { windowDays: 7; from: string; to: string; stations: DashboardKitchenStationV1[] }
export interface BranchOperationalDashboardV1 {
  schemaVersion: 1; restaurantId: string; branchId: string;
  date: string;            // día local de la sucursal (YYYY-MM-DD)
  generatedAt: string;     // ISO UTC del servidor
  timeZone: string; currency: string;
  moneyVisible: boolean;   // false para viewer/auditor
  today: {
    salesMinor: number | null; tipsMinor: number | null; paymentCount: number;
    ordersPaid: { count: number; amountMinor: number | null; averageMinor: number | null };
    cancellations: { orders: number; captures: number; refundPendingMinor: number | null };
  };
  openOrders: { byStatus: readonly { status: 'draft' | 'open' | 'partially_paid'; count: number }[]; total: number };
  stockAlerts: null | { count: number; items: readonly DashboardStockAlertV1[]; hasMore: boolean };
  cash: null | { openShifts: number; registers: readonly { registerId: string; expectedCashBalanceMinor: number }[] };
  kitchen: DashboardKitchenTimesV1;
}
```

## Reglas no negociables
- `SECURITY DEFINER`, `search_path = ''`, `REVOKE` a `public/anon/authenticated/service_role` y `GRANT EXECUTE` solo a `app_api`. Sin tablas nuevas.
- `today` es copia literal de `read_branch_day_summary` (no recalcula); `stockAlerts` de `list_inventory_alerts`
  (recorta a 10 por déficit y calcula `count`/`hasMore`); `cash` de `shifts[].registers[]` del mismo resumen del día
  (no del reporte de caja, que excluye a viewer/auditor).
- `openOrders`: `COUNT(*) GROUP BY status` sobre `app.orders` para `draft`, `open`, `partially_paid` (los estados
  que la bandeja operativa considera activos), orden fijo, `total` = suma. Nunca paginar la bandeja.
- `kitchen`: ventana de 7 días locales que termina en `date`. Por `(order_item_id, station_id)`, primer
  `status='sent'` y primer `status='ready'` posterior, ambos por `received_at`; `avgSeconds` y `p90Seconds`
  enteros con `percentile_disc(0.9)` sobre los segundos ordenados (queda escrito para que la prueba sea
  determinista). Estación sin pares → `count = 0`, `avgSeconds` y `p90Seconds` `null`. El dashboard la llama
  dentro de la misma función para conservar una sola ida.
- **Permisos resueltos en SQL desde `p_actor_id`**, no desde el request: sin `reports.read` en la sucursal →
  `{"status":"denied"}`; sucursal ajena → `denied`. `moneyVisible` = tiene `reports.read` **y** su rol no es
  `viewer` ni `auditor`. Si `moneyVisible = false`, todos los importes y `cash` van `null` (los conteos no).
  Sin `catalog.read` → `stockAlerts: null`. No devuelvas ceros que parezcan datos.
- Parser **falla cerrado**: `openOrders.total` = suma de `byStatus`; `hasMore` coherente con `count` e
  `items.length`; `averageMinor === null` si `ordersPaid.count === 0` o si `amountMinor === null`; si
  `moneyVisible = false` ningún importe puede ser número y `cash` debe ser `null`; zona y moneda consistentes.

## Invariantes (archivo SQL nuevo)
Compara cada número con su fuente (day-summary, alertas) con los mismos datos; con 12 alertas exige
`items.length = 10`, `count = 12`, `hasMore = true`; actor sin `catalog.read` → `stockAlerts: null`; actor
`viewer` → `moneyVisible = false`, importes y `cash` en `null`; sucursal ajena → `denied`; tiempos sintéticos de
5 y 20 minutos → `avgSeconds = 750` y el p90 esperado; estación sin `ready` → `count = 0` y `null`; un ticket
de otra sucursal nunca entra.

## Hecho cuando
```powershell
. .\tools\agentic\use-node24.ps1
pnpm --filter @super-restaurant/shared-types run build
pnpm --filter @super-restaurant/shared-types run test
pnpm --filter @super-restaurant/api run typecheck
pnpm --filter @super-restaurant/api run lint
pnpm --filter @super-restaurant/api run build
pnpm --filter @super-restaurant/api run verify:branch-day-summary-schema:rollback
```
El verificador debe quedar `status=ok` con `local_cleanup stopped=true` y las funciones nuevas contadas. Pega en el
informe la salida real y el `EXPLAIN (ANALYZE, BUFFERS)` con datos sintéticos de 5 000 órdenes (presupuesto p95 <
300 ms; si lo supera, dilo y no lo escondas).

## Reglas
- Aplica Ponytail: el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores/seguridad/tests.
- No commitees, no hagas push. No toques el API (`reports.ts`) ni la web: eso es otra tarea.
- No inventes tablas, columnas ni métricas; lo que el mapa no permita medir queda fuera y se dice.
- Si el verificador no puede correr en tu entorno, dilo y entrega el diff; el orquestador lo corre.

## Informe
`.agents/reports/dash-kpi-function.md`, máximo 15 líneas con la salida real.
