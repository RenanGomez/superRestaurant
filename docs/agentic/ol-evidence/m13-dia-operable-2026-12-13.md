# Evidencia — M-13, auditoría de cobertura «Día operable» (2026-12-13)

- Unidad: **M-13 — Cierre «Día operable» D1–D7/T1–T4** (`PLAN_CIERRE_MVP_1.0.md`, W1, nivel D).
- Orquestador: DeepSeek V4.1 Flash (motor único, AGENTS §19.7).
- Corrida citada: [run 49094929767](https://github.com/RenanGomez/superRestaurant/actions/runs/49094929767) (PR #242).
- Resultado de la corrida (verificado con `gh run view 49094929767 --json jobs`): **6/6 jobs `success`** — Verify, PostgreSQL verification, Playwright journeys (desktop), Playwright journeys (mobile), Playwright smoke y Compose smoke.
  - `Playwright journeys (desktop)` job `151019640602`: **11 passed (57.0 s)**.
  - `Playwright journeys (mobile)` job `151019640632`: **11 passed (5.6 m)** a 390×844.
  - `PostgreSQL verification` job `151019640643`: migraciones desde cero, todos los `supabase/tests/*.sql` y `test:http:local` (caja, entrega, mitades, tarjeta+transferencia, cancelación, resumen del día, inventario).
  - `Verify` job `151019640612`: lint, typecheck, tests y build de los 11 paquetes (incluye `apps/kds`).
- Método: lectura de las 11 specs ejecutadas (`apps/web/e2e/journeys/journey-1..12`), de los flujos HTTP (`apps/api/src/http-flow.local.test.ts` y `operations/http-flow-*`), del job `pg-verify` (`.github/workflows/ci.yml`) y de la lista real de jobs del run. **No se ejecutó una corrida local nueva**: B-3 mantiene inestable el PostgreSQL desechable en esta máquina y el plan autoriza usar CI.

## 1. Veredicto por fila

Regla aplicada: una fila pasa a **DONE** sólo si **todas** sus sub-capacidades quedan ejercitadas por una prueba automatizada de la corrida citada (UI con journeys; API/SQL con el job PostgreSQL; lógica de paquete con `pnpm test`/build). Si falta la ruta de UI que la fila describe, la fila queda **REVIEW** con el hueco exacto y su próxima spec; no se declara verde.

| Fila | Capacidad | Evidencia real en el run 49094929767 | Veredicto | Hueco |
|---|---|---|---|---|
| D1 | Pedido telefónico completo (cliente, menú con fotos, entrega, cobro, confirmar) | J2 (crear/recuperar captura teléfono→domicilio), J3 (cliente/teléfono/dirección/cobertura), J4 (producto, tamaño, mitades, nota), J5 (espera/retomar), HTTP `http-flow-delivery` (confirmación de captura con cargo). **Fotos**: el seed publica `imagePath: null`, ningún journey verifica imágenes. | REVIEW | Confirmación desde la UI de captura y render de fotos no están en ningún journey. |
| D2 | Pedido de mesa (plano, abrir cuenta, agregar líneas, mesero) | Server: `dining-tables.test.ts` (Verify), `table_board_invariants.sql` y `dining_table_details_invariants.sql` (pg-verify). Lógica web: `tables-board.test.ts`, `dining-editor.test.ts`, `floor-plan.test.ts`. | REVIEW | **Ninguna spec** de `/app/tables`: plano, abrir cuenta, agregar línea y mesero no se ejercitan en UI. |
| D3 | Enviar a cocina y seguir la orden (enviar, lista, entregada, cancelar línea, KDS) | J6 (enviar a cocina), J7 (en preparación y lista), HTTP `cancellationFlow`/`inventoryFlow` (cancelación de línea) y SQL `order_item_cancellations_catalog`/`inventory_line_cancel`. | REVIEW | «Marcar entregada», «Cancelar línea» y la pantalla KDS no se ejercitan en UI. |
| D4 | Cobrar con cambio (efectivo, tarjeta externa, transferencia) y ver saldo | J6 y J12 (efectivo exacto + «Cambio después de propina»), J9 (tarjeta externa + efectivo, saldo restante y sin duplicados), HTTP `cardTransferFlow` (tarjeta+transferencia). | REVIEW | El método **transferencia** no se elige desde la UI de caja en ningún journey. |
| D5 | Cerrar caja con corte legible (esperado, contado, diferencia, movimientos) | J1 (Corte X, efectivo esperado, fondo), J11 (Corte X, ventas en efectivo, cobros, conteo, cierre, Corte Z, diferencia 0) y conciliación por API (`expectedCashBalanceMinor`, `cashTipsMinor`). | **DONE** | Deuda aparte: no existen entradas/salidas manuales de efectivo (ya registrada en TODO). |
| D6 | Despachar y liquidar entrega (repartidor, en ruta, entregado, efectivo contra entrega) | J7 (asignar y despachar → `en_route`), HTTP `deliveryFlow` (complete + settle efectivo con cambio, replay y corte X). | REVIEW | No hay spec de «Ver pedido» del repartidor ni de la liquidación completa desde `/app/deliveries`; el seed no crea repartidores. |
| D7 | Menú con fotos y variantes/mitades | J4 (tamaño, mitad y mitad, orilla, exclusión y nota), HTTP `halvesFlow`/`halvesProductLevelFlow`, SQL `catalog_variants`/`catalog_halves*` y unitarias de menú. | REVIEW | Editor de menú y fotos no se ejercitan en UI; el seed no publica imágenes. |
| T1 | Comanda y ticket imprimibles desde el navegador | J10: «Imprimir comanda» (Vista previa + «Comanda»), cobro exacto, «Imprimir ticket» (Ticket de cliente con el producto) e historial íntegro. | **DONE** | El diálogo nativo de impresión no es automatizable; el documento imprimible sí se verifica. |
| T2 | Cancelar orden completa con motivo y vista «Canceladas» | HTTP `cancellationFlow` (cancelación, obligación de devolución, guardas, bandeja `cancelled`), SQL `cancel_order_invariants`, unitaria web `order-cancellation.test.ts`. | REVIEW | El botón «Cancelar orden» con motivo y la pestaña «Canceladas» no se ejercitan en UI. |
| T3 | Resumen del día (ventas, propinas, entregas, cancelaciones, caja por turno) | HTTP `daySummaryFlow` (ventas = pagos capturados, gates por rol, día vacío), SQL `branch_day_summary*`, unitarias web `day-summary`/`range-summary`. | REVIEW | `/app/reports/day` no corre en CI: la spec visual existe pero depende de sesión/fixtures y el job de smoke sólo ejecuta `ci-smoke.spec.ts`. |
| T4 | KDS operable (tiempos, antigüedad, «listo» por lote) | `apps/kds` tests + build (Verify), J7 (transiciones cocina desde el detalle de orden), SQL `kds_ticket_catalog`. | REVIEW | La **pantalla KDS** (apps/kds) no se levanta en el job de journeys; no hay E2E de la UI de cocina. |

## 2. Resultado

- **2 filas a DONE con la corrida citada**: T1 y D5.
- **9 filas siguen REVIEW**, cada una con evidencia de la capa servidor o lógica y con el hueco de UI localizado. No se marcan verdes porque la corrida no las cubre.
- **M-13 no se cierra**: su gate («sin REVIEW en Día operable con evidencia enlazada») exige que todas las filas salgan de REVIEW, y eso requiere specs nuevas, no una cita.

## 3. Backlog mínimo para cerrar M-13 (siguiente unidad de código, nivel C/B)

1. `journey-14-tables.spec.ts` — crear mesa y mesero por API, abrir cuenta en `/app/tables`, agregar producto y cambiar mesero (D2).
2. Ampliar `journey-2`/nuevo `journey-15-confirm.spec.ts` — confirmar la captura desde la UI y verificar la orden creada; publicar una imagen en el seed para el menú con fotos (D1, D7).
3. Ampliar `journey-6`/`journey-7` — «Marcar entregada» y «Cancelar línea» (D3); «Ver pedido» del repartidor y liquidación completa (D6).
4. `journey-16-cancel-order.spec.ts` — «Cancelar orden» con motivo y pestaña «Canceladas» (T2).
5. `journey-17-day-summary.spec.ts` — `/app/reports/day` con ventas y cancelaciones del turno (T3).
6. Transferencia en caja desde la UI (D4) dentro de `journey-9`.
7. Job de CI para `apps/kds` con Playwright o, si no es viable, spec de la UI KDS servida por Vite y token de la sesión (T4).

Estas specs se añaden al job `e2e-journeys` existente (matriz desktop/mobile) y se cierran con el run resultante.

## 4. Límites declarados

- La corrida es headless (Chromium del runner) con emulación Pixel 7 a 390×844; no sustituye la prueba física del lote H.
- La base del job es desechable; sin migraciones remotas, sin credenciales reales y sin datos de producción.
- Las filas D1/D4/D6/D7 no fallan por el producto: su lógica y sus contratos están verdes; lo que falta es la automatización de la ruta de UI que el plan exige como sustituto de la prueba humana.
