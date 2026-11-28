# Brief rev-report-export-csv (revisión de par, solo lectura, escritor: codex)

**No edites archivos. No hagas commit ni push.** Esta es una revisión de par: lees el diff de otro motor y emites veredicto.

## Qué revisas

Rama `harness/report-export-csv` (motor: dsh). Diff contra `main`:

```
git diff main...harness/report-export-csv
```

El contrato es `docs/plans/plan-2026-11-28-ola7-exportaciones.md` §2.1 y `.agents/briefs/report-export-csv.md`.

## Criterios (en este orden)

1. **P1 — corrección**: ¿el serializador cumple RFC 4180 (comillas, comilla duplicada, `\r\n` final, BOM opcional)? ¿Escapa también el campo de la **cabecera**? ¿Una fila con menos columnas se serializa sin rellenar? ¿Los importes se escriben tal cual (sin `Number`, `toFixed`, `toLocaleString`, sin notación científica)? ¿Un día sin pagos produce cabecera y ninguna fila de canal/método?
2. **P1 — orden y contenido del mapeo**: compara fila a fila con la tabla del brief (7 columnas, orden `totales → ordenes → entregas → cancelaciones → canal → metodo → turno → caja → movimiento`). Comprueba que `ordersPaid.averageMinor` **no** se inventa cuando el campo no existe y que `null` → celda vacía mientras `0` → `"0"`.
3. **P1 — seguridad/negocio**: ¿hay aritmética monetaria en este módulo? No debe haberla. ¿Se cuela dinero formateado con locale?
4. **P2**: nombres, duplicación, comentarios que mienten, tests débiles (comparaciones parciales en vez de la fila completa), un test que no podría fallar.
5. **P3**: estilo, coherencia con `apps/api/src/reports.ts` y con el resto de `apps/api/src`.

## Salida (`.agents/reports/rev-report-export-csv.md`, máximo 15 líneas)

```
VEREDICTO: APROBAR | RECHAZAR
P1 (<n>): <archivo:línea> — <qué> — <cómo corregirlo>
P2 (<n>): ...
P3 (<n>): ...
```

Sin P1 abiertos no hay APROBAR. Si no hay hallazgos, dilo con la evidencia que miraste (qué archivos y qué líneas). No propongas cambios cosméticos como P1.
