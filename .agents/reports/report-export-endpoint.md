Estado: implementación entregada para revisión; nivel B.
Cambios: endpoint CSV y pruebas; reutiliza `ReportsService.daySummary` y el serializador de la rama paralela.
Verificación:
```
git diff --check
```
```
pnpm --filter @super-restaurant/api run typecheck
[WARN] GET https://registry.npmjs.org/@nestjs/core/-/core-11.2.2.tgz error (ECONNREFUSED). Will retry in 10 seconds. 2 retries left.
```
NO VERIFICADO: typecheck, lint, compilación y tests; faltan node_modules y el registro rechazó conexiones. Falta `reports/export/csv.ts` de la otra rama.
NO VERIFICADO: CodeGraph no disponible en esta sesión.
Añadir después de `node .test-dist/reports.test.js`: `&& node .test-dist/reports.export.test.js`
