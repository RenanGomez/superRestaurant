# dash-unit-tests — Informe final
Estado: done
## Archivos tocados
- Nuevo: `apps/web/src/lib/dashboard-today.test.ts` (moneyVisible=false, stockAlerts=null/hasMore, average=null, estados, cocina, empty, textos limpios)
- Nuevo: `apps/web/src/lib/dashboard-period.test.ts` (lunes/domingo, cruce mes/año, 29-feb, longitudes iguales −7d, `buildWeekColumns` literal y promedio `null`)
- Nuevo: `apps/web/src/lib/customer-segments.test.ts` (etiquetas ES, sin `phone`, `lastPurchaseAt:null`, `segmentsQuery`, `lastDaysRange`, vacío, `nextCursor`)
- Editado: `apps/web/package.json` (compilación y 3 comandos `node --import ./test/proxy-esm-loader.mjs` añadidos a `test`)

## Verificación (salida real)
- `pnpm --filter @super-restaurant/shared-types run build` → exit 0 (`$ tsc --project tsconfig.build.json`)
- `pnpm --filter @super-restaurant/web run test` → exit 0:
  - `dashboard-today.test.js`: `tests 3 / pass 3 / fail 0` (53.5ms)
  - `dashboard-period.test.js`: `tests 2 / pass 2 / fail 0` (96.5ms)
  - `customer-segments.test.js`: `tests 5 / pass 5 / fail 0` (198.6ms)
- `pnpm --filter @super-restaurant/web run typecheck` → exit 0; `lint` → exit 0 (0 warnings)
