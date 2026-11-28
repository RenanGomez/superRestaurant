Estado: DONE
Archivo: apps/web/src/app/api/reports/day-summary/export/route.ts
Cambio: `await upstream.arrayBuffer()` envuelto en `try/catch` propio que devuelve `new Response(null, { status: 503 })` ante error de lectura del cuerpo.
- `pnpm --filter @super-restaurant/web run typecheck` → exit 0 (`$ tsc --noEmit --project tsconfig.json`)
- `pnpm --filter @super-restaurant/web run lint` → exit 0 (`$ eslint --max-warnings=0 --config ../../eslint.config.mjs src`)
- `pnpm --filter @super-restaurant/web run test` → exit 0 (suites completas en verde, `# fail 0`)
- `pnpm --filter @super-restaurant/web run e2e:typecheck` → exit 0 (`$ tsc --noEmit --project tsconfig.e2e.json`)
