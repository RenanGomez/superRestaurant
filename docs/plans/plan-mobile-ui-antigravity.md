# Plan — Rediseño visual y cierre de la app móvil (Gemini / Antigravity)

- Fecha: 2026-12-15.
- Motor: **Gemini vía Antigravity (`agy`)**. Decisión de Emmanuel: la interfaz de la app móvil la termina y pule Antigravity; DeepSeek deja de tocar la UI. Excepción explícita a AGENTS §19.7, se registra en HANDOFF.
- Alcance: **solo `apps/mobile` (UI/UX)**. No tocar dominio, API, SQL, sync-engine, auth ni el almacén offline salvo que un defecto real impida usar la UI; en tal caso se documenta en el reporte, no se mezcla.
- Base: `main` con el PR #257 fusionado (cifrado Hermes, `PRAGMA key` en transacciones, rutas `/api/v1/sync/*`).

## 1. Punto de partida

- Expo SDK 57 / React Native 0.86 / TypeScript estricto. `apps/mobile/src/ui`:
  - `app.tsx` (1 315 líneas), `order-draft-screen.tsx` (46 KB), `sync-banner.tsx`, `tables-screen.tsx`, `menu-screen.tsx`, `branch-screen.tsx`, `shift-screen.tsx`, `sign-in-screen.tsx`, `pending-sync-screen.tsx`, `active-orders-panel.tsx`, `components.tsx`, `theme.ts`.
- Tokens actuales en `theme.ts`: colores con contraste AA, `spacing`, `radius`, `typography`, `touchTarget` (44 mínimo / 48 primario), `tabletBreakpoint = 768`.
- La UI actual es funcional pero plana: tarjetas blancas, tipografía uniforme, jerarquía débil, sin sistema de componentes pulido, sin identidad visual del producto.
- Comportamiento que **no se puede romper**:
  - Estados de conexión y sincronización (`sync-banner.tsx`, `pending-sync-screen.tsx`).
  - Almacén offline SQLCipher y sobre cifrado JS (Hermes).
  - Flujos de sesión, sucursal, turno, mesas, armado de pedido, envío a cocina, cobro/caja.
  - Etiquetas de accesibilidad, foco visible, targets ≥ 44 px, `useReducedMotion`, sin `alert/confirm/prompt`.

## 2. Objetivo

Una app móvil que se vea como un producto profesional de punto de venta para restaurante: rápida de leer, táctil, con jerarquía clara, estados visibles y una identidad coherente, sin tocar la lógica.

Principios visuales:

- **Operador bajo presión**: acciones primarias grandes, una por pantalla, texto legible a 40 cm, alto contraste.
- **Marca**: paleta cálida + azul de confianza (tomate/terracota + azul profundo + neutros cálidos), superficies limpias, elevación sutil, radios suaves.
- **Consistencia**: un solo sistema de tokens y componentes; nada de estilos ad-hoc por pantalla.
- **Estados explícitos**: carga, vacío, error, offline, reintento, éxito.

## 3. Fases

### P0 — Auditoría y tokens (sin cambio de comportamiento)

- Inventario de pantallas y estados con capturas del estado actual (Expo web).
- Extender `theme.ts`: escala de espaciado, tipografía (display/title/body/label/caption), elevación, estados (hover/pressed/disabled/focus), superficies y bordes, paleta accesible (contraste AA/AAA verificado).
- Definir iconografía (emojis no; usar vector simple o glifos con etiqueta accesible si se añade dependencia ligera y con licencia compatible; si no, iniciales/etiquetas).

### P1 — Sistema de componentes (`components.tsx`)

- `Button` con variantes (primary, secondary, ghost, danger), tamaños y estado busy/disabled; `IconButton`; `Field` con label/ayuda/error; `Card`; `Badge/Chip`; `Banner` (info/success/warning/error); `Sheet/Modal` accesible (foco atrapado, Escape); `EmptyState`; `LoadingBlock`/skeleton; `AppBar`; `SegmentedControl`.
- Pruebas unitarias de helpers puros que se extraigan.

### P2 — Pantallas (rediseño)

1. **Login** (`sign-in-screen.tsx`): marca, campos grandes, error claro, botón primario, ayuda.
2. **Sucursal** (`branch-screen.tsx`): tarjeta por sucursal/rol, acción clara.
3. **Turno** (`shift-screen.tsx`): estado vacío y turno abierto, hora legible.
4. **Inicio/Mesas** (`tables-screen.tsx` + partes de `app.tsx`): cabecera compacta (sucursal, turno, usuario), barra de sync rediseñada, plano/tarjetas de mesa, salón y ocupación.
5. **Pedido** (`order-draft-screen.tsx` + `active-orders-panel.tsx`): líneas editables, cantidades +/−, notas, total, acción primaria «Enviar a cocina», panel de pendientes.
6. **Menú** (`menu-screen.tsx`): categorías, búsqueda, tarjetas legibles.
7. **Pendientes/sync** (`pending-sync-screen.tsx`): cola, reintentos, última sincronización, estados.
8. **Cobro/cierre** (si existe en móvil): jerarquía de total, efectivo/tarjeta/transferencia.
9. **Sesión**: cambiar turno/sucursal/salir en un menú secundario ordenado.

### P3 — Verificación

- `pnpm --filter @super-restaurant/mobile lint`, `typecheck`, `test` (suite actual debe seguir verde; añadir pruebas de helpers nuevos).
- `pnpm --filter @super-restaurant/mobile exec expo export --platform web` (o `expo start --web`) y capturas con Playwright en **390×844** y **1024×768** (y 1366×800 si aplica): login, sucursal, turno, mesas, pedido, menú, pendientes.
- Consola limpia, sin overflow horizontal, targets ≥ 44 px.
- Guardar capturas en `docs/agentic/visual-mobile-<fecha>/` y evidencia en `docs/agentic/ol-evidence/`.
- CI del PR en verde (Verify, journeys desktop/mobile, pg-verify, smoke, compose).
- Verificación física de M-42 (modo avión, 3 operaciones, reconexión) se coordina con Emmanuel cuando el APK salga con la UI nueva.

### P4 — Entrega

- Rama `feat/mobile-ui-redesign` (o similar), commits `feat(mobile): ...`, PR a `main`.
- Actualizar `HANDOFF.md` y, si cambia el estado de M-42, `docs/agentic/mvp-progress.json` + `node tools/agentic/build-mvp-progress.mjs`.
- Prohibido push directo a `main`, migraciones remotas, credenciales, cambios de dominio/API/SQL.

## 4. Criterios de aceptación

- Ninguna pantalla usa estilos ad-hoc fuera de tokens/componentes.
- Todas las pantallas existentes se ven coherentes en teléfono y tablet; sin regresiones de accesibilidad.
- Suite mobile, typecheck, lint y build verdes; CI del PR verde.
- Capturas antes/después en la evidencia.
- La lógica de offline/sync no cambia de gasto: sin cambios en `offline/`, `auth`, `config`, `sync-banner-lifecycle` (salvo renombrar props visuales).

## 5. Riesgos

- **Pérdida de estados**: al rediseñar `sync-banner` o `pending-sync`, conservar literalmente los textos de estado y `storageAvailable`.
- **Hermes**: no introducir APIs de navegador (`crypto.subtle`, `TextEncoder` nativo, etc.).
- **Dependencias**: preferir primitivas de React Native; si se añade una librería, debe ser ligera, con licencia compatible y justificada en el PR.
- **Alcance**: no aprovechar para reescribir lógica; si se detecta un defecto funcional, documentarlo y abrir tarea aparte.
