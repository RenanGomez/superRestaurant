VEREDICTO: RECHAZAR  
P1: Si falta `from` o `to`, su valor es `undefined` y se omite al serializar el 400; incumple la respuesta requerida con ambos campos.  
P2/P3: `rangeSummary` opcional; falta prueba propia del 504 y de autorización real por sucursal y rol.  
EVIDENCIA:
```powershell
git show harness/rep-range-endpoint:apps/api/src/reports.controller.ts | Select-String -Pattern 'throw rangeRejected\(query.from, query.to\)|from,|to,|maxDays: BRANCH_RANGE_SUMMARY_MAX_DAYS'
      throw rangeRejected(query.from, query.to);
    from,
    to,
    maxDays: BRANCH_RANGE_SUMMARY_MAX_DAYS,
```
NO VERIFICADO: ejecución de pruebas; revisión estática solamente.  
NO CREADO: `.agents/reports/rev-rep-range-endpoint.md`; el entorno permite solo lectura.