# fix-range-rejected-echo — nivel B

- Cambio: `rangeRejected` normaliza `from`/`to` a `null` (`?? null`); sin tocar `rawRangeField` ni orden de claves.
- Tests: POST sin `from` → `{from:null,to:"2026-10-09",maxDays:31}`; GET sin `from` → mismo cuerpo; casos existentes intactos. 9/9 verdes.
- Sin commit ni push; solo esos dos archivos, reporte fuera del diff.

```
pnpm --filter @super-restaurant/api exec tsc --project tsconfig.test.build.json
node apps/api/.test-dist/reports.range.test.js   -> # pass 9 / # fail 0
pnpm --filter @super-restaurant/api run typecheck -> $ tsc --noEmit (sin errores)
pnpm --filter @super-restaurant/api run lint      -> $ eslint --max-warnings=0 (sin errores)
```
