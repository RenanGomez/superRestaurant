# dash-review-fix — quitar la comparación de importe en «Hoy»
Agente: gemini · Nivel: C · Tiempo estimado: 10 min · Hallazgo P1 de la revisión cruzada (codex)

## Objetivo
`buildTodayView` compara `refundPendingMinor > 0` para elegir el texto de cancelaciones. La regla del proyecto
prohíbe comparar importes en el cliente: pinta siempre el valor del servidor y deja la comparación fuera.

## Archivos (solo estos)
- Editable: `apps/web/src/lib/dashboard-today.ts` (solo el bloque `cancellationsNote`, líneas ~105-109)
- Editable: `apps/web/src/lib/dashboard-today.test.ts` (añadir el caso `refundPendingMinor: 0`)

Prohibido: cualquier otro archivo. No refactorices.

## Cambio exacto
1. Si `refundPendingMinor === null` → «… · Devoluciones pendientes: —» (igual que ahora).
2. En cualquier otro caso → «… · Devoluciones pendientes: ${money(refundPendingMinor)}», también cuando sea 0
   (`$0.00`). Ningún `>`, `<`, `>=` ni `=== 0` sobre importes.
3. Añade una prueba con `refundPendingMinor: 0` que espere «Devoluciones pendientes: $0.00» y que el texto no
   contenga `null`/`undefined`.

## Hecho cuando (evidencia real en el informe)
```powershell
. .\tools\agentic\use-node24.ps1
pnpm --filter @super-restaurant/web run test
pnpm --filter @super-restaurant/web run lint
pnpm --filter @super-restaurant/web run typecheck
```
Todo en 0; pega el resumen de `dashboard-today.test.js`.

## Corrección 2 (P1 de la revisión cruzada)
Con `cash: null` (rol sin importes) NO debe existir tarjeta de caja: el plan pide «tarjeta omitida, nunca cero».
Haz `cashMetric` anulable y exclúyelo del array de métricas cuando `cash === null`; conserva el resto igual
(ventas/ticket/propinas siguen mostrando `—` porque el contrato manda `null`). Actualiza la prueba de
`moneyVisible: false`: la clave `cash` no existe, y las demás siguen con `—` y «Importe oculto para tu rol».
Vuelve a correr test/lint/typecheck y reescribe el informe.

## Reglas
- Aplica Ponytail: cambio mínimo. No commitees ni hagas push.
- Informe: `.agents/reports/dash-review-fix.md`, máximo 10 líneas.
