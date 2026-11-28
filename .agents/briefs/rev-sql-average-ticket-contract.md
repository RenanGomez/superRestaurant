# Brief rev-sql-average-ticket-contract (revisión de par, solo lectura, escritor: codex)

**No edites archivos. No hagas commit ni push.**

## Qué revisas

El diff de dsh en la rama `harness/sql-average-ticket-contract`:

```
git diff main...harness/sql-average-ticket-contract
```

Contrato: `.agents/briefs/sql-average-ticket-contract.md` y `docs/plans/plan-2026-11-28-ola7-exportaciones.md` §3.

## Criterios

1. **P1 — compatibilidad de contrato**: ¿un resumen **sin** `averageMinor` sigue parseando y el objeto devuelto **no** tiene la clave (no `undefined` explícito)? ¿Un productor con `averageMinor: null` conserva `null`? ¿Se valida `Number.isSafeInteger` y `>= 0`? ¿Un `1.5`, `-1`, `"33334"` o `MAX_SAFE_INTEGER+2` invalidan el resumen?
2. **P1 — no romper la coherencia existente**: las validaciones de canales/métodos contra totales, `deliveryFees` y la identidad `ordersPaid.count > 0 && amountMinor < 1` siguen aplicándose igual que antes del cambio.
3. **P1 — dinero en el cliente**: ¿la tarjeta divide, redondea, usa `toFixed`/`toLocaleString` o inventa `0` cuando no hay dato? Debe mostrar el valor del servidor o un guion.
4. **P2**: ¿las pruebas podrían pasar con el parser invertido? ¿Cubren los tres estados (número, `null`, ausente) en contrato **y** en la vista?
5. **P3**: comentarios, nombres, duplicación.

## Salida (`.agents/reports/rev-sql-average-ticket-contract.md`, máximo 15 líneas)

```
VEREDICTO: APROBAR | RECHAZAR
P1 (<n>): <archivo:línea> — <qué> — <cómo corregirlo>
P2 (<n>): ...
P3 (<n>): ...
```
