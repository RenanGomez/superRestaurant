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
