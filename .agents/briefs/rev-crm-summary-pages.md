# Brief rev-crm-summary-pages (revisión de otra familia)

## Objetivo
Revisar el diff del commit `230112d0` (rama `harness/crm-summary-pages`, PR #195) en
`apps/web/src/lib/customer-segments.ts`, `apps/web/src/lib/customer-segments.test.ts` y
`apps/web/src/app/app/customers/customer-segment-summary.tsx`. Es nivel C: resumen del periodo de la ficha de
cliente. No escribas código: entrega veredicto.

Tiempo estimado: 12 min. No ejecutes `pnpm install`, builds ni tests (el worktree no tiene dependencias).

Diff: 230112d0^..230112d0

## Qué comprobar
1. **Corrección**: recorre `nextCursor` hasta encontrar al cliente o 5 páginas; «sin actividad» solo con
   `nextCursor === null`; «no se pudo determinar» al agotar el tope; error si una página falla o lanza.
   ¿Hay algún camino que deje la UI en «sin actividad» sin haber agotado el cursor? ¿Se pueden repetir llamadas
   innecesarias? ¿Un `nextCursor` repetido produciría un bucle? (el tope lo corta, pero dilo).
2. **Carreras**: `requestSequence`/`selectedCustomerId` siguen descartando respuestas de un cliente o rango
   anteriores.
3. **UI/accs**: el estado «undetermined» no se presenta como «sin actividad», tiene «Reintentar», y no hay
   `alert/confirm/prompt`. Textos exactos del brief.
4. **Pruebas**: cubren página 1, página 3, fin de cursor, tope agotado, error a mitad y excepción. ¿Falta algún
   caso relevante (p. ej. cliente en la última página permitida)?
5. **BOM**: el componente ya no lleva BOM.

## Formato del result
- `VEREDICTO: APROBAR | CORREGIR`
- Hallazgos `P1/P2/P3` con archivo:línea y una frase de qué falla.
- Si no hay hallazgos, dilo explícitamente.
