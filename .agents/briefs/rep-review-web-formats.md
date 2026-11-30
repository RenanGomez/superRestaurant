# rep-review-web-formats — revisión cruzada del diff de dsh
Agente: gemini · Nivel: B · Solo lectura · Tiempo estimado: 12 min

## Objetivo
Revisar el diff sin commitear de `rep-screen-formats` (tres botones de exportación) y devolver hallazgos con severidad. No escribas código ni commitees.

## Qué revisar
```powershell
git diff -- apps/web/src/app/app/reports/day/range-export-button.tsx apps/web/src/lib/report-export.ts apps/web/src/lib/report-export.test.ts apps/web/e2e/visual/reports-day.spec.ts apps/web/src/app/api/reports/branch-range/export/route.ts
```

## Criterios (Ponytail: bugs, seguridad, carga real, tests, qué sobra)
- Tres botones con estado independiente: un fallo no bloquea ni deshabilita los otros; `aria-busy` y `role="alert"` correctos.
- El proxy `apps/web/src/app/api/reports/branch-range/export/route.ts` reenvía `format=csv|xlsx|pdf` y el `accept` correcto; rechaza formatos desconocidos con 400; no reenvía nada raro (cabeceras, token).
- Sin `alert/confirm/prompt`; targets de 44 px; sin aritmética de dinero en el cliente.
- `reports-day.spec.ts`: descarga real de los tres formatos y auditor de consola/red; nombres `range-summary_*.csv|xlsx|pdf`.
- Pruebas de `report-export.test.ts` cubren URL/escapado y mapeo de errores.

## Salida
`.agents/reports/rep-review-web-formats.md`, máximo 15 líneas: veredicto (APROBAR / CAMBIOS), hallazgos con archivo:línea y severidad P1/P2/P3, y qué falta probar. Sin código.

## Reglas
- Solo lectura. No toques archivos, no commitees, no hagas push.
- No inventes hallazgos: si algo es correcto, dilo.
