# crm-segments-sql — segmentos de cliente en SQL
Agente: gemini · Nivel: A · Tiempo estimado: 90 min · Una migración nueva

## Objetivo
`app_private.list_customer_segments(actor, request)` devuelve los segmentos medidos sobre pedidos pagados, con el
contrato y los umbrales de `ADR-017` §2.1. Solo lectura, sin tablas nuevas, y con el enlace real
cliente↔pedido (`order_fulfillment_snapshots.customer_id`).

## Antes de escribir
Lee `docs/adr/ADR-017.md` §2.1 y `docs/architecture/crm-sources.md`. El ADR manda sobre los umbrales; si algo no
encaja con las columnas reales, para y repórtalo, no improvises otra definición.

## Archivos (solo estos)
- Nuevo: `supabase/migrations/20261201000100_customer_segments.sql`
- Nuevo: `packages/shared-types/src/customer-segments.ts` (+ export en `src/index.ts`)
- Nuevo: `packages/shared-types/src/customer-segments.runtime.test.ts`
- Nuevo: `supabase/tests/customer_segments_invariants.sql`
- Editable: `apps/api/src/operations/run-branch-day-summary-schema-verification.ts` (aplicar la migración nueva y correr el archivo nuevo)
- Editable: `.github/workflows/ci.yml` (hook `run_invariant`)
- Editable: `packages/shared-types/package.json` (solo la cadena de `test`)

## Contrato exacto
```ts
export interface CustomerSegmentsV1 {
  readonly schemaVersion: 1;
  readonly restaurantId: string;
  readonly branchId: string | null;       // null = todo el restaurante, solo con alcance de restaurante
  readonly from: string; readonly to: string;
  readonly currency: string; readonly timeZone: string;
  readonly items: readonly {
    readonly customerId: string;
    readonly displayName: string;
    readonly segment: "new" | "recurring" | "inactive";
    readonly ordersCount: number;
    readonly spentMinor: number;
    readonly averageMinor: number | null;
    readonly lastPurchaseAt: string | null;
    readonly dominantChannel: "table" | "counter" | "takeout" | "delivery" | null;
    readonly phone?: string;              // solo con customers.read
  }[];
  readonly totalsBySegment: readonly { readonly segment: "new" | "recurring" | "inactive"; readonly customers: number }[];
  readonly nextCursor: string | null;
}
```

## Reglas no negociables
- **Enlace real:** `order_fulfillment_snapshots.customer_id` (nullable) → `orders.status in ('paid','closed')` →
  `payments.state='captured'`. Fecha de compra del pedido = `max(payments.captured_at)`. `spentMinor` =
  `sum(payments.amount_minor)` sin propinas; `averageMinor` = división entera media hacia arriba, `null` si
  `ordersCount = 0` (misma fórmula que el resumen diario).
- **Segmentos (ADR-017 §2.1):** `new` = exactamente 1 pedido pagado dentro del periodo y **0** antes de `from`;
  `recurring` = `>= minOrders` en el periodo (`minOrders` por defecto 3, rango 2..20); `inactive` = `>= 1` en
  `[from - 180, from)` y **0** dentro. Precedencia `new → recurring → inactive`. El residual con historial y
  1..N−1 pedidos **no se lista**. Un cliente sin pedidos no aparece.
- **Periodo:** `[from, to]` en días locales del restaurante; máximo **366** días. Inválido → `{status:"rejected", from, to, maxDays:366}`.
- **Permisos resueltos en SQL desde `p_actor_id`:** sin `reports.read` en el alcance → `denied`.
  `branchId = null` exige alcance de restaurante; un actor de sucursal solo ve su sucursal. El teléfono sale
  **solo** si el actor tiene `customers.read`; `viewer`/`auditor` nunca lo tienen.
- **Aislamiento:** filtra por `restaurant_id` del actor y por la sucursal permitida; un cliente de otro
  restaurante nunca aparece.
- **Paginación:** orden estable `lastPurchaseAt desc, customerId`; `limit` por defecto 50, máximo 200;
  `nextCursor` opaco y estable (codifica la última clave). `totalsBySegment` se calcula sobre **todo** el conjunto
  filtrado, no sobre la página.
- `SECURITY DEFINER`, `search_path = ''`, `REVOKE` a `public/anon/authenticated/service_role` y `GRANT EXECUTE`
  solo a `app_api`. Sin tablas nuevas.
- Parser **falla cerrado**: segmento fuera del enum, `averageMinor` incoherente con `spentMinor/ordersCount`,
  totales que no suman, `phone` presente cuando no debía, cursor no nulo sin más páginas.

## Invariantes (archivo SQL nuevo)
Un cliente nuevo, uno con 3 pedidos, uno con pedidos solo antes del periodo y uno con 1 pedido y historial previo
(el residual no aparece). Cliente de otro restaurante ausente. Actor sin `customers.read` sin `phone` y con
`customers.read` con `phone`. `spend=100001` con 3 pedidos → `averageMinor=33334`. `totalsBySegment` suma
`items` sin paginar. Paginación: dos páginas con cursor no repiten ni pierden clientes. 367 días → `rejected`.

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
El verificador debe quedar `status=ok` con `local_cleanup stopped=true` y `+1` función. Pega la salida real y el
`EXPLAIN (ANALYZE, BUFFERS)` con datos sintéticos (2 000 clientes, 10 000 pedidos) con presupuesto p95 < 400 ms.

## Reglas
- Aplica Ponytail: el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores/seguridad/tests.
- No commitees, no hagas push. No toques el API ni la web.
- Sin correo ni dirección en la respuesta. Sin tablas de segmentos.
- Si `pnpm` no resuelve, dilo y entrega el diff.

## Informe
`.agents/reports/crm-segments-sql.md`, máximo 15 líneas con la salida real.
