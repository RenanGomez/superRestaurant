# Brief rev-rep-range-summary (nivel A, revisor: codex, SOLO LECTURA)

No edites archivos de producto. No commit, no push, no PR, no Supabase, no migraciones.

Revisa el diff de la tarea **`rep-range-summary`** (rama `harness/rep-range-summary`), que escribió **gemini**: migración `20261129000100_branch_range_summary.sql`, contrato `BranchRangeSummaryV1`, invariantes, verificador y hook de CI.

Para leer el diff sin tocar el árbol de trabajo:

```powershell
git diff main...harness/rep-range-summary
git show harness/rep-range-summary:supabase/migrations/20261129000100_branch_range_summary.sql
```

**No hagas checkout de la rama en `main`.** Si necesitas ejecutar algo, hazlo en una copia temporal de los archivos bajo `.harness/state/tmp/` y bórrala al terminar, o pide que el orquestador corra las puertas.

## Contrato de referencia (no negociable)

`docs/plans/plan-2026-11-29-ola8-rango-y-formatos.md` §2.1: `days[]` viene de `app_private.read_branch_day_summary`; `totals` es la suma **exacta** de `days[]`; `totals.averageMinor` = división entera medio hacia arriba sobre `ordersPaidAmountMinor / ordersPaid.count` (**nunca** sobre `salesMinor`), `null` si `count = 0`; sin campo `truncated`; máximo 31 días inclusivos; el parser falla cerrado.

## Qué buscas

**P1 (bloquea):**
- el rango **recalcula** dinero en vez de llamar a la función del día, o inventa ceros cuando un día responde `denied`/`rejected`/`conflict`;
- `averageMinor` se calcula sobre `salesMinor`, o con redondeo distinto del día (el invariante del plan exige `33334` para `100001/3` y `53333` para el escenario de tres días);
- el parser acepta `totals` incoherentes, días con huecos, fechas no consecutivas, monedas o zonas distintas, o un `averageMinor` que no cuadra con la fórmula;
- 32 días inclusivos no se rechazan, o `from > to` no se rechaza;
- grants: la función queda ejecutable por `authenticated`, `anon`, `public` o `service_role`, o deja de estar `security definer` con `search_path = ''`;
- el verificador deja de probar la migración nueva, o su aserción de funciones nuevas quedó mal (con dos migraciones nuevas debe ser `baseline + 2`);
- el invariante es vacuo (no comprueba el `53333` frente al `60000` de `salesMinor`, o no cubre el día vacío en medio).

**P2/P3 (a deuda):** nombres, comentarios, oportunidades perdidas de reutilizar helpers, coste de las 31 llamadas (debe quedar documentado, no “arreglado”), `from`/`to` ecoados, etc.

## Verificación que sí puedes hacer sin ejecutar SQL

1. Lee el SQL completo y cuenta las llamadas a la función del día: debe haber **una** por día y ninguna otra fuente de importes.
2. Comprueba a mano la aritmética de los invariantes (día a día y totales) y que el número esperado del promedio coincide con la fórmula.
3. Comprueba que el hook de CI está **después** de la migración del ticket promedio y que el archivo de invariantes está registrado para no ejecutarse dos veces.
4. Comprueba que `parseBranchRangeSummaryV1` reutiliza `parseBranchDaySummaryV1` y no duplica sus reglas.

## Salida

Informe en `.agents/reports/rev-rep-range-summary.md`, **máximo 15 líneas**:

```
VEREDICTO: APROBAR | APROBAR CON CAMBIOS | RECHAZAR
P1: <lista o "ninguno">
P2/P3: <lista o "ninguno">
EVIDENCIA: <bloque ``` con los comandos y su salida real; si algo no se pudo verificar, NO VERIFICADO y por qué>
```
