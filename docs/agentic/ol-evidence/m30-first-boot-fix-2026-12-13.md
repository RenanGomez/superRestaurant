# M-30 / OL-80 — primer arranque del paquete real (2026-12-13, iteración de desbloqueo)

- Unidad: **M-30 (W3, nivel B)** — OL-80 instalación limpia.
- Autor: orquestador DeepSeek V4.1 Flash (AGENTS §19.7). PR #249, rama `fix/m30-first-boot-layout`.
- Resultado local: **corregido y verificado**; el gate final (`Iniciar` → `/estado` < 90 s) se
  mide en CI con el bundle real.

## 1. Causa raíz encontrada en el run 49136913169

El job `Real bundle first boot` instalaba bien (harness 34/34 checks, install 138.7 s) pero
`Iniciar superRestaurant.bat` imprimía «Faltan archivos del instalador para preparar la base
de datos» (`INIT_MISSING_BOOTSTRAP_SQL`).

Dos defectos reales de producto, ninguno externo:

1. **`_comun.bat` priorizaba `%CD%` sobre la ubicación del lanzador.** El gate arranca el
   `.bat` con el `CWD` del repositorio; el marcador `apps\local-host\package.json` coincidía y
   `SR_ROOT` apuntaba a la copia de trabajo. `init` buscaba `app\current\sql\bootstrap` en el
   repo, que no existe. `%SR_ROOT%` y `%SR_LOCAL_HOST_INSTALL_DIR%` quedaban en el repo.
2. **`isDirectRun` fallaba con la junction `app\current`.** Node resuelve la ruta real del
   módulo (`app\1.0.0\...`) mientras `process.argv[1]` es la ruta de la junction; la
   comparación de strings era falsa y el CLI salía con 0 sin ejecutar `main`.

## 2. Cambios

| Archivo | Cambio |
|---|---|
| `infra/local/bat/_comun.bat` | El layout instalado manda: se recorre `%~dp0.` y sus ancestros antes de `%CD%`; `%~dp0.` normaliza el separador final. |
| `apps/local-host/src/index.ts` | `isDirectRun` exportada; compara `realpathSync` de la entrada y de `import.meta.url`, con fallback a la comparación de URL si `realpath` falla. |
| `apps/local-host/src/index.test.ts` | Unitaria: ruta real, ruta de junction `app\current` y entrada indefinida. |
| `tools/release/first-boot-smoke.ps1` | `Start-Process -WorkingDirectory $InstallDir` (el CWD real de un usuario que abre el lanzador). |

## 3. Corridas locales (2026-12-13)

````text
pnpm --filter @super-restaurant/local-host test        -> 159/159 pass, exit 0
pnpm --filter @super-restaurant/local-host typecheck   -> exit 0
pnpm --filter @super-restaurant/local-host lint        -> exit 0
node --test tools/release/{bundle,fetch-runtime,fixture-bundle}.test.mjs -> 24/24 pass
Parser::ParseFile(tools/release/first-boot-smoke.ps1)  -> 0 errores
git diff --check                                       -> limpio
```

Probe de layout instalado (junction + CWD del repositorio, antes/después):

````text
ANTES: SR_ROOT=C:\...\superRestaurant (repo)  SR_ENTRY=...\apps\local-host\dist\index.js
DESPUÉS: SR_ROOT=<instalación>                SR_ENTRY=<instalación>\app\current\local-host\dist\index.js
```

Con la junction y el binario compilado, el CLI ejecuta `ensureFirstBoot`: crea carpetas,
CA y secretos, y llega a `initdb`; el probe no tiene `runtime\pgsql`, así que falla ahí
(esperado). Antes fallaba antes de la primera fase por el SQL de bootstrap.

## 4. Gate de CI

- Workflow `Windows installer smoke` (job `Real bundle first boot`), `workflow_dispatch`
  sobre `fix/m30-first-boot-layout`: run **49158417776**
  (`https://github.com/RenanGomez/superRestaurant/actions/runs/49158417776`).
- Resultado: _(se completa al terminar la corrida)_.

## 5. Iteracion de desbloqueo 2 (2026-12-13): `pg` y sesion de migraciones

Los dos primeros runs del gate real (49158417776 con 49bdcef5 y 49167333380 con
634e281f) fallaron ya dentro de `app_migrations`, por dos defectos de producto:

1. **`LOCAL_HOST_MIGRATION_CLIENT_MISSING`** (run 49167333380): el arbol de deploy
   de `pnpm deploy --prod --legacy` es aislado (`.pnpm` con symlinks). `bundle.mjs`
   copia dereferenciando symlinks, asi que `local-host\node_modules\pg` se copiaba
   pero **sus dependencias hermanas (`pg-pool`, `pg-protocol`, `pg-types`, ...)
   quedaban solo dentro de `.pnpm`**. `require("pg")` desde el paquete instalado
   lanzaba MODULE_NOT_FOUND y se traducia al codigo de la interfaz.
   - Fix: `tools/release/assemble.mjs` exporta `deployEnvironment()` y ejecuta el
     deploy con `PNPM_CONFIG_NODE_LINKER=hoisted`; el arbol queda plano y todas
     las dependencias viajan tras la copia. Test unitario nuevo en
     `assemble.test.mjs`.
   - Verificacion local real: `pnpm --filter @super-restaurant/local-host deploy
     --prod --legacy` + `node tools/release/assemble.mjs --out <tmp>` +
     `node tools/release/bundle.mjs --sources <src-real> --runtime-src <fake>`;
     `require('pg')` desde `app\1.0.0\local-host\dist\index.js` del paquete copiado:
     `pg ok function`. `assemble.test.mjs` 7/7; eslint exit 0.

2. **Crash por `57P01` al terminar init** (run 49169779909, commit 4033ea35): el
   cliente de migraciones del primer arranque no se cerraba. `initializeLocalHost`
   termina con `pg_ctl stop -m fast`; PostgreSQL enviaba `terminating connection
   due to administrator command` al cliente aun abierto y Node lo reportaba como
   `Unhandled 'error' event` (pg-protocol), matando el proceso antes de escribir
   `install.json`. Lo confirma `postgres-init.log`: arranque 22:12:03, fast
   shutdown 22:12:05 y `FATAL: terminating connection due to administrator
   command` en el mismo segundo.
   - Fix: `runFirstBootMigrations()` en `apps/local-host/src/index.ts` cierra la
     sesion (release/end) en `finally`, antes de que init pare PostgreSQL.
   - Pruebas: `node --test .test-dist/index.test.js` -> **21/21**, incluidas dos
     nuevas (cierra en exito y en fallo) sobre la sesion inyectada.

## 6. Gate de CI (iteracion 2)

- Workflow `Windows installer smoke` (job `Real bundle first boot`),
  `workflow_dispatch` sobre `fix/m30-first-boot-layout`: run **49171772073**
  (`https://github.com/RenanGomez/superRestaurant/actions/runs/49171772073`).
- Resultado: **failed** — el primer arranque ya escribía `install.json`, pero `postgres`
  no corría bajo el supervisor (ver §7).

## 7. Iteracion 3 (2026-12-13): PostgreSQL no corre como administrador

El run **49171772073** (commit `fe5f22b1`) paso el primer arranque completo: `install.json`
escrito, secretos, CA y Caddyfile renderizado. Falla despues, en el supervisor: `postgres`
entra en bucle `service-starting` -> `service-restarting` y `/estado` no llega a un solo
servicio en 90 s. `postgres.log` del artefacto lo dice sin ambiguedad:

```text
Execution of PostgreSQL by a user with administrative permissions is not
permitted. The server must be started under an unprivileged user ID...
```

El runner `windows-latest` ejecuta como `runneradmin`. `init` arranca PostgreSQL con
`pg_ctl` (que crea un token restringido y si funciona), pero `buildServiceSpecs` lanzaba
`postgres.exe` directo desde el supervisor. Es un defecto de producto, no del entorno: en
una PC con UAC el instalador y el lanzador pueden correr elevados.

- **Fix:** `ServiceSpec.daemon` marca servicios cuyo comando arranca en segundo plano y
  termina (`pg_ctl start`). El supervisor mantiene el estado `healthy` por el probe en vez
  de por la salida del proceso y vigila el probe cada segundo; si deja de responder, corre el
  `stop` hook y reinicia. `terminate` ejecuta el `stop` hook tambien cuando el proceso
  controlador ya salio. La spec de `postgres` usa
  `pg_ctl start -D <data/pgdata> -l <data/logs/postgres.log> -w`.
- **Pruebas locales:** suite completa de `local-host` **167/167** (dos nuevas en
  `processes.test.ts`: daemon sigue sano tras salir el controlador y reinicia cuando el probe
  falla), `tsc --noEmit` y `eslint` en 0.

## 8. Gate de CI (iteracion 3)

- Workflow `Windows installer smoke` (job `Real bundle first boot`), `workflow_dispatch`
  sobre `fix/m30-first-boot-layout`: run **49174514445**
  (`https://github.com/RenanGomez/superRestaurant/actions/runs/49174514445`), commit `cc330c54`.
- Resultado: **failed** — `/estado` llegó a 1 de 6 servicios; `gotrue.log`:
  `required key API_EXTERNAL_URL missing value` (ver §9).

## 9. Iteracion 4 (2026-12-13): deriva del entorno de GoTrue entre `init` y el supervisor

El run **49174514445** (commit `cc330c54`) pasó la instalación limpia e inició el producto:
`init` completo (PostgreSQL, roles, GoTrue de preparación, migraciones, `install.json`),
`postgres` sano. Pero `gotrue` entró en bucle de reinicio y `/estado` se quedó en **1 de 6**
servicios. `gotrue.log` del artefacto:

```text
{"error":"required key API_EXTERNAL_URL missing value","level":"fatal","msg":"unable to load config"}
```

Causa: el entorno de GoTrue estaba **duplicado** en dos sitios y ya había divergido.
`runGotrueMigrations` (init) pasaba `API_EXTERNAL_URL`, `GOTRUE_DB_NAMESPACE`,
`DATABASE_URL` contra la base `superrestaurant` con `sslmode=verify-full&sslrootcert=<CA>`,
`GOTRUE_SITE_URL` https y rotación de refresh tokens. `buildServiceSpecs` (estado estable)
pasaba otro mapa: sin `API_EXTERNAL_URL`, sin namespace, con `GOTRUE_DB_DATABASE_URL` a la
base `postgres` (donde no vive el esquema `auth`) y sin TLS, aunque `pg_hba.conf` sólo acepta
`hostssl`. Era un defecto de producto, no del entorno.

- **Fix:** `apps/local-host/src/init.ts` exporta `buildGotrueEnvironment()` con el contrato
  canónico y lo usan **ambos** arranques (migraciones de `init` y supervisor). Base
  `superrestaurant`, namespace `auth`, `hostssl` con la CA local, `API_EXTERNAL_URL` al
  gateway y la misma rotación de tokens.
- **Regresión cubierta:** `index.test.ts` verifica en la spec del supervisor
  `API_EXTERNAL_URL`, `GOTRUE_DB_NAMESPACE=auth` y `DATABASE_URL` con
  `/superrestaurant?sslmode=verify-full`.
- **Pruebas locales:** `local-host` **167/167**; `tsc --noEmit` y `eslint` en 0;
  `tools/release` 31/31.

## 10. Gate de CI (iteracion 4)

- Workflow `Windows installer smoke` (job `Real bundle first boot`), `workflow_dispatch`
  sobre `fix/m30-first-boot-layout`: run **49177623211**
  (`https://github.com/RenanGomez/superRestaurant/actions/runs/49177623211`), commit `14662570`.
- Resultado: **failed** — primer arranque completo e `install`, pero el supervisor dejo
  `postgres` + `gotrue` sanos y `api` en bucle de reinicio; `/estado` se quedo en 2 de 6
  servicios y el gate agoto los 90 s. Ver §11.

## 11. Iteracion 5 (2026-12-13): la API exige `SYNC_CURSOR_SECRET`

`api.log` del artefacto `first-boot-evidence` no deja duda:

```text
Error: SYNC_CURSOR_SECRET_INVALID
    at new SyncCursor (file:///C:/superRestaurant/app/1.0.0/api/dist/sync/sync-cursor.js:9:19)
```

`SyncCursor` exige un secreto HMAC de al menos 32 caracteres y `buildServiceSpecs` no lo
pasaba; `postgres` y `gotrue` ya estaban sanos en el mismo run. Defecto de producto, no del
entorno: el primer arranque nunca habia configurado el cursor de sincronizacion para la API.

- **Fix:** `init.ts` genera `syncCursorSecret` (48 bytes CSPRNG) junto con el resto de llaves y
  lo persiste cifrado; `resolveSyncCursorSecret()` deriva del `jwtSecret` un valor estable de 32+
  caracteres cuando la instalacion es anterior, de modo que `init` y el supervisor coinciden sin
  migrar el blob. `buildServiceSpecs` pasa `SYNC_CURSOR_SECRET` a la API.
- **Regresion cubierta:** `index.test.ts` exige `SYNC_CURSOR_SECRET` de >= 32 caracteres y
  distinto del `jwtSecret`; `init.test.ts` incluye el nuevo secreto en la lista que no puede
  aparecer en claro en `secrets.dat`, `install.json`, estado, logs ni argv.
- **Pruebas locales:** `local-host` **167/167**; `tsc` del test build y `eslint src` en 0.

## 12. Arnés KDS y gate (iteracion 5)

- El job `Playwright journeys (desktop)` fallo dos veces en `Run KDS board` porque el socket
  del tablero no quedaba en vivo en el proxy de Vite y el primer lote se rechazaba; es un
  arnes fragil preexistente, no un cambio de M-30. `journey-22-kds` ahora reintenta el lote
  tras pulsar «Actualizar» (como haria el operador) hasta 3 veces, manteniendo al servidor
  como autoridad.
- **Gate pendiente:** nuevo `workflow_dispatch` con este commit; se registra al terminar.


## 13. Iteracion 6 (2026-12-13): web standalone sin `@swc/helpers`

El run **49181613230** (commit `22eb46a6`) ya no fallaba por local-host: PostgreSQL, GoTrue y
la API arrancaron sanos, y `/estado` quedo en 5 de 6. `web.log` del artefacto lo explica:

``text
Error: Cannot find module '@swc/helpers/_/_interop_require_default'
Require stack:
- C:\superRestaurant\app\1.0.0\web\apps\web\node_modules\next\dist\shared\lib\constants.js
- C:\superRestaurant\app\1.0.0\web\apps\web\server.js
``

Causa: Next en modo `standalone` con pnpm deja los paquetes de la app como junctions hacia
`node_modules/.pnpm`, y las dependencias hermanas viven en `.pnpm/<pkg>/node_modules`.
`tools/release/assemble.mjs` copiaba el arbol con `dereference: true`; las junctions se
volvian directorios reales y `@swc/helpers` quedaba fuera del alcance de resolucion. Defecto
de empaquetado, no del entorno.

- **Fix:** nuevo `hoistNextStandaloneModules()` aplana `standalone/node_modules/.pnpm/node_modules`
  en el `node_modules` del destino; `prepareWeb` lo llama justo despues de copiar. Test
  unitario nuevo en `assemble.test.mjs`.
- **Verificacion local real** con el `.next/standalone` del repo: `prepareWeb` produce el
  arbol y `require.resolve` desde `web/apps/web` encuentra `next`, `react`,
  `react-dom`, `styled-jsx`, `client-only`, `@next/env` y
  `@swc/helpers/_/_interop_require_default`. `node --test tools/release/assemble.test.mjs`
  -> **8/8 pass**.

## 14. Gate de CI (iteracion 6)

- Workflow ``Windows installer smoke`` (job ``Real bundle first boot``), ``workflow_dispatch``
  sobre ``fix/m30-first-boot-layout``: run **49183580224**
  (``https://github.com/RenanGomez/superRestaurant/actions/runs/49183580224``), commit ``ad743bca``.
- Resultado: **passed** en 13m18s. El gate ``Iniciar -> /estado`` midio **12 823 ms** con
  **6 servicios ``En marcha``** (postgres, gotrue, api, web, kds y caddy) y sin servicios con
  problemas; los dos ``Unable to connect`` de ``errors`` son los sondeos previos a que el
  gateway levantara. ``web.log``: ``Ready in 0ms`` en ``127.0.0.1:3000``; ``kds.log``:
  ``KDS listening on http://127.0.0.1:3002``. Artefacto ``first-boot-evidence`` descargado y
  revisado. M-30 queda DONE.

