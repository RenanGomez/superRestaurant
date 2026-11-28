# Brief rev-rep-export-range-csv (nivel B, revisor: codex, SOLO LECTURA)

No edites archivos. No commit, no push, no PR.

Revisa el diff de la tarea **`rep-export-range-csv`** (rama `harness/rep-export-range-csv`, escritor dsh):

```powershell
git diff main...harness/rep-export-range-csv
```

**No hagas checkout de la rama.** Lee con `git show harness/rep-export-range-csv:apps/api/src/reports/export/csv.ts`.

## Contrato de referencia

`docs/plans/plan-2026-11-29-ola8-rango-y-formatos.md` §2.3: cabecera
`fecha,seccion,concepto,zona,moneda,importe,conteo,detalle`; por cada día las **mismas** filas del archivo diario con la fecha delante; al final una fila
`rango,totales,,<timeZone>,<currency>,<salesMinor>,<paymentCount>,propinas=...;efectivo=...;ordenes_pagadas=...;ticket=<averageMinor o vacío>`.
El archivo diario **no cambia** (siete columnas, sin `fecha`).

## Qué buscas

**P1 (bloquea):**
- el archivo diario cambia de columnas, orden o cabecera;
- el bloque `rango` no coincide sin tolerancia con `summary.totals`, o escribe `ticket=null`;
- las filas de dos días se mezclan o pierden el orden del día;
- se suma o se recalcula cualquier importe (debe venir del contrato);
- una fila no tiene 8 columnas cuando corresponde, o el escapado RFC 4180 se rompe con la fecha delante.

**P2/P3:** duplicación evitable, helper que ya existía, casos sin cubrir.

## Verificación

El orquestador ya ejecutó `node .test-dist/reports/export/csv.test.js` (13/13), typecheck y lint en 0. Si quieres evidencia propia sin tocar el árbol:

```powershell
git show harness/rep-export-range-csv:apps/api/src/reports/export/csv.ts
git show harness/rep-export-range-csv:apps/api/src/reports/export/csv.test.ts
```

## Salida

Informe en `.agents/reports/rev-rep-export-range-csv.md`, **máximo 12 líneas**:

```
VEREDICTO: APROBAR | APROBAR CON CAMBIOS | RECHAZAR
P1: <lista o "ninguno">
P2/P3: <lista o "ninguno">
EVIDENCIA: <bloque ``` con lo que comprobaste; NO VERIFICADO si algo no se pudo>
```
