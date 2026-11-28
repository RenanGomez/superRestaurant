I'll read the target file and apply the exact change.
**Informe — fix-http-flow-empty-day**

- Archivo: `apps/api/src/operations/http-flow-day-summary.ts:122` (una línea; 106 ya estaba corregida y el resto intacto).
- Cambio: `assert.deepEqual(empty.ordersPaid, { count: 0, amountMinor: 0, averageMinor: null });`
- Sin commit/push/Supabase/migración. Reporte en `.agents/reports/fix-http-flow-empty-day.md`.

Verificación:
```
pnpm --filter @super-restaurant/api run test:http:local -- --local-disposable-only
# Subtest: http flow: branch day summary equals captured payments, role gates and empty day
ok 7 - http flow: branch day summary equals captured payments, role gates and empty day
1..9
# tests 9
# pass 9
# fail 0
# duration_ms 87436.9987
```
Docker 29.8.2; cada stage terminó con `"stage":"local_cleanup","status":"ok"`. Sin riesgo residual: cambio solo en la aserción del día vacío.