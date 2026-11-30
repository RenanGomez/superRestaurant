# crm-segments-endpoint — informe
Estado: done · Nivel: B · Sin commit/push.
Archivos: apps/api/src/customer-segments.ts, apps/api/src/customer-segments.controller.ts, apps/api/src/customer-segments.test.ts, apps/api/src/app.module.ts, apps/api/package.json.
Endpoint: GET /api/v1/customers/segments (Cache-Control: private, no-store; reports.read en branchId obligatorio; parseCustomerSegmentsV1; 200/400/403/503).
Verificación (Node v24.19.0 / pnpm 11.19.0, todo exit 0):
- `pnpm --filter @super-restaurant/shared-types run build` → exit 0
- `pnpm --filter @super-restaurant/api run typecheck` → exit 0
- `pnpm --filter @super-restaurant/api run lint` → exit 0
- `pnpm --filter @super-restaurant/api run build` → exit 0
- `pnpm --filter @super-restaurant/api run test` → exit 0 (`node .test-dist/customer-segments.test.js`):
  `✔ GET /customers/segments returns valid CustomerSegmentsV1 and sets Cache-Control: private, no-store (6.1575ms)`
  `✔ GET /api/v1/customers/segments serves 200 with Cache-Control over HTTP through AppModule (1033.8902ms)`
  `ℹ tests 8 | pass 8 | fail 0 | duration_ms 1069.7056`
