# Brief spike-report-tax-sources (nivel B, escritor: gemini, solo lectura + un documento)

Trabajas en un worktree (rama `harness/spike-report-tax-sources`). **No hagas commit ni push.** No Supabase, ni migraciones, ni Playwright.

Aplica Ponytail (AGENTS.md de DietrichGebert/ponytail): el cambio más pequeño correcto, sin recortar validación/errores/seguridad/tests.

Tiempo objetivo: 45 minutos. No abras archivos enormes completos: usa `rg`/`rg -n` y lee rangos de líneas.

**Tu único archivo escribible es `docs/architecture/report-tax-sources.md` (nuevo).** No toques código, ni contratos, ni migraciones, ni el catálogo de métricas.

## Objetivo

Mapa verificado de **qué datos de descuentos, impuestos (incluidos/excluidos) y cortesías** guarda hoy el sistema, con `archivo:línea` y un payload real de ejemplo. Veredicto final: `hay datos` o `faltan datos` para un reporte de venta bruta/neta/impuestos (`rep-gross-net-tax`). **No inventes datos que no estén persistidos.**

## Puntos de partida (verifícalos, no los des por buenos)

- `packages/shared-types/src/orders.ts:388` (`taxMinor?` en los totales del pedido), `:685-700` (parser del snapshot de totales), y el snapshot de línea congelado (`OrderItem`/`aggregate`).
- `packages/shared-types/src/capture-line-quote.ts:45-49` (línea con impuesto **incluido**: `subtotalMinor + taxMinor = lineTotalMinor`).
- `packages/shared-types/src/sync.ts:68,80,140` (`OrderDiscount` es entidad financiera con operación `compensate`).
- `docs/architecture/metrics-catalog.md` filas «Venta bruta y venta neta», «Descuentos y cortesías», «Impuestos» (marcadas `parcial`/`no existe`).
- Busca en migraciones qué se persiste realmente: `rg -n "tax|discount|descuento|cortesia|aggregate" supabase/migrations | Select-Object -First 80` (descarta SQL de test).

## Qué debe responder el documento (media página, en español, sin relleno)

1. **Descuentos:** ¿dónde vive el descuento aplicado a una orden y a una línea? ¿Es un importe congelado o solo una referencia a catálogo? ¿`app.orders.aggregate` guarda el descuento aplicado y su motivo? Cita `archivo:línea`.
2. **Impuestos:** ¿el total del pedido guarda `taxMinor` siempre, o solo a veces? ¿Ese impuesto está **incluido** en `itemsTotalMinor`/`totalMinor` o se suma aparte? ¿Hay tasa o desglose por tasa, o solo un monto agregado? Cita `archivo:línea`.
3. **Cortesías:** ¿existe hoy un concepto persistido de cortesía/`comp`? Si no, dilo con la búsqueda que lo demuestra (comando y salida vacía), no como opinión.
4. **Payload real de ejemplo:** un JSON de `app.orders.aggregate` (o del snapshot de línea) **copiado de una migración, prueba SQL o fixture del repo** que muestre estos campos; indica de qué archivo:línea salió y si lleva impuestos y descuentos.
5. **Veredicto:** una línea `Veredicto: hay datos` o `Veredicto: faltan datos`, con la lista exacta de lo que falta (p. ej. «desglose por tasa» / «descuento a nivel de línea» / «marca de cortesía»).
6. **Si faltan datos:** una línea que diga que se abre `adr-015-fiscal-tax-report` y que `rep-gross-net-tax` **no** se implementa en esta etapa. No escribas la ADR.

## Reglas

- Solo evidencia del repositorio; nada de «debería». Si algo no se puede verificar, escríbelo como `NO VERIFICADO` con el comando que lo intentó.
- Prohibido afirmar que un importe es neto de impuestos sin una línea de código o SQL que lo demuestre.
- No ejecutes migraciones ni bases de datos. Solo lectura y greps.
- No commit, no push, no PR.
- Informe en `.agents/reports/spike-report-tax-sources.md`, **máximo 15 líneas**, con el bloque ``` de los comandos usados y su salida real (o `NO VERIFICADO` con motivo), y una línea con el veredicto.
