# M-31 · OL-81 día completo sobre el paquete instalado

- Fecha: 2026-12-13 (iteración 29 del `PLAN_CIERRE_MVP_1.0.md`).
- Unidad: **M-31** (W3, nivel B) — «OL-81 día completo sobre el paquete». Era el `next` del loop.
- Motor: DeepSeek V4.1 Flash único (AGENTS §19.7). Sin subagentes.

## Qué faltaba

`apps/web/e2e/operable-local.spec.ts` no existía y el gate pedía una corrida real sobre la
instalación, no sobre el stack desechable. La instalación limpia (M-30) arranca con las seis
migraciones y GoTrue vacíos: no hay restaurante, sucursal, cuenta ni catálogo. Un spec de
navegador solo no podía ejecutar un día completo.

## Cambios

1. `apps/web/e2e/operable-local.spec.ts` — jornada completa contra la instalación real:
   login por el formulario, apertura de turno/caja, captura de mostrador/contacto con la pizza
   sembrada, conversión de la captura en orden desde la UI, «Enviar a cocina», cobro exacto en
   efectivo y cierre de caja conciliado (diferencia `0.00`) usando el esperado que muestra el
   corte X. Corre en `desktop` (1366×800) y `mobile` (390×844) y exige consola, red y 5xx limpios.
   Se salta salvo `E2E_OPERABLE_LOCAL=1` y un `E2E_OPERABLE_STATE` válido, así que no interfiere
   con los journeys del stack local.
2. `tools/release/seed-operable-local.mjs` — aprovisiona el paquete instalado por loopback:
   lee `data/config/install.json` y `secrets.dat` (DPAPI) del propio instalador, crea la cuenta
   manager por la admin API de GoTrue o, si el rol `service_role` no está habilitado, escribe la
   fila con `pgcrypto` (`crypt`/`gen_salt('bf')`), inserta restaurante/sucursal/membership/rol,
   inicia sesión real y siembra el catálogo de pizza (Orillas obligatoria + Ingredientes) con el
   token de esa sesión. No toca ningún servicio remoto.
3. `tools/release/first-boot-smoke.ps1` — `-KeepRunning` deja el producto vivo tras el gate para
   que el sembrador y Playwright lo usen; el workflow lo detiene al final.
4. `.github/workflows/release-windows.yml` — el job **Real bundle first boot** encadena:
   primer arranque con `-KeepRunning`, siembra, `playwright install chromium`, la spec en
   `desktop` y `mobile`, parada del producto y subida de evidencia (estado, logs, reporte HTML).

## Defecto real encontrado por la corrida (y corregido)

La primera corrida real (run 49186702416) pasó la instalación y el primer arranque
(`/estado` 6/6 en 10 380 ms) pero la siembra falló con
`OPERABLE_LOCAL_SEED_FAILED: catalog read failed: HTTP 404 {"message":"Cannot GET /v1/catalog/menu..."}`.

- **Causa:** el Caddyfile del paquete reescribía `/api/*` con `uri strip_prefix /api` hacia un
  Nest que sirve bajo `/api/v1`; toda llamada del producto a través del gateway (`/api/v1/...`)
  llegaba al API como `/v1/...` y respondía 404. No lo detectó M-30 porque solo midió `/estado`.
- **Corrección:** `infra/local/Caddyfile.tmpl` deja de quitar `/api` (y su snapshot
  `Caddyfile.expected`). Además, la web, la API y el KDS arrancaban sin confiar en la CA propia
  del gateway, así que cualquier fetch a `https://localhost:8444` fallaba por TLS; `index.ts`
  pasa `NODE_EXTRA_CA_CERTS` a los tres servicios.
- **Verificación local:** `node --test infra/local/caddy/render-caddyfile.test.mjs` **7/7**;
  `tsc` del proyecto local-host en 0; suite local-host **167/167** (54 de config/secrets/init/index
  y 113 de migrate/health/processes/backup/autostart/update/status-page).
- **Reintento del gate real:** run https://github.com/RenanGomez/superRestaurant/actions/runs/49188212467.

## Verificación local

- `node --check tools/release/seed-operable-local.mjs` → exit 0.
- `node node_modules/typescript/bin/tsc --noEmit --project apps/web/tsconfig.e2e.json` → exit 0
  (la spec y los helpers del e2e compilan con `strict`).
- `pnpm --filter @super-restaurant/web e2e:typecheck` no corre en esta máquina: pnpm intenta
  purgar `node_modules` sin TTY; el mismo `tsc` se ejecutó directo y quedó en 0.

## Gate real (CI)

- Workflow `Windows installer smoke` (workflow_dispatch sobre `feat/m31-operable-local-day`):
  run https://github.com/RenanGomez/superRestaurant/actions/runs/49186702416
  (pendiente de resultado al escribir esta nota; se actualiza con la conclusión).
- PR #250.

## Riesgos y deuda

- Si el instalador no concede el rol admin a GoTrue, el sembrador cae a `pgcrypto`; ambos caminos
  se ejercitan en CI y el fallo se reporta como `OPERABLE_LOCAL_SEED_FAILED` con HTTP/estado.
- La spec cierra la caja, así que una corrida deja la instalación de CI sin turno abierto; es
  intencional y no toca datos de producción.

## Corrida real 2 (2026-12-14, run 49203723527)

La jornada completa pas� en `desktop` y `mobile` sobre el paquete instalado: login, turno, captura
con pizza mitad y mitad, conversi�n a orden, env�o a cocina, cobro exacto y corte Z con diferencia
`0.00`. El job fall� s�lo en las aserciones suaves de consola: Chromium registra
`An SSL certificate error occurred when fetching the script.` porque el service worker (PWA) valida
el certificado aparte de `ignoreHTTPSErrors` y la CA propia del gateway no est� en su almac�n.

- Correcci�n: `playwright.config.ts` acepta `E2E_BLOCK_SERVICE_WORKERS=1` y pasa
  `serviceWorkers: "block"`; el job del paquete lo activa. La jornada OL-81 no prueba la PWA offline.
- Verificaci�n local: `tsc -p apps/web/tsconfig.e2e.json` en 0 y `git diff --check` limpio.
- Reintento del gate: workflow_dispatch sobre `feat/m31-operable-local-day` con el commit anterior.

## Corrida real 3 (2026-12-14, run 49206440588) — GATE VERDE

Workflow `Windows installer smoke` (workflow_dispatch sobre `feat/m31-operable-local-day`), job
**Real bundle first boot** (13 m 33 s), commit `27410c49`:

- Instalación limpia del bundle real y `Iniciar` → `/estado` con **6/6 servicios «En marcha» en
  16 680 ms** (< 90 s).
- `seed-operable-local.mjs` sembró restaurante, sucursal, manager y catálogo contra
  GoTrue/PostgreSQL/API del paquete; el login real de la spec funcionó.
- `e2e/operable-local.spec.ts` en verde en **desktop 1366×800 y mobile 390×844**: turno/caja,
  captura con pizza mitad y mitad, conversión a orden, «Enviar a cocina», cobro exacto y corte Z
  con diferencia `0.00`, sin errores de consola, de página, 5xx ni peticiones fallidas (el service
  worker queda bloqueado con `E2E_BLOCK_SERVICE_WORKERS=1`, así que la CA propia no genera ruido).
- Artefactos: `first-boot-evidence` (first-boot.json, installer-harness.json,
  operable-local-state.json, logs y reporte HTML).

## Gate de PR #250 y reparación del Compose smoke

La misma iteración encontró el Compose smoke rojo (deuda P2 ya anotada) y lo reparó:

- Causa real: `e2e/compose-smoke/run.mjs` decidía con un `isVisible()` de un solo intento si la
  caja estaba abierta; si el panel todavía no había montado, seguía sin abrir el registro y el
  cobro agotaba los 60 s con «Abre la caja para cobrar» en pantalla (captura
  `failure-1797220133156.png` del run 49207390176).
- Corrección: espera a que aparezca «Abre la caja para cobrar» o «Órdenes por cobrar», abre con
  `Abrir caja`, valida `cashStatus=opened` y confirma «Órdenes por cobrar» antes de continuar.
- También se fijaron los jobs de Ubuntu a `ubuntu-24.04`: `playwright install --with-deps`
  devolvía 403 contra `packages.microsoft.com/ubuntu/26.04` en `ubuntu-latest`.
- PR #250, run de CI 49208405708: Verify, PostgreSQL verification, Playwright smoke, journeys
  desktop/mobile, Compose smoke e instalador en verde.
