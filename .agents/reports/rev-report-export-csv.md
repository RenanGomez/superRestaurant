VEREDICTO: RECHAZAR  
P1 (1): `apps/api/src/reports/export/csv.ts:43` — intercala movimientos con cajas y turnos; el contrato exige todas las filas `turno`, luego `caja` y luego `movimiento` — reunir cada sección antes de concatenarlas.  
P2 (1): `apps/api/src/reports/export/csv.test.ts:121` — la expectativa completa reproduce ese orden incorrecto — comparar contra el orden exigido, con varios turnos y cajas.  
P3 (0): Sin hallazgos.  
Verificación: revisión estática del diff, brief y plan; NO VERIFICADO: ejecución de pruebas.  
```text
git diff --stat main...harness/report-export-csv
 apps/api/package.json                   |   2 +-
 apps/api/src/reports/export/csv.test.ts | 203 ++++++++++++++++++++++++++++++++
 apps/api/src/reports/export/csv.ts      |  68 +++++++++++
 3 files changed, 272 insertions(+), 1 deletion(-)
```
NO VERIFICADO: reporte escrito en `.agents/reports/rev-report-export-csv.md`; la sesión tiene filesystem de solo lectura y el encargo prohíbe editar archivos.