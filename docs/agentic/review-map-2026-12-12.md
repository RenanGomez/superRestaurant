# Mapa de tareas en REVIEW — cierre MVP 1.0

- Fecha: 2026-12-12. Autor: subagente de solo lectura (DeepSeek V4.1 Flash), para el orquestador del `PLAN_CIERRE_MVP_1.0.md`.
- Fuente de tareas: `TODO.md`, **61 líneas** que empiezan por `- [ ] **REVIEW`. Se cubren las 61, en el orden del archivo.
- No se ejecutaron builds ni tests en esta pasada (hay gates corriendo). Todo lo que dice «verde» viene citado de otro documento o de un commit, no de una corrida propia.
- Regla aplicada: **si no hay evidencia en el repo, se escribe `sin evidencia`** y el gate que haría falta. «Lista para DONE sin humano» significa *hoy*, con lo que ya está en el repositorio; no significa que sea imposible llegar a DONE.

## 1. Inventario de automatización disponible

| Instrumento | Qué cubre | Dónde |
|---|---|---|
| Journeys J1–J7, J9–J12 | Caja/turno, captura telefónica y recuperación, cliente+dirección+cobertura, configurador con mitades y nota, espera/cancelación, confirmar+cobrar+enviar, preparar/listo/asignar/despachar, pagos mixtos, impresión y cierre con historial, cierre de caja conciliado, continuidad de red | `apps/web/e2e/journeys/journey-1..12-*.spec.ts` |
| J8 | **Diferida**: la spec se salta siempre hasta que exista el comando `orders.discount.apply` | `journey-8-discount-courtesy.spec.ts` |
| J13 | Inventario: la venta descuenta, alerta de déficit y cancelación repone | `journey-13-inventario.spec.ts` (no figura en el README, que sigue diciendo 1–12) |
| Pases visuales | Dashboard (incluye viewer/auditor), segmentos de clientes (incluye solo lectura), reportes por día/rango con descargas, inventario, KDS offline | `apps/web/e2e/visual/*.spec.ts` |
| HTTP real | `test:http:local` 9/9 (catálogo→turno→caja→orden→cocina→cobro→corte, entregas, mitades, tarjeta/transferencia) | `docs/agentic/status.md` |
| SQL | `pg-verify`, verificadores rollback-only por feature | `apps/api/src/operations`, `supabase/tests` |
| Navegador real | sesiones guardadas (`e2e:auth`, `playwright/.auth/readonly.json`) y stack local con siembra de 1 006 clientes | `tools/agentic/local-stack`, `docs/agentic/debt.md` |

**Hueco grande:** no existe ninguna spec de menú/editor, de mesas (arrastre, pestañas por cuenta, cuentas), de `/app/orders`, de `/app/deliveries` (más allá del tablero del journey 7) ni del detalle del repartidor. Todo lo de esas pantallas depende hoy del pase visual manual que el plan sustituye.

## 2. Tabla de las 61 tareas

| Tarea | Nivel | ¿Automatizable? | Evidencia existente o gate propuesto | ¿Lista para DONE sin humano? |
|---|---|---|---|---|
| `fase3-offline-m2-20261123` | A/B/C | parcial | `docs/agentic/m2-offline-signoff.md` (cierre técnico), `e2e/offline.spec.ts`, `visual/offline-kds.spec.ts`, `journey-12`; migraciones ya aplicadas (`dev-migrations-2026-11-25.md`) | **no**: falta visual real de KDS/IndexedDB y prueba con dos dispositivos (lote H) |
| `m1-k0b2-customer-open-captures` | A | sí | merge #26 `bfcbcbec`; la fila ya cita puertas globales + PG17 desde cero + `supabase/tests` | **sí**: ya está en `main`; sólo falta registrar el cierre |
| `m1-pg-verify-clean` | A | sí | merge #19 `8e6b04c0`; CI `pg-verify` | **sí** |
| `capture-halves-ids-projection` | B/C | sí | deuda cerrada `e0760d8` (así lo dice la propia fila) | **sí**: es un duplicado de `small-debts` U1 |
| `cash-transfer-receipt-reference` | B/C | parcial | commits `5e8677e`, `ec23ba7`; **contradicción**: `cash-transfer-method` anota que el recibo NO lleva referencia | **no**: hay que verificar qué implementación vive hoy antes de cerrar |
| `web-deliveries-load-more` | C | sí | `main` `5c70e9a`/`070e1b9`; **sin spec** | **no**: gate = spec de «Cargar más» en `/app/deliveries` (dos páginas, sin duplicados por `orderId`) |
| `tech-block-20261006` | A/B | sí | 6/6 flujos (`69c3ea3`), migraciones 0600/0700 aplicadas, `test:http:local` 9/9 | **sí** |
| `web-capture-confirm-send-kitchen` | C | sí | `journey-6` (confirmar, cobrar y enviar a estación) | **sí** (si M-10 pasa) |
| `small-debts-20261006` | B | sí | `e0760d8` (U1) y `ec23ba7` (U2) | **sí**: obsoleta, ambas unidades cerradas |
| `delivery-quote-asap-expiry` | A | sí | check `asap_quote_confirms_without_schedule` (`d32a4ec`), 4/4 flujos | **no**: falta ratificar la política 15/30 min (decisión de producto) |
| `api-http-flow-iteration-2` | B | sí | `test:http:local` 9/9 y runbook `api-http-flow-local.md` | **sí** |
| `courier-order-detail` | A/C | parcial | `journey-7` cubre asignar/despachar; **no** abre «Ver pedido» del repartidor | **no**: gate = spec de repartidor (detalle propio, 403 ajeno, «Cobrar en efectivo» sólo con intención cash) |
| `api-http-postgres-tests` | B | sí | `test:http:local` 9/9 (incluye replay, 401/403, versiones) | **sí** |
| `delivery-zones-match` | B/C | parcial | `journey-3` verifica la respuesta de cobertura; no aserta zona/cargo/ventana antes de «Cotizar» | **no**: ampliar `journey-3` |
| `capture-line-price-quote` | B/C | parcial | `journey-4`/`journey-6` configuran y confirman, sin aserción de «Estimado del servidor» ni 409 de catálogo | **no**: ampliar `journey-4` |
| `cash-transfer-method` | A | parcial | `journey-9` cubre tarjeta+efectivo; **no** cubre `transfer` ni `transferCapturedMinor` en corte X | **no**: gate = pago por transferencia + corte X con la referencia |
| `deliveries-unassigned-tray` | A | sí | `journey-7` sobre el tablero de entregas; `5c70e9a` | **sí** (con M-10/M-11) |
| `web-order-actions` | A/B/C | sí | `journey-6` y `journey-10` (enviar a cocina, cobrar, historial íntegro) | **sí** |
| `web-active-orders` | A/C | parcial | página en `main` (`8b76688c`); **sin spec** de `/app/orders` | **no**: gate = spec de bandeja (filtros, «Cargar más», «Cobrar en caja») |
| `migration-preflight-scripts` | B | sí | scripts en `apps/api/src/operations`, ejecución read-only registrada en la fila | **sí**: cambio mecánico ya validado |
| `capture-payment-intent` | A | sí | `journey-6` (confirmar precio, cobrar, enviar) | **sí** |
| `order-item-note` | A | sí | `journey-4` (nota antes de agregar) | **sí** |
| `capture-no-sale` | A | parcial | `journey-5` cancela con motivo, pero «Sin venta» no está en ninguna spec | **no**: gate = spec de cierre sin venta con motivo y journal |
| `web-capture-polish` | C | parcial | `journey-2`/`journey-5` cubren copy y atajos parcialmente | **no**: ampliar specs (atajo `/`, «Dejar en espera», padding móvil) |
| `api-capture-lines` | A | sí | `journey-4` ejercita plan de selección y materialización | **sí** |
| `web-customers-fixes` | C | sí | `journey-3` + `visual/customers-segments.spec.ts` 6/6 | **sí** |
| `web-shell-nav-tables` | C | parcial | **sin spec** de mesas ni de arrastre | **no**: gate = spec de `/app` (ruta activa, arrastre con Pointer Events, flechas) |
| `web-capture-menu-tactil` | C | sí | `journey-4`; su bloqueo (migración `20260928000100`) está vencido | **sí** |
| `directorio-d3` | no declarado | sí | corrida autenticada `b3603e93…` con escritorio y 390×844, consola limpia | **sí**: ya estaba verificado; sólo faltaba la aprobación humana, que §19.6 eliminó |
| `pedido-d4` (instrucciones de entrega) | no declarado | sí | contratos V2 + UI implementados; el bloqueo era fixture remota, hoy el stack local siembra | **no**: gate = spec de instrucciones + sugerencia opt-in + confirmación Capture→Order |
| `pedido-d5` (recientes/repetir) | no declarado | sí | recorrido implementado y documentado en la fila; sin spec | **no**: gate = spec de historial, preview y warnings de catálogo |
| `admin-console-8082` | no declarado | no | sin evidencia vigente; la consola local de 8082 quedó sustituida por `tools/agentic/local-stack` y las sesiones E2E | **no**: obsoleta; se cierra reescribiéndola como M-03 |
| `capture-ux-r1` | C | parcial | `journey-2/5/6`; faltan atajos `Alt+letra` y botón de efectivo | **no**: ampliar spec |
| `menu-categories-r1` | C | parcial | verificado en Chrome por el implementador (nota), **sin spec** | **no**: gate = spec de editor de menú |
| `tables-orders-r1` | C | parcial | **sin spec** de mesas | **no** |
| `orders-tray-table-id` | B | parcial | `c0a0d69`; **sin spec** que lea «Mesa N» en tarjetas | **no** |
| `capture-customer-address-r1` | C | sí | `journey-3` (elegir cliente, ver/usar dirección, validar cobertura) | **sí** |
| `menu-products-ui-r1` | C | parcial | **sin spec** | **no** |
| `menu-category-appearance` | A | parcial | migración `20261101000100` aplicada; **sin pase visual** | **no**: gate = pase visual de menú (color/imagen por categoría) |
| `menu-shared-modifier-groups` | A | parcial | migración aplicada + revisión doble; suites de invariantes | **no**: falta pase visual/spec de grupos compartidos |
| `menu-photo-copy` | B | parcial | `84f55a0`; **sin spec** | **no** |
| `tables-accounts-r2` | B | parcial | **sin spec** de cuentas por mesa | **no** |
| `menu-polish-r2` | C | parcial | **sin spec** | **no** |
| `menu-locked-ingredients` | A | sí | migración `20261102000100` **aplicada el 2026-11-05** (HANDOFF l.731) + 4 suites de invariantes | **sí**, con un matiz: la fila pide «pendiente de autorización» y eso está vencido; conviene una spec de mitades con ingredientes bloqueados |
| `order-account-name` | B | sí | migración `20261102000200` **aplicada** (HANDOFF l.737) y Sonnet APROBAR | **sí**: el «(sin aplicar)» de la fila está vencido |
| `shell-sidebar-perf` | C | parcial | **sin medición**; `web-nav-perf-r1` (M-25) sigue pendiente | **no**: gate = medición de navegación antes/después |
| `tables-tabs-count` | C | parcial | **sin spec** de pestañas por cuenta | **no** |
| `caja-split-payments` | A | sí | `journey-9` (dividir cuenta, dos pagos que suman el total) + `b2f360f` | **sí** |
| `ola1-carril-a` (C1–C3) | C | parcial | `journey-2/5` cubren borradores y búsqueda; atajos sólo parcialmente | **no** |
| `ola1-carril-b` (C4–C6, R1) | C | parcial | `journey-3` cubre dirección; hints, imágenes de categoría y nav móvil sin spec | **no** |
| `diagnostico-d1-d2` | no declarado | parcial | D1 resuelto (`customer-search-stale-results`); D2 = `app.delivery_zones` vacía en remoto (consulta read-only 2026-11-19) | **no**: requiere el dato real (zona CP 85860) o sembrarlo en local y decidir el alcance |
| `ola1-menu-editor` (M0–M4) | C | parcial | **sin spec** de menú | **no** |
| `fase3-pizza-v2` (P3-1…P3-5) | A | sí | gates 40/40 citados; **SQL nunca ejecutado**; P3-4/P3-5 sin revisión de código | **no**: gate = verificador rollback-only + paridad + revisión independiente de P3-4/P3-5 + pase de navegador |
| `fase4-captura-r2` | C | sí | lint/type/test web verdes; **no verificado en navegador** | **no**: gate = Playwright 1366×800 y 390×844 con consola limpia |
| `harness-l0-l3` | no declarado | no | obsoleta: AGENTS §19.7 y `PLAN_CIERRE_MVP_1.0.md` fijan motor único; el reparto multi-motor vive en `.harness/ORCHESTRATOR.md` | **no**: cerrar como obsoleta, no como DONE |
| `rebaseline-pos` | no declarado | no | duplicada: la línea 135 de `TODO.md` ya marca DONE el rebaseline funcional y `PLAN_MODERNIZACION` v3.0 lo recoge | **no**: cerrar como duplicada |
| `directorio-operativo-clientes` | no declarado | parcial | Ola 10 DONE (`#183`, `#184`, `#192`), `visual/customers-segments.spec.ts` 6/6, `journey-3` | **no**: queda el historial/repetir pedido (= `pedido-d5`) |
| `bandeja-captura-multicanal` | no declarado | sí | S3 DONE (línea 113), corrida `34b8b1a4…` con 103 checks, `journey-2`/`journey-5` | **sí** |
| `notificaciones-platillo-listo` | no declarado | parcial | implementada en #16 (`3cfe0238`, `m1-kitchen-ready-notify`); **sin spec de realtime** | **sí** como cierre (la fila está vacía de detalle); si se quiere evidencia, spec de canal autorizado |
| `dashboard-gerencial` | P5 | sí | `visual/dashboard.spec.ts` 6/6 incluida la variante viewer/auditor; delta queda en deuda P3 | **sí** |
| `crm-clientes-extension` | P5 | parcial | `visual/customers-segments.spec.ts` 6/6 (tabla, «Cargar más», ficha, solo lectura) | **no**: el **corte 2** (`crm-consent*`, `crm-preferences` = M-23) sigue abierto |

## 3. Tareas que parecen OBSOLETAS o ya cerradas por trabajo posterior

| Tarea (línea de `TODO.md`) | Por qué | Evidencia |
|---|---|---|
| `m1-k0b2-customer-open-captures` (28) | Fusionada en `main` después de la nota | PR #26, commit `bfcbcbec` |
| `m1-pg-verify-clean` (30) | Fusionada en `main`; CI `pg-verify` ya corre | PR #19, commit `8e6b04c0` |
| `capture-halves-ids-projection` (55) | Misma deuda que `small-debts` U1, cerrada | `e0760d8` (la propia fila lo dice) |
| `small-debts-20261006` (67) | Ambas unidades cerradas | `e0760d8`, `ec23ba7` |
| `cash-transfer-receipt-reference` (57) | **Posible duplicado/regresión** de `cash-transfer-method`: dos filas describen el recibo de forma incompatible | `5e8677e` vs nota de deuda en la línea 81 |
| `notificaciones-platillo-listo` (284) | Implementada por el corte M1 de realtime | #16, `3cfe0238` (`m1-kitchen-ready-notify`) |
| `harness-l0-l3` (212) | Sustituida por el modo DeepSeek único y por `.harness/ORCHESTRATOR.md` | AGENTS §19.7, `PLAN_CIERRE_MVP_1.0.md` §3 |
| `rebaseline-pos` (275) | Duplicada del rebaseline ya DONE | `TODO.md` línea 135; `PLAN_MODERNIZACION_POS_RESTAURANTE.md` v3.0 |
| `admin-console-8082` (137) | La consola 8082 como requisito desapareció: hoy hay stack local + sesiones E2E | `tools/agentic/local-stack`, `PLAN_CIERRE_MVP_1.0.md` M-03 |
| `bandeja-captura-multicanal` (278) | Superada por S3 + journeys 2/5, con corrida de 103 checks | `TODO.md` línea 113; `journey-2`, `journey-5` |
| `directorio-operativo-clientes` (277) | Superada por la Ola 10 (segmentos, ficha, ficha con resumen) | #183, #184, #192; `visual/customers-segments.spec.ts` |

**Claims vencidos (la tarea sigue viva, pero la nota ya no es cierta):**

- `fase3-offline-m2` dice «migraciones `20261121000100` y `20261123000300..600` sin aplicar»: se aplicaron el 2026-11-25/26 (`docs/agentic/dev-migrations-2026-11-25.md`, `lastRemote` → `20261126001100`).
- `menu-locked-ingredients` dice «pendiente de autorización para aplicar»: `20261102000100` se aplicó el 2026-11-05 (`HANDOFF.md` l.731).
- `order-account-name` dice «migración `20261102000200` (sin aplicar)» y a la vez «aplicada»: está aplicada (`HANDOFF.md` l.737).
- `web-capture-menu-tactil` pide autorización para aplicar `20260928000100`: esa migración ya estaba aplicada desde 2026-09-27 (la propia fila lo registra en un párrafo anterior).
- `fase3-pizza-v2`: la migración pizza v2 (`20261120000100`/`000200`) ya está en dev; lo que falta es el verificador y la ejecución del bloque P3-2 local, no el remoto.

## 4. Tareas que requieren hardware o credenciales/datos reales

| Tarea | Qué la ata | Sustituto declarado |
|---|---|---|
| `fase3-offline-m2-20261123` | Dos dispositivos reales (iOS/Android), exclusión de backup iOS, `PRAGMA cipher_version`, impresora Bluetooth | Emulador + CI; lote H en `docs/agentic/m2-offline-signoff.md` §«Pendiente» |
| `diagnostico-d1-d2` | Zona real con CP 85860 en `app.delivery_zones` del Supabase de desarrollo (hoy vacía) | Sembrar la zona en el stack local; la decisión de publicarla en remoto es de producto |
| `fase3-pizza-v2` (aplicación remota) | Migración remota de pizza v2 sobre el entorno hospedado | Rollback-only + dry-run + postcheck (§19.6); hoy ya aplicada en dev |
| `menu-locked-ingredients` (dato) | El backfill etiqueta→ids y la regla «lista vacía legada ⇒ todo bloqueado» son datos, no código | Dry-run del mapeo y revisión del resultado antes de dar por bueno el editor |

No hay ninguna otra fila que dependa de hardware: pagos con tarjeta son `card_manual` (no hay terminal), la impresión de los journeys es del navegador y el túnel/APK pertenece a W4, que no está en REVIEW.

## 5. Gates que faltan para mover el bloque grande (propuesta, no ejecutada)

1. **M-10/M-11** (J1–J7, J9–J12 en escritorio y 390×844) con evidencia en `docs/agentic/ol-evidence/` — esa carpeta **no existe todavía**; hoy no hay corrida registrada de los journeys.
2. **Specs nuevas** de las pantallas sin cobertura: `/app/orders`, `/app/deliveries` (más allá del tablero), detalle del repartidor, mesas/cuentas/pestañas, editor de menú (categorías, productos, fotos, tamaños, ingredientes bloqueados), «Sin venta», transferencia en caja.
3. **`fase3-pizza-v2`**: verificador rollback-only del bloque P3-2 + paridad real + revisión independiente de P3-4/P3-5.
4. **`shell-sidebar-perf` / `web-nav-perf-r1`**: medición de navegación antes/después.
5. **Pase visual de menú** una sola vez que cubra `menu-categories-r1`, `menu-products-ui-r1`, `menu-polish-r2`, `menu-category-appearance`, `menu-shared-modifier-groups`, `menu-photo-copy` y `ola1-menu-editor`.
6. **M-23** (`crm-consent*`, `crm-preferences`) para poder cerrar `crm-clientes-extension`.

Con esos seis gates, ~35 de las 61 filas pasan a DONE sin intervención humana; las demás se cierran como obsoletas (§3) o quedan en lote H (§4).
