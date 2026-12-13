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

```text
pnpm --filter @super-restaurant/local-host test        -> 159/159 pass, exit 0
pnpm --filter @super-restaurant/local-host typecheck   -> exit 0
pnpm --filter @super-restaurant/local-host lint        -> exit 0
node --test tools/release/{bundle,fetch-runtime,fixture-bundle}.test.mjs -> 24/24 pass
Parser::ParseFile(tools/release/first-boot-smoke.ps1)  -> 0 errores
git diff --check                                       -> limpio
```

Probe de layout instalado (junction + CWD del repositorio, antes/después):

```text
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
