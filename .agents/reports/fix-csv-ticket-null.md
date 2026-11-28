# fix-csv-ticket-null — hecha
Cambios: `averageTicket()` devuelve "" para `averageMinor` null o undefined (sin cast); dos tests nuevos cubren `null` y `15000`.
Archivos: apps/api/src/reports/export/csv.ts, apps/api/src/reports/export/csv.test.ts
Verificación:
```
pnpm --filter @super-restaurant/api exec tsc --project tsconfig.test.build.json   # EXIT=0
node .test-dist/reports/export/csv.test.js   # "# tests 7 # pass 7 # fail 0" EXIT=0
pnpm --filter @super-restaurant/api run typecheck   # EXIT=0
pnpm --filter @super-restaurant/api run lint   # EXIT=0
```
Riesgos/pendientes: Ninguno.
Notas: El worktree no traía node_modules; instalé `@super-restaurant/api...` y compilé `shared-types`/`domain` para verificar. Sin commit ni push.
