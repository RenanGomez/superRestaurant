# Brief fix-http-flow-empty-day (nivel B, escritor: dsh)

Trabajas en el repo del orquestador, rama `feat/o7-sql-average-ticket`. **No hagas commit.** Una línea.

## Fallo real (salida del flujo HTTP local)

```
not ok 7 - http flow: branch day summary equals captured payments, role gates and empty day
  +   averageMinor: null,
      { amountMinor: 0, count: 0 }
```

`apps/api/src/operations/http-flow-day-summary.ts:122` sigue esperando la forma vieja del día vacío:

```ts
assert.deepEqual(empty.ordersPaid, { count: 0, amountMinor: 0 });
```

Con la migración `averageMinor`, el día sin órdenes pagadas responde `{ count: 0, amountMinor: 0, averageMinor: null }`, que es justo lo que exige el contrato (el campo **está** y es `null`, no ausente).

## Cambio exacto (solo esta línea y este archivo)

```ts
assert.deepEqual(empty.ordersPaid, { count: 0, amountMinor: 0, averageMinor: null });
```

No cambies nada más: ni las otras aserciones, ni el escenario, ni la línea 106 que ya está corregida.

## Hecho cuando

```
pnpm --filter @super-restaurant/api run test:http:local -- --local-disposable-only
```

En verde (`# fail 0`). Requiere Docker y PostgreSQL desechable; si no puedes, dilo: `NO VERIFICADO (PostgreSQL)` y el orquestador lo corre.

## Reglas

- No commit, no push, no Supabase remoto, no toques la migración ni los invariantes.
- Informe en `.agents/reports/fix-http-flow-empty-day.md`, máximo 8 líneas, con la salida real.
