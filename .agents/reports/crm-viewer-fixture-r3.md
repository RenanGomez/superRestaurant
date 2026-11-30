Now I'll make the edits. First the fixture:
## Estado
done — auditor sembrado, spec con moneyVisible y variante readonly; 4 puertas exit=0.
## Qué hice
- Fixtures: `auditor` tras `viewer`, sin tocar existentes ni orden.
- Spec: `moneyVisible` de `E2E_MONEY_VISIBLE` (true/false, otro→skip), helper `assertTodayBlock` reusado, 5 métricas + aviso por tarjeta de importe, bloque `E2E_READONLY_AUTH` en /app, /app/reports/dashboard e /app/inventario?tab=compras sin `/\$\s?\d/u` ni alertas.
- Runbook §14 «Cuenta de solo lectura local».
## Archivos tocados
- http-test-fixtures.ts; dashboard.spec.ts; guia-de-pruebas-operador.md
## Verificación
```text
> pnpm --filter @super-restaurant/api typecheck  →  $ tsc --noEmit --project tsconfig.json  / exit=0
> pnpm --filter @super-restaurant/api lint  →  $ eslint --max-warnings=0 --config ../../eslint.config.mjs src  / exit=0
> pnpm --filter @super-restaurant/web e2e:typecheck  →  $ tsc --noEmit --project tsconfig.e2e.json  / exit=0  ·  web lint → eslint ... src  / exit=0
```
## Riesgos / dudas — «Ticket promedio» sin ventas usa estado vacío (omite aviso); no corrí Playwright (brief). Notas: ninguna.