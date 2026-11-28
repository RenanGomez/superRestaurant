Estado: BLOQUEADO; compilación corregida, test falla en autenticación.
Cambio: scope usa parseBranchScope y validación como reports.test.ts.
Verificación (salida real):
```text
pnpm --filter @super-restaurant/api exec tsc --project tsconfig.test.build.json → exit 0 (sin salida)
node .test-dist/reports.export.test.js → exit 1
# pass 1
# fail 2
error: 'Unauthorized Exception'
pnpm --filter @super-restaurant/api run typecheck → $ tsc --noEmit --project tsconfig.json (exit 0)
pnpm --filter @super-restaurant/api run lint → $ eslint --max-warnings=0 --config ../../eslint.config.mjs src (exit 0)
```
