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
  sobre `fix/m30-first-boot-layout`: run _(pendiente de despacho)_.
- Resultado: _(se completa al terminar la corrida)_.
