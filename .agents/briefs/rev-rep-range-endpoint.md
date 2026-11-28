# Brief rev-rep-range-endpoint (nivel B, revisor: codex, SOLO LECTURA)

No edites archivos. No commit, no push, no PR.

Revisa el diff de **`rep-range-endpoint`** (rama `harness/rep-range-endpoint`, escritor gemini):

```powershell
git diff main...harness/rep-range-endpoint
```

No hagas checkout de la rama; usa `git show harness/rep-range-endpoint:<ruta>`.

## Contrato de referencia

`docs/plans/plan-2026-11-29-ola8-rango-y-formatos.md` §2.2:

- `POST /reports/branch-range` devuelve `BranchRangeSummaryV1`;
- `GET /reports/branch-range/export` devuelve CSV con `content-disposition: attachment; filename="range-summary_<branchId>_<from>_<to>_<YYYYMMDDTHHmmssZ>.csv"`, `content-type: text/csv; charset=utf-8` y `Cache-Control: private, no-store`;
- errores: `400 REPORT_RANGE_REJECTED` (`{ from, to, maxDays }`), `400 REPORT_EXPORT_FORMAT_REJECTED`, `403 ACTION_NOT_AUTHORIZED`, `413 REPORT_EXPORT_TOO_LARGE` (`{ rows, maxRows }`), `504 REPORT_EXPORT_TIMEOUT`;
- no escribe nada ni cachea; el export del día no cambia.

## Qué buscas

**P1 (bloquea):**
- el export del **día** cambia de cabeceras, nombre de archivo o `bom`;
- un rango inválido llega al servicio (debe rechazarse antes) o el 400 no trae `{ from, to, maxDays: 31 }`;
- una sucursal ajena o un rol sin `reports.read` responde 200;
- el `branchId`/fechas del nombre de archivo salen de otra fuente que el rango autorizado;
- el servicio acepta un resumen cuyo `from`/`to`/`scope` no son los pedidos (defensa en profundidad);
- `REPORT_EXPORT_TOO_LARGE` o `REPORT_EXPORT_TIMEOUT` dejan de aplicarse al rango.

**P2/P3:** el puerto con `rangeSummary` **opcional**, el helper `exportCsv` genérico, duplicación con `exportDaySummary`, y la falta de prueba propia de 504 (ya declarada como deuda por el motor).

## Verificación

El orquestador y el motor reportan 8/8 tests del módulo, typecheck, lint, build y la suite completa del API en 0. Si quieres evidencia propia, lee los archivos con `git show`; no ejecutes checkout.

## Salida

Informe en `.agents/reports/rev-rep-range-endpoint.md`, **máximo 12 líneas**:

```
VEREDICTO: APROBAR | APROBAR CON CAMBIOS | RECHAZAR
P1: <lista o "ninguno">
P2/P3: <lista o "ninguno">
EVIDENCIA: <bloque ``` con lo comprobado; NO VERIFICADO si algo no se pudo>
```
