# Prompt para Gemini (Antigravity) — Rediseño y cierre visual de la app móvil

Pega el bloque siguiente en Antigravity (`agy`) con el repo `superRestaurant` abierto en la raíz.

---

```
Trabajas en C:\Users\Emmanuel G\Documents\ChatGPT\superRestaurant (monorepo superRestaurant, POS para restaurantes). Eres Gemini vía Antigravity. Emmanuel te encargó la interfaz de la app móvil: la UI actual es funcional pero visualmente pobre y necesita un rediseño profesional y el cierre de sus pantallas.

LEE PRIMERO (en este orden):
1. docs/plans/plan-mobile-ui-antigravity.md  ← el plan que debes ejecutar
2. AGENTS.md (reglas del repo; la UI móvil es nivel C: sin alert/confirm/prompt, targets ≥44 px, estados explícitos, accesibilidad)
3. apps/mobile/src/ui/theme.ts y components.tsx
4. apps/mobile/src/ui/app.tsx, order-draft-screen.tsx, sync-banner.tsx, pending-sync-screen.tsx, tables-screen.tsx, menu-screen.tsx, branch-screen.tsx, shift-screen.tsx, sign-in-screen.tsx, active-orders-panel.tsx
5. HANDOFF.md (últimas entradas sobre M-41/M-42 y el teléfono)

CONTEXTO TÉCNICO
- App: Expo SDK 57, React Native 0.86, TypeScript estricto, Hermes. Sin librería de UI instalada; usa primitivas de React Native y extiende los tokens existentes en theme.ts.
- Offline: SQLCipher + sobre AES-GCM en JS (Hermes no tiene crypto.subtle). NO toques apps/mobile/src/offline/**, auth, config ni la lógica de sync; la barra de sync debe conservar sus estados y textos (En línea / Sin conexión / sin almacenamiento local / pendientes / última sincronización).
- El teléfono físico y el túnel los coordina Emmanuel para la prueba final de M-42; tú trabaja con Expo web + Playwright para la verificación visual.

OBJETIVO
Rediseñar la interfaz de apps/mobile para que se vea como un producto POS profesional, cálido y legible, siguiendo el plan §2–§3:
- Sistema de tokens en theme.ts (paleta accesible AA, tipografía, espaciado, radios, elevación, estados).
- Sistema de componentes reutilizables en components.tsx (botones con variantes, campos, tarjetas, badges, banners, sheet/modal accesible, empty/loading, app bar, segmented control).
- Rediseño de TODAS las pantallas existentes: login, sucursal, turno, inicio/mesas, detalle de mesa/pedido, menú, ticket/pendientes de sync, cobro si existe, menú de sesión (cambiar turno/sucursal/salir).
- Mantener intacta la lógica y los flujos; solo presentación, jerarquía, estados y ergonomía táctil.
- Identidad: paleta cálida (terracota/tomate + azul profundo + neutros cálidos), superficies limpias, jerarquía fuerte, acciones primarias grandes, nada de estilos ad-hoc por pantalla.

REGLAS
- Trabaja en una rama nueva: git checkout -b feat/mobile-ui-redesign (desde main actualizado). Commits convencionales (feat(mobile): ...).
- PROHIBIDO: push directo a main, tocar dominio/API/SQL/migraciones, credenciales, apps/mobile/src/offline/**, auth, config, sync-banner-lifecycle.ts salvo props puramente visuales. Si encuentras un defecto funcional, documéntalo en el reporte y no lo mezcles.
- PROHIBIDO: alert/confirm/prompt, APIs de navegador que Hermes no tiene (crypto.subtle, TextEncoder nativo), dependencias pesadas sin justificar. Si añades una librería, que sea ligera, con licencia compatible y explicada en el PR.
- Accesibilidad: etiquetas y hints existentes, foco visible, targets ≥ 44 px (primarios 48), respeto a reduced motion, contraste AA.
- No rompas la suite actual de tests; añade pruebas unitarias de helpers puros nuevos.
- No cambies textos funcionales de estado de sync/offline.

VERIFICACIÓN OBLIGATORIA ANTES DE ENTREGAR
1. pnpm --filter @super-restaurant/mobile lint
2. pnpm --filter @super-restaurant/mobile typecheck
3. pnpm --filter @super-restaurant/mobile test
4. Export web: pnpm --filter @super-restaurant/mobile exec expo export --platform web (o expo start --web) y capturas con Playwright en 390×844 y 1024×768 de: login, sucursal, turno, mesas, pedido, menú, pendientes. Guarda las capturas en docs/agentic/visual-mobile-<fecha>/ y la evidencia en docs/agentic/ol-evidence/.
5. Consola sin errores, sin overflow horizontal, targets ≥44 px.
6. Si el repo está en Windows y `pnpm` se cuelga con algún shim, usa el binario directo (node node_modules/...); CI es la verdad final.

ENTREGA
- PR a main desde tu rama, con descripción de cambios, capturas antes/después y comandos corridos. CI del PR debe quedar verde (Verify, Playwright journeys desktop/mobile, pg-verify, smoke, compose).
- Actualiza HANDOFF.md con una entrada breve (qué hiciste, verificación, riesgos) y regenera el tablero si cambia algo del plan: node tools/agentic/build-mvp-progress.mjs.
- Al terminar responde en 12 líneas: pantallas rediseñadas, sistema de componentes, pruebas/capturas, PR, riesgos y qué queda pendiente para la prueba física con Emmanuel.
```

---

## Notas para Emmanuel

- Antes de lanzar a Gemini, fusiona el PR **#257** (o deja que CI lo haga): trae el fix del almacén offline y las rutas `/api/v1/sync/*`; la UI nueva debe partir de esa base.
- El APK con la UI nueva se construye con el workflow `ol-apk-spike.yml` apuntando al túnel del stack local (mismo procedimiento de M-41) para la prueba física de M-42.
- Si Gemini no puede levantar Expo web en esta máquina, que valide con `tsc`, tests y CI, y deje las capturas para la siguiente corrida; no debe bloquear el PR por eso.
