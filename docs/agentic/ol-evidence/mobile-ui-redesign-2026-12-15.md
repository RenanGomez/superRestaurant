# Evidencia — Rediseño visual y cierre de UI móvil (`apps/mobile`)

- **Fecha:** 2026-12-15
- **Motor:** Gemini vía Antigravity (`agy`), según excepción aprobada en `docs/plans/plan-mobile-ui-antigravity.md`.
- **Rama:** `feat/mobile-ui-redesign` (creada desde `origin/main` @ `4cab95f9`, con PR #257 fusionado).
- **Nivel:** C · Producto (solo `apps/mobile/src/ui/**`, pruebas unitarias de helpers de UI y ajuste mínimo de `apps/mobile/metro.config.js` para exportación web/Android).
- **Sin cambios en:** `apps/mobile/src/offline/**`, `auth`, `config`, `sync-engine`, `packages/domain`, `apps/api`, SQL/migraciones ni credenciales.

## 1. Sistema visual y componentes

- **Tokens (`apps/mobile/src/ui/theme.ts`):** paleta cálida de operación POS — terracota/tomate (`#B83B24`) para CTA primario, azul profundo (`#163A6B` / `#132B4C`) para AppBar y navegación, neutros cálidos (`#F7F4F0` canvas, `#FFFFFF` tarjetas, `#EFE9E1` tintes), escala tipográfica (`display`, `heading`, `title`, `subheading`, `body`, `label`, `caption`, `overline`, `price`), elevación multiplataforma (`none`/`sm`/`md`/`lg`), radios (`sm`/`control`/`card`/`sheet`/`pill`) y estados (`disabledOpacity`, `focusBorderWidth`, `pressedOpacity`).
- **Verificación automática WCAG AA (`apps/mobile/src/ui/ui-helpers.test.ts`):** 21 pares texto/fondo verificados ≥ 4.5:1 y bordes/foco ≥ 3.0:1; targets mínimos ≥ 44 px y primarios ≥ 48 px.
- **Componentes (`apps/mobile/src/ui/components.tsx`):** `Button` / `ActionButton` (variantes `primary`, `accent`, `secondary`, `ghost`, `danger`, `dangerOutline`, `onDark`; tamaños `sm`/`md`/`lg`; `busy`/`disabled`), `IconButton`, `Field` (foco visible, ayuda, error), `Card`, `Badge`, `Chip`, `Banner` (`info`/`success`/`warning`/`error`), `SheetModal` (hoja inferior en teléfono / diálogo centrado en tablet, cierre por backdrop/botón/Escape, `useReducedMotion`), `EmptyState` / `StateBlock`, `LoadingBlock` / `SkeletonBlock`, `AppBar`, `SegmentedControl`, `Stepper`, `BrandMark`, `Monogram`, `SectionHeader`, `Divider`.
- **Helpers puros (`apps/mobile/src/ui/ui-helpers.ts`):** `normalizeSearchText`, `filterMenuCatalog`, `summarizeTableOccupancy`, `formatRoleBadge`, `initialsForLabel`, `formatOperatorHandle`, `formatShiftOpenedAt`, `relativeLuminance`, `contrastRatio` (100% Hermes-safe, sin APIs exclusivas de navegador).

## 2. Pantallas rediseñadas

1. **Login (`sign-in-screen.tsx`)**: identidad `BrandMark`, tarjeta elevada centrada, campos con foco de alto contraste, CTA primario terracota `lg`, nota de sesión en memoria.
2. **Sucursal (`branch-screen.tsx`)**: `AppBar` oscuro compacto, tarjetas con monograma, badges de rol en español (`formatRoleBadge`), acción `Abrir ›`.
3. **Turno (`shift-screen.tsx`)**: `AppBar` con sucursal activa, tarjetas con acento verde, badge `Abierto` y hora legible (`formatShiftOpenedAt`).
4. **Inicio / Mesas (`app.tsx`, `tables-screen.tsx`, `sync-banner.tsx`)**: `AppBar` compacto (recupera ~280 px verticales en 390×844), barra de sincronización compacta preservando todos los textos de `describeSyncBanner`, `SegmentedControl` para `Mesas` / `Menú`, cuadrícula táctil de mesas (2 columnas en teléfono, 3 en tablet ≥ 1024 px) con indicadores de ocupación del servidor.
5. **Sesión (`app.tsx`)**: menú secundario en `SheetModal` accesible con perfil del operador, `Cambiar turno`, `Cambiar sucursal` y `Salir`.
6. **Pedido, configurador y cobro (`order-draft-screen.tsx`, `active-orders-panel.tsx`)**: cabecera compacta de mesa, tarjetas de órdenes activas con pills de cantidad y estado por ítem, configurador con etiqueta visible `Cantidad`, badges obligatorio/opcional por grupo de modificadores, tarjeta de cobro con resumen de saldo del servidor + `SegmentedControl` de método de pago (`Efectivo` / `Tarjeta manual` / `Transferencia`), corrección de mojibake (`lA-neas` → `líneas`, `EnvA-a` → `Envía`).
7. **Menú (`menu-screen.tsx`)**: búsqueda insensible a acentos/mayúsculas (`filterMenuCatalog`), chips de categoría con conteos, tarjetas con precio destacado y modificadores agrupados, estado vacío de búsqueda con «Limpiar filtros».
8. **Pendientes / Sync (`pending-sync-screen.tsx`)**: cabecera con badge de conectividad, tarjetas resumen (pendientes y última sincronización), banners de almacenamiento local/revisión y cola con acentos por estado y badge `Dinero`.
9. **Soporte (`root.tsx`, `native-secure-store-diagnostics.tsx`)**: alineadas a tokens y componentes compartidos (cero colores ad-hoc).

## 3. Verificación ejecutada

| Comando | Resultado |
|---|---|
| `pnpm --filter @super-restaurant/mobile lint` | ✅ 0 errores, 0 warnings (`eslint --max-warnings=0`) |
| `pnpm --filter @super-restaurant/mobile typecheck` | ✅ 0 errores (`tsc --noEmit`) |
| `pnpm --filter @super-restaurant/mobile test` | ✅ 100% verde (incluye `ui-helpers.test.js` 6/6 con WCAG AA) |
| `pnpm --filter @super-restaurant/mobile build` | ✅ Export Android sin errores (`tsc --noEmit && expo export --platform android`) |
| `MOBILE_VISUAL_HARNESS=1 expo export --platform web` + Playwright (390×844 y 1024×768) | ✅ 20 capturas `after/` + 18 `before/` en `docs/agentic/visual-mobile-2026-12-15/` |

### Auditoría Playwright (`docs/agentic/visual-mobile-2026-12-15/after/report.json`)

- **Overflow horizontal:** `false` en 20/20 capturas (390×844 y 1024×768: login, sucursal, turno, mesas, sesión, menú, pendientes, pedido, configurador y pedido con línea).
- **Targets < 44 px:** `0` en 20/20 capturas.
- **Errores de página (`pageErrors`):** `0`.
- **Consola:** 0 errores de UI/React. Solo 3 avisos esperados del arnés web sintético sin SQLCipher nativo ni servidor WS (`MOBILE_DEVICE_IDENTITY_UNAVAILABLE` y `ws://127.0.0.1:4312` `ERR_CONNECTION_REFUSED`, idénticos a la línea base `before/report.json`).

## 4. Hallazgos técnicos y notas para prueba física

- **Exportación web de Metro (`apps/mobile/metro.config.js`):** en `main`, `expo export --platform web` fallaba por `expo-sqlite/web/worker.ts` al no incluir `"wasm"` en `resolver.assetExts`, y `watchFolders = [workspaceRoot]` rastreaba `.pnpm-store` y `data/` en Windows. Se agregó `"wasm"` a `assetExts` y se acotó `watchFolders` a `packages/` y `node_modules/`; se validó con export web y build Android (`bundle-isolation.test.ts` en verde).
- **Sin conflictos con PR #257:** `useMobileSyncBridge` y `src/offline/**` no se modificaron; cuando PR #257 se fusione con `main`, ambas ramas integran limpiamente.
- **Pendiente de prueba física (Emmanuel / M-42):** compilar APK con esta rama + PR #257 (cifrado Hermes + rutas `/api/v1/sync/*`), instalar en Huawei JNY-LX2 y ejecutar modo avión + 3 operaciones + reconexión + validación visual táctil en dispositivo real.
