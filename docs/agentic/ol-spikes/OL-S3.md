SIGUE

# Spike OL-S3 — Las apps corren fuera del repo

- **Fecha**: 2026-12-01
- **Veredicto**: `SIGUE` — Las tres apps (`api`, `web`, `kds`) se empaquetan y corren desde `C:\tmp\ol-s3` con Node 24 portable sin depender del repositorio, ocupando **104.07 MB** en total.
- **Versiones usadas**:
  - Node portable: `v24.19.0` (`C:\Users\Emmanuel G\AppData\Local\Programs\node24\node.exe`)
  - pnpm (shim): `11.19.0`
  - `@super-restaurant/api`: NestJS `11.2.2`
  - `@super-restaurant/web`: Next.js `16.3.3` (Turbopack)
  - `@super-restaurant/kds`: Vite `8.2.2`

## Scripts creados en el repo

- `spikes/operable-local/OL-S3/static-server.mjs` (28 líneas, servidor estático Node con fallback a `index.html` y protección contra path traversal)
- `spikes/operable-local/OL-S3/probe.mjs` (arranca las 3 apps desde `C:\tmp\ol-s3` con `NODE_PATH=""` y secretos efímeros generados al vuelo, mide arranque y tamaño real, y mata los 3 procesos en `finally`)
- `spikes/operable-local/OL-S3/run.ps1` (ejecuta los pasos 2–5 completos sin tocar ningún archivo de `apps/**`, `package.json` ni `next.config.*` del repo)

## Comandos ejecutados y salida real

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File spikes/operable-local/OL-S3/run.ps1
```

Salida real (recortada a lo relevante):

```text
[1/5] Preparing C:\tmp\ol-s3 ...
[2/5] Building and deploying @super-restaurant/api ...
[3/5] Building @super-restaurant/web standalone in temporary stage ...
$ next build
[4/5] Building @super-restaurant/kds ...
[5/5] Verifying isolation and booting all 3 apps from C:\tmp\ol-s3 ...
[isolation] api: symlinks=994 badSymlinks=0
[isolation] web: symlinks=0 badSymlinks=0
[isolation] kds: symlinks=0 badSymlinks=0
OK api 200 9577 77.58
OK web 200 16950 23.09
OK kds 200 259 3.4
```

## Tamaños y tiempos medidos

| App | Carpeta empaquetada | Endpoint probado | HTTP | Arranque | Tamaño en disco | Symlinks al repo |
|---|---|---|---:|---:|---:|---:|
| API (NestJS) | `C:\tmp\ol-s3\api` | `GET http://127.0.0.1:3001/health` | 200 | 9 577 ms (4 310 ms en caliente) | 77.58 MB | 0 |
| Web (Next standalone) | `C:\tmp\ol-s3\web` | `GET http://127.0.0.1:3000/login` | 200 | 16 950 ms | 23.09 MB | 0 |
| KDS (Vite estático) | `C:\tmp\ol-s3\kds` | `GET http://127.0.0.1:4174/` | 200 | 259 ms | 3.40 MB | 0 |
| **Total** | `C:\tmp\ol-s3` | — | — | — | **104.07 MB** | **0** |

## Notas de comportamiento y sorpresas encontradas

1. **pnpm v11 `deploy` requiere `--legacy` y deja symlinks de workspace al repo**:
   - Sin `--legacy`, `pnpm --filter @super-restaurant/api deploy --prod` falla con `ERR_PNPM_DEPLOY_NONINJECTED_WORKSPACE` (y deja archivos parciales en la carpeta destino).
   - Con `--legacy`, el deploy termina bien pero deja 3 junctions de Windows apuntando al repo (`@super-restaurant/domain`, `@super-restaurant/shared-types` y `.pnpm/node_modules/@super-restaurant/api`), además de 994 junctions internos en `node_modules\.pnpm` con rutas absolutas (`C:\tmp\ol-s3\api\...`). En este spike se materializaron `domain` y `shared-types` copiando `package.json` + `dist/`.
   - También copia `src/` y `tsconfig*.json` porque `apps/api/package.json` no declara `"files": ["dist"]`.
   - Adicionalmente, pnpm v11 ejecuta `verify-deps-before-run` si el árbol se instaló filtrado; `pnpm_config_verify_deps_before_run=false` evita el re-install automático.
2. **Next.js 16 `output: "standalone"` + pnpm en Windows crea 26 junctions absolutos**:
   - `next build` con `output: "standalone"` copia los 26 junctions de pnpm en `.next/standalone/node_modules/.pnpm` y `.next/standalone/apps/web/node_modules/next` apuntando a rutas absolutas del directorio de build.
   - Si se copia `.next/standalone` con `robocopy /E` mientras existe el árbol de build, los junctions se desreferencian contra el `next` completo (176 MB × 2), inflando `web` a **431.86 MB**.
   - Si se borra primero el árbol de build, se materializan los junctions desde los paquetes podados dentro de `standalone/node_modules/.pnpm` y se hace hoist de `.pnpm/node_modules/*` a `web/node_modules/` (eliminando `.pnpm` y `apps/web/node_modules`), el resultado pesa solo **23.09 MB**, tiene **0 symlinks** y es 100 % reubicable entre PCs/carpetas.
3. **API `/health` vs DB y variables mínimas**:
   - `GET /health` (`apps/api/src/app-setup.ts:55`) responde `200 {"status":"ok"}` sin requerir Postgres levantado (`PostgresDatabaseClient` crea el `Pool` de forma perezosa). Solo `/ready` ejecuta `SELECT 1`.
   - Para arrancar sin error, además de `NODE_ENV=test`, `PORT`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` y `SR_TEST_DATABASE_URL`, el módulo `SyncCursor` exige `SYNC_CURSOR_SECRET` (sin él falla al arranque con `SYNC_CURSOR_SECRET_INVALID`).
4. **KDS y `/config.json` (OL-15)**:
   - Hoy `apps/kds/src/main.tsx:13` lee `readKdsConfig(import.meta.env)` en tiempo de build; **no** lee `/config.json` en tiempo de ejecución. Eso queda para OL-15.
   - `spikes/operable-local/OL-S3/static-server.mjs` ya sirve `/config.json` como `application/json` si existe en `dist/` y hace fallback a `index.html` para rutas SPA.
   - Nota de tamaño: `apps/kds/dist/assets/*.js.map` pesa ~3.0 MB de los 3.40 MB totales (`vite.config.ts` tiene `build: { sourcemap: true }`); sin `.map` en distribución el KDS bajaría a ~0.56 MB.

## Cambios mínimos que necesita el repo para OL-61 (bundle)

1. **`apps/web/next.config.ts`**: añadir `output: "standalone",` dentro de `nextConfig` (1 línea).
2. **`apps/api/package.json`**: añadir `"files": ["dist"]` para no empaquetar `src/` ni `tsconfig*.json`.
3. **Empaquetado portátil en Windows (OL-61)**:
   - Para **API**: configurar `inject-workspace-packages: true` en `pnpm-workspace.yaml` (o materializar `domain`/`shared-types`) y usar `node-linker=hoisted` en el `deploy --prod` para que `api/node_modules` no contenga junctions absolutos de Windows que se rompan al instalar en `C:\superRestaurant\app\<versión>\api`.
   - Para **Web**: en el script de bundle de OL-61, tras `next build`, hacer hoist de `.next/standalone/node_modules/.pnpm/node_modules/*` hacia `web/node_modules/` (eliminando `.pnpm` y `apps/web/node_modules`), o construir en CI con `node-linker=hoisted`, garantizando 0 junctions absolutos y ~23 MB.
   - Para **KDS**: implementar lectura de `/config.json` en tiempo de ejecución (OL-15) y omitir `*.map` en el paquete de distribución (opcional, ahorra ~3 MB).
