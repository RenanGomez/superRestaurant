# M-30 / OL-80 — arnés de instalación limpia (intento 2026-12-13)

- Unidad: **M-30 (W3, nivel B)** — OL-80 instalación limpia del `setup.exe`.
- Autor: orquestador DeepSeek V4.1 Flash (AGENTS §19.7).
- Resultado: **parcial, M-30 sigue `pending`**. Se implementó y probó el arnés de
  instalación limpia del instalador Inno y su job de Windows CI; el gate de M-30
  («primer arranque < 90 s y `/estado` verde») no se alcanza porque el paquete
  instalado todavía no puede arrancar el producto (ver §4).

## 1. Qué se agregó

| Archivo | Para qué |
|---|---|
| `tools/release/fixture-bundle.mjs` | Construye un bundle de fixtures con la estructura §2.2 usando `tools/release/bundle.mjs` (5 partes de app, 5 runtime, bats reales). Sirve de entrada reproducible del instalador en CI. |
| `tools/release/fixture-bundle.test.mjs` | Unitaria: el bundle de fixtures tiene las 5 partes, los 5 runtime, los 6 directorios de `data/`, los `.bat` reales y un inventario que coincide con el conteo. |
| `tools/release/sandbox-install.ps1` | Arnés: instala silencioso, mide, verifica `app\<ver>`, junction `app\current`, `INVENTARIO.sha256`, `data\{pgdata,storage,config,logs,backups,ca}`, `runtime\*`, lanzadores, accesos directos (escritorio y menú de inicio con su target), escribe un centinela en `data\pgdata`, desinstala silencioso y comprueba que `app\`/`runtime\` desaparecen y el centinela sobrevive. |
| `.github/workflows/release-windows.yml` | Job `windows-latest`: unitarias de release, bundle de fixtures, Inno Setup 6 (choco), compila `setup.exe`, corre el arnés con `-Force -JsonOut`, sube el JSON y el ejecutable como artefacto. |
| `infra/local/bat/_comun.bat` | Reconoce el layout instalado (`app\current\local-host\...`), no solo el del repo, y exporta `SR_LOCAL_HOST_DATA_DIR`/`SR_LOCAL_HOST_INSTALL_DIR` para que los accesos directos encuentren el supervisor y `data\`. |

## 2. Corridas reales de esta iteración (local)

| Comando | Resultado |
|---|---|
| `node --test tools/release/bundle.test.mjs tools/release/fetch-runtime.test.mjs` | **23/23 pass**, exit 0. |
| `node --test tools/release/fixture-bundle.test.mjs` | **1/1 pass**, exit 0. |
| `node tools/release/fixture-bundle.mjs --version 1.0.0 --out <temp>\sr-fixture-dist\superRestaurant-1.0.0` | Bundle creado: **18 archivos, 9 454 B**. |
| `node node_modules/eslint/bin/eslint.js --max-warnings=0 tools/release/fixture-bundle.mjs tools/release/fixture-bundle.test.mjs` | exit 0. |
| `Parser::ParseFile(tools/release/sandbox-install.ps1)` | 0 errores de sintaxis. |
| `_comun.bat` desde un layout instalado simulado (`app\current\local-host\...`) | `SR_ROOT`, `SR_ENTRY`, `SR_LOCAL_HOST_DATA_DIR` y `SR_NODE` resueltos al layout instalado. |

No hay Inno Setup en esta máquina, así que **compilar `setup.exe` y ejecutar el
arnés se verifican en CI** (`Windows installer smoke`, §2bis).

## 2bis. CI (corrida real) — run 49128843354, PR #247

- Workflow `Windows installer smoke`, job `Fixture bundle clean install`: **verde**
  (setup ✅, que incluye unitarias 23/23 + fixture 1/1, bundle, Inno 6, compilación
  de `setup.exe`, arnés y artefactos).
- Arnés: **install 2 021 ms, uninstall 2 019 ms**; todos los checks en `ok`
  (incluidos junction, accesos con su target, centinela y conservación de `data\`).
- Primer intento (run 49128708250) falló solo porque el arnés esperaba
  `Detener.lnk`/`Desinstalar.lnk` y el `.iss` los nombra `Detener superRestaurant.lnk`
  y `Desinstalar superRestaurant.lnk`; corregido en `717e3d06` y verde en el
  reintento. Esto valida el script Inno y el layout instalado, **no** el arranque
  del producto.


## 3. Estado de M-30

- Gate de la unidad: «primer arranque < 90 s y `/estado` verde en CI/Sandbox».
- Lo entregado cubre la mitad de empaquetado/instalación de S1: el instalador
  compila, instala y desinstala limpiamente conservando `data\`.
- **No** se marca `done`: el paquete de fixtures no es el producto y el producto
  real aún no arranca tras instalar (§4).

## 4. Hallazgos que bloquean el arranque instalado (no externos)

Inspección de `apps/local-host/src/index.ts`, `apps/api/src/config.ts`,
`apps/web/next.config.ts` y los `.bat`:

1. `local-host start` exige `install.json` y **no invoca `initializeLocalHost`**:
   `init.ts` existe y tiene pruebas, pero ningún CLI ni `.bat` lo ejecuta en el
   primer arranque. Sin `init.json`/`secrets.dat`/`pgdata`, `start` falla.
2. `buildServiceSpecs` lanza la API solo con `NODE_ENV`, `DEPLOYMENT_MODE=local`,
   `HOST`, `PORT` y `SR_DATA_DIR`; `readApiConfig` exige además `SUPABASE_URL`,
   `SUPABASE_PUBLISHABLE_KEY`, `DATABASE_CA_CERT_PATH` y `DATABASE_EXPECTED_HOST`.
3. El instalador copia `app\<ver>\{api,web,kds,local-host,sql}`, pero:
   - no existe el ensamblador OL-64 que produzca `web/server.js` (Next standalone)
     ni un servidor estático para `kds/server.js`; `next build`/`vite build` no
     generan esos nombres;
   - `state`/`update` esperan `app\current\...`, pero no hay primer arranque que
     cree la junction (la crea Inno) ni que rinda el `Caddyfile` (`infra/local/caddy/render-caddyfile.mjs`
     tampoco se llama desde el supervisor);
4. `tools/release/third-party.lock.json` deja `gotrue` con `sha256: null` y sin
   binario Windows oficial: el runtime real exige compilar `auth` desde fuente
   (Go) antes de poder empaquetar; `fetch-runtime --all` se niega a bajarlo.
5. Los `.bat` `Respaldar`/`Diagnostico`/`Restaurar` invocan comandos `backup`,
   `diagnose`, `restore` que el CLI de `local-host` no implementa.

Ninguno de estos puntos es hardware ni credenciales: son cableado del producto y
del ensamblador de release. Pertenecen a OL-64/OL-63 y a la primera mitad de
OL-80.

## 5. Siguiente acción mínima

1. Ensamblador `tools/release/assemble.mjs` (OL-64): API desplegable, Next
   `output: "standalone"`, servidor estático de KDS, `local-host` con `pg`, SQL
   (`migrations/` + `bootstrap/`), y runtime real (`node`, `pgsql`, `caddy`,
   `cloudflared` desde el lock; `gotrue` compilado desde fuente y su hash fijado).
2. Cablear el primer arranque: `init` cuando falta `install.json`, `Caddyfile`
   desde `render-caddyfile.mjs`, y el entorno de API/web desde `install.json` +
   `secrets.dat`.
3. Cambiar `fixture-bundle.mjs` por el bundle real en el job de Windows, medir
   `Iniciar` → `/estado` verde y adjuntar el JSON/tiempos aquí.
