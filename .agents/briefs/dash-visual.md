# dash-visual — pase visual de las pantallas nuevas
Agente: gemini · Nivel: C · Tiempo estimado: 45 min · El orquestador deja el stack levantado (API :3000, web :8082)

## Objetivo
Verificar en navegador real `/app`, `/app/reports/dashboard` y `/app/customers` en 1366×800 y 390×844, dejar
capturas y regenerar el smoke. No toques código de producto: solo specs de Playwright y documentos.

## Archivos (solo estos)
- Nuevo: `apps/web/e2e/visual/dashboard.spec.ts` (`/app` y `/app/reports/dashboard`)
- Nuevo: `apps/web/e2e/visual/customers-segments.spec.ts` (`/app/customers`, sección de segmentos)
- Nuevo: `docs/agentic/visual-2026-12-01/` (capturas que generan las specs)
- Nuevo: `docs/smoke/smoke-2026-12-01.data.json` y `docs/smoke/smoke-2026-12-01.html`

Prohibido: `apps/web/src/**`, `apps/api/**`, `packages/**`, `package.json`, matar o levantar servidores.

## Contexto exacto
- Patrón: `apps/web/e2e/visual/reports-day.spec.ts` (skip sin `E2E_VISUAL`, viewports 1366×800 y 390×844 con
  `page.setViewportSize`, `assertVisualUi`/`trackVisualUi`, `expectAuthenticated`/`expectFinalRoute`/
  `assertBranchState` de `../helpers.ts`, capturas con `caret: "initial"`).
- UI a verificar (ya implementada):
  - `/app`: `h1` «restaurante · sucursal», `region` «Métricas de hoy» (Ventas, Tickets, Ticket promedio,
    Propinas, Cancelaciones, Caja esperada), `region` «Órdenes abiertas» (Borrador/Abierta/Parcialmente pagada),
    `region` «Alertas de stock» (si existe), `region` «Tiempos de cocina», `section` «Salud de sincronización»
    y enlace «Ver tablero».
  - `/app/reports/dashboard`: `h1` «Tablero · sucursal», `region` «Comparativa semanal», `h2` «Semana en curso»
    y «Semana anterior», métricas Ventas/Órdenes pagadas/Ticket promedio/Propinas, enlaces «Ver resumen del día».
  - `/app/customers`: `h2` «Segmentos de clientes», `group` «Filtrar por segmento» (Todos, Nuevos, Recurrentes,
    Inactivos), tabla Cliente/Segmento/Pedidos/Gasto/Última compra/Canal y «Cargar más» si hay cursor.
- El usuario guardado debe tener rol con importes (owner/admin/manager/supervisor). Si la sesión entra como
  viewer/auditor, NO falles: captura el aviso de importes restringidos y anótalo en el smoke como limitación.
- Smoke: copia la estructura de `docs/smoke/smoke-2026-11-30.data.json` (`sub`, `sections` con `t`/`items`
  `id`/`h`/`s`/`e`/`checked`, `changes`, `decisions`). Regenera con
  `node tools/agentic/build-smoke-html.mjs 2026-12-01` desde la raíz.

## Qué ejecutar y comprobar
1. `$env:E2E_VISUAL='1'; pnpm --filter @super-restaurant/web exec playwright test e2e/visual/dashboard.spec.ts e2e/visual/customers-segments.spec.ts --project desktop --project mobile`
   (el stack ya está arriba; si `/login` no redirige, para y reporta, no relances el stack).
2. En cada ruta: consola y red limpias (sin 4xx/5xx), sin desbordamiento horizontal, targets ≥44 px y foco
   visible (lo comprueba `assertVisualUi`), `min-h-11` en enlaces/botones, textos en español.
3. Estado de error del bloque «Hoy»: `page.route("**/api/v1/reports/branches/*/dashboard*", r => r.abort())`,
   recarga, comprueba `role="alert"` con «Reintentar» y que NO aparecen ceros; captura y desactiva la ruta.
4. Estado vacío: solo si la sucursal no tiene ventas hoy se comprueba de verdad («Aún no hay ventas hoy»). Si hay
   ventas, no inventes datos: déjalo como pendiente escrito en el smoke.
5. Segmentos: pulsa «Nuevos» (filtro en servidor), comprueba que responde sin errores y, si hay cursor,
   «Cargar más» sin filas duplicadas.
6. Capturas en `docs/agentic/visual-2026-12-01/` con nombres `<pantalla>-<desktop|mobile>.png`.

## Hecho cuando (evidencia real en el informe)
```powershell
. .\tools\agentic\use-node24.ps1
pnpm --filter @super-restaurant/web exec playwright test e2e/visual/dashboard.spec.ts e2e/visual/customers-segments.spec.ts --project desktop --project mobile
node tools/agentic/build-smoke-html.mjs 2026-12-01
```
Pega el resumen real de Playwright (passed/failed) y la línea del HTML generado. Las capturas son la prueba.

## Corrección 2 (obligatoria, tras arreglar el API)
El 503 era un bug real de `main` (`branchTodaySql` leía `app.restaurants` sin permiso) y ya está corregido:
`app_private.read_branch_operational_context` + `today` en SQL. El API se recompiló y reinició; **no lo reinicies tú**.
1. Elimina de `dashboard.spec.ts` la rama condicional de error (líneas del `role="alert"`): `/app` ahora debe
   mostrar `region` «Métricas de hoy» siempre. Las capturas `dashboard-today-error-*` del 503 real se conservan
   como evidencia histórica y se citan en el smoke, pero el test ya no depende de ellas.
2. Vuelve a correr las **dos** specs en `desktop` y `mobile`; deben pasar 6/6. Anota si la sucursal no tiene
   ventas hoy (aviso «Aún no hay ventas hoy») o si el usuario guardado no tiene importes.
3. Actualiza `smoke-2026-12-01.data.json`: el bloque «Hoy» ya no está bloqueado; describe el 503 corregido en
   `changes` y deja como pendiente solo lo que siga sin probar (p. ej. tabla/Cargar más con datos reales).
   Regenera el HTML con el mismo comando.

## Reglas
- Aplica Ponytail: specs mínimas y legibles, reutiliza helpers.
- No declares «verificado» lo que no corriste; el smoke lo refleja con honestidad.
- No commitees ni hagas push. Informe: `.agents/reports/dash-visual.md`, máximo 15 líneas.
