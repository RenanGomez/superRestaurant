# dash-review-fix — ok
- `apps/web/src/lib/dashboard-today.ts`: `cancellationsNote` siempre pinta `money(today.cancellations.refundPendingMinor)` sin comparar importes; `cashMetric` es `TodayMetricCard | null` y se omite de `metrics` cuando `cash === null`.
- `apps/web/src/lib/dashboard-today.test.ts`: caso `refundPendingMinor: 0` (`Devoluciones pendientes: $0.00`) y prueba `moneyVisible=false` verificando ausencia de tarjeta `cash` y `—` + «Importe oculto para tu rol» en `sales`, `average`, `tips`.
- Verificación (Node v24.19.0): `test` exit 0, `lint` exit 0, `typecheck` exit 0.
- `dashboard-today.test.js`: 4/4 pass, 0 fail (46.705 ms):
  - `buildTodayView formats server figures, order statuses, stock overflow, and kitchen times` (20.0057 ms)
  - `moneyVisible=false renders all monetary amounts as — and omits cash balances (never 0)` (1.3682 ms)
  - `average ticket null with zero paid orders shows — and empty only when no payments and no paid orders` (6.0161 ms)
  - `refundPendingMinor=0 renders Devoluciones pendientes: $0.00 without comparing amounts` (3.5225 ms)
