# Brief fix-http-flow-average-ticket (nivel B, escritor: dsh)

Trabajas en el repo del orquestador, rama `feat/o7-sql-average-ticket`. **No hagas commit.** Un archivo.

## Fallo real (CI, paso «Run local HTTP flow»)

```
AssertionError: operator: 'deepStrictEqual', actual: [Object], expected: [Object]
```

`apps/api/src/operations/http-flow-day-summary.ts:106` compara el resumen del API con la forma vieja:

```ts
assert.deepEqual(summary.ordersPaid, { count: 3, amountMinor: totalSales });
```

La migración nueva hace que el servidor emita también `averageMinor`, así que la igualdad estricta falla.

## Cambio exacto (solo este archivo)

Sustituye esa línea por una comprobación que **acepte y verifique** el campo nuevo:

```ts
assert.deepEqual(summary.ordersPaid, {
  count: 3,
  amountMinor: totalSales,
  averageMinor: Math.round(totalSales / 3),
});
```

- Usa `Math.round` (media hacia arriba para positivos) como expectativa **independiente** de la fórmula de SQL; no copies `(2a+n)/(2n)`.
- No cambies ninguna otra aserción, ni el escenario, ni los importes.
- Si el resumen del escenario no tiene exactamente 3 órdenes pagadas, ajusta el divisor al número real que ya usa la línea (`3`), no el escenario.

## Hecho cuando

```
pnpm --filter @super-restaurant/api exec tsc --project tsconfig.test.build.json
pnpm --filter @super-restaurant/api run test
```

Ambos en 0. El flujo HTTP completo (`test:http:local`) necesita PostgreSQL desechable; si no puedes correrlo, dilo: `NO VERIFICADO (PostgreSQL)` y el orquestador lo corre.

## Reglas

- No commit, no push, no Supabase remoto.
- No toques la migración, los invariantes ni el verificador.
- Informe en `.agents/reports/fix-http-flow-average-ticket.md`, máximo 8 líneas, con la salida real.
