# crm-segments-sql
- **Estado:** done
- **Archivos:** `supabase/migrations/20261201000100_customer_segments.sql`, `packages/shared-types/src/customer-segments.ts` (+`index.ts`, `package.json`, `customer-segments.runtime.test.ts`), `supabase/tests/customer_segments_invariants.sql`, `apps/api/src/operations/run-branch-day-summary-schema-verification.ts`, `.github/workflows/ci.yml`
- **Alcance:** `app_private.list_customer_segments(uuid,jsonb)` `SECURITY DEFINER` (`search_path=''`, solo `app_api`, 0 tablas nuevas, +1 índice parcial), ADR-017 §2.1 (`new`/`recurring`/`inactive`, residual excluido, `averageMinor` medio hacia arriba, periodo ≤366d, `phone` solo con `customers.read`, `branchId=null` solo `owner`/`admin`, cursor opaco estable).
- **Gates:** `shared-types` build/lint/test (OK), `api` typecheck/lint/build (OK), `verify:branch-day-summary-schema:rollback` (OK).
- **Verificador rollback (salida real):**
  `{"stage":"branch_day_summary_rollback","status":"ok","runId":"d223436b666749c299f7f05db302fc63","segmentsBaseline":{"securedTables":69,"policies":15,"securityDefinerFunctions":163},"segmentsMigrated":{"securedTables":69,"policies":15,"securityDefinerFunctions":164},"segmentsPostcheck":{"securedTables":69,"policies":15,"securityDefinerFunctions":163}}`
  `{"stage":"local_cleanup","status":"ok","stopped":true,"runId":"d223436b666749c299f7f05db302fc63","marker":"LOCAL_BRANCH_DAY_SUMMARY_ONLY"}`
- **EXPLAIN (ANALYZE, BUFFERS) (2 000 clientes, 10 000 pedidos, presupuesto p95 < 400 ms):**
  - 20 corridas de `app_private.list_customer_segments`: p50 = `171.66 ms`, p95 = `193.86 ms` (min `156.87 ms`, max `193.86 ms`).
  - Función: `Result (actual time=181.976..181.977 rows=1) | Buffers: shared hit=2246 | Planning Time: 0.025 ms | Execution Time: 181.986 ms`.
  - Núcleo CTE (`paid_orders` + `customer_stats`): `HashAggregate 10000 rows (Batches: 1, Memory Usage: 6033kB) | Buffers: shared hit=1791 | Execution Time: 76.509 ms`.
