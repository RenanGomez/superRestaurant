# Brief local-e2e-stack (herramienta local, sin producto)

## Objetivo
Un stack **100 % local y desechable** para el pase visual en navegador real sin tocar el Supabase remoto:
PostgreSQL 17 desechable + un proveedor de Auth local (stub GoTrue sobre HTTPS) + la API real (Nest, con el
verificador de tokens sustituido por el mapa de fixtures existente) + la web de Next + dos sesiones de Playwright
(`manager` y `auditor`). Es una herramienta de `tools/agentic/local-stack/`, no código de producto.

Tiempo estimado: 40 min. **Prioriza en este orden**: (1) stub auth + TLS + humo; (2) arranque completo + sesiones.
Si te quedas sin tiempo, entrega lo que funcione y dilo en el result.

## Alcance
- Crear `tools/agentic/local-stack/`: `tls.mjs`, `stub-auth.mjs`, `stub-auth-smoke.mjs`, `start.mjs`,
  `save-sessions.mjs`, `README.md`.
- Editar SOLO además: `apps/api/src/operations/http-test-app.ts` (añadir un parámetro opcional `port?: number` a
  `bootstrapHttpApp`; hoy llama `app.listen(0, "127.0.0.1")` — debe aceptar el puerto y seguir devolviendo
  `baseUrl`; el resto de firmas no cambia) y `docs/runbooks/guia-de-pruebas-operador.md` (§14, sustituir «no
  ejecutable» por el comando del stack local).
- Prohibido: `apps/web/src/**`, `apps/api/src/**` fuera de ese archivo, migraciones, Supabase remoto,
  `.env.adr010.local`, `git commit`/`push`, dependencias nuevas (usa solo `node:*` y lo ya instalado:
  `pg`, `@playwright/test`).
- No leas ni busques credenciales. Todo dato es fixture local.

## Piezas ya existentes que debes reutilizar (no reimplementes)
- `apps/api/dist/operations/local-postgres.js` → `new LocalPostgres({ databasePrefix, marker, stage? })` con
  `start()`, `applyMigrations(listMigrationNames())`, `enableAppApiLogin()`, `admin` (Client superusuario),
  `appApiUrl` (URL del rol `app_api`), `adminUrl`, `port`, `runId`, `stop()`. Compila con
  `pnpm --filter @super-restaurant/api build` (incluye `operations/`).
- `apps/api/dist/operations/http-test-fixtures.js` → `provisionHttpFixtures(admin)` crea restaurante/sucursal A y B,
  actores `manager`, `cashier`, `courier`, `viewer`, `auditor`, etc. Devuelve `{actorIds, tokens, restaurantA,
  branchA, ...}` con `actorIds[name]` (uuid de `auth.users`) y `tokens[name]` (token opaco).
- `apps/api/dist/operations/http-test-app.js` → `bootstrapHttpApp(appApiUrl, principals)` levanta el AppModule real
  con `DATABASE_CLIENT` = Pool real y `AUTH_PRINCIPAL_VERIFIER` = mapa token→actorId. `principals` =
  `new Map(Object.entries(fixtures.tokens).map(([k,v]) => [v, fixtures.actorIds[k]]))`.
- `apps/web/e2e/save-auth.ts` muestra cómo se guarda `playwright/.auth/user.json` (mira el formato); el login es
  el de la web real (`/login`, server action con `signInWithPassword`), no lo simules con cookies a mano.

## 1) TLS local (`tls.mjs`)
`SUPABASE_URL` de la web exige `https:` estricto. Genera un certificado autofirmado para `127.0.0.1` en
`.harness/state/tmp/local-stack/tls/` con PowerShell:
`New-SelfSignedCertificate -DnsName 127.0.0.1 -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddDays(30)
-TextExtension @('2.5.29.17={text}IPAddress=127.0.0.1')`, exporta PFX (`Export-PfxCertificate`, contraseña fija
local) y DER (`Export-Certificate -Type CERT`), y en JS convierte el DER a PEM (base64 en líneas de 64 con
`-----BEGIN CERTIFICATE-----`). Exporta `ensureTls()` → `{pfxPath, passphrase, caPemPath, pem}`. Si el fichero ya
existe y no ha caducado, reutilízalo. El arranque debe exportar `NODE_EXTRA_CA_CERTS=<caPemPath>` en el entorno de
los procesos hijos (API y web) para que confíen en el certificado.

## 2) Stub de Auth (`stub-auth.mjs`)
`startStubAuth({ users, port })` → `{ url, close() }`, servidor `https.createServer({pfx, passphrase})`. `users` =
`[{ id, email, password }]` (los actores de `provisionHttpFixtures` con correo `http-flow-<name>@invalid.test`).
Endpoints (suficiente para `@supabase/ssr` y `supabase-js` server-side):
- `POST /auth/v1/token?grant_type=password` (`{email,password}`) → 200
  `{access_token, token_type:"bearer", expires_in:3600, expires_at:<epoch s>, refresh_token, user}` o 400
  `{error:"invalid_grant", error_description:"..."}`. Acepta cualquier contraseña no vacía para un correo sembrado.
- `POST /auth/v1/token?grant_type=refresh_token` (`{refresh_token}`) → 200 con tokens nuevos del mismo usuario.
- `GET /auth/v1/user` con `Authorization: Bearer <access_token>` → 200 `user` o 401.
- `POST /auth/v1/logout` → 204. `GET /auth/v1/health` → 200 `{}`.
`access_token`/`refresh_token` opacos y aleatorios (guárdalos en un Map en memoria). `user`:
`{id, aud:"authenticated", role:"authenticated", email, email_confirmed_at, phone:"", app_metadata:{},
user_metadata:{}, created_at, updated_at}`.
`stub-auth-smoke.mjs`: arranca el stub, hace login y `/user` **con el CA** (`https.request` con `ca: fs.readFileSync(caPemPath)`)
y falla si algo no cuadra; imprime `stub_auth_smoke ok`. Debe poder correrse solo.

## 3) Arranque (`start.mjs`)
`node tools/agentic/local-stack/start.mjs` (desde la raíz del repo, Node 24):
1. `LocalPostgres` con `{ databasePrefix: "superrestaurant_local_stack", marker: "LOCAL_E2E_STACK_ONLY" }`;
   `start()`, `applyMigrations(listMigrationNames())`, `enableAppApiLogin()`.
2. `provisionHttpFixtures(admin)`; siembra además `app.system_admins` sólo si algún flujo lo exige (no lo exijas).
3. `startStubAuth` con los actores `manager` y `auditor` (los demás no hacen falta) en el puerto
   `LOCAL_STACK_AUTH_PORT` (default 5443).
4. `bootstrapHttpApp(local.appApiUrl, principals, { port: 3000 })` (la API queda en `http://127.0.0.1:3000`).
5. Lanza `next dev -p 8082` como hijo (`pnpm --filter @super-restaurant/web exec next dev -p 8082`) con entorno:
   `SUPABASE_URL=<stub https>`, `SUPABASE_PUBLISHABLE_KEY=sb_publishable_local_stack_only`,
   `API_BASE_URL=http://127.0.0.1:3000`, `WEB_ORIGIN=http://localhost:8082`,
   `NODE_EXTRA_CA_CERTS=<caPem>`, `NODE_ENV=development`. Espera `http://localhost:8082/login` 200 (máx. 180 s).
6. Escribe `.harness/state/tmp/local-stack/stack.json` con `{authUrl, apiBaseUrl, webUrl, runId, fixtures:{restaurantId,
   branchId, actorIds}, credentials:[{name,email,password}], pids}` y lo imprime.
7. Señales/`Ctrl+C`: cierra el hijo, `app.close()` (no lo tienes expuesto: como mínimo `process.kill` de los
   hijos), y `local.stop()`. Nunca dejes el clúster vivo. Opción `--keep` para dejarlo abierto (se registra con
   `.harness/bin/open.ps1`) y decirlo.

## 4) Sesiones (`save-sessions.mjs`)
`node tools/agentic/local-stack/save-sessions.mjs` lee `stack.json`, abre Chrome (Playwright, `channel:"chrome"`,
headless) y para `manager` y `auditor`:
- `/login`, rellena correo/contraseña de la fixture, envía.
- Si aparece «Elige tu sucursal», elige la sucursal A y «Confirmar sucursal».
- Espera `/app` autenticado y guarda `apps/web/playwright/.auth/user.json` (manager) y
  `apps/web/playwright/.auth/readonly.json` (auditor) con `context.storageState({ path })`.
Imprime `sessions ok user=<ruta> readonly=<ruta>`. Ambas rutas ya están ignoradas por git.

## Hecho cuando (evidencia real en el result)
- `node tools/agentic/local-stack/stub-auth-smoke.mjs` → imprime `stub_auth_smoke ok`.
- `node tools/agentic/local-stack/start.mjs` arranca y responde `200` en `http://127.0.0.1:3000/api/v1/health` y
  `http://localhost:8082/login`; `save-sessions.mjs` deja las dos sesiones y `/app` carga para manager.
- `GET /api/v1/health` y una ruta autenticada con el token de la fixture responden con el stack levantado.
- El stack se apaga sin dejar procesos ni clúster (evidencia: `local.stop()` ok y no quedan `node` escuchando en
  3000/5443).
- `README.md` explica cómo se arranca, cómo se apaga y que es solo local/desechable.

## Pruebas (ahorro de cuota)
- Máximo 3 ciclos probar → corregir; filtra la salida. No apliques migraciones a remoto. No instales paquetes.
- Si `pnpm --filter @super-restaurant/api build` tarda, es normal la primera vez; el resto de puertas las corre el
  orquestador.
- Cierra TODO lo que abras (procesos, clústeres, puertos) antes de entregar; si algo debe quedar abierto para el
  pase visual, no lo dejes tú: el orquestador lo relanza con el script.

## Ponytail
Aplica Ponytail: el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores/seguridad.

## Reintento 2 (2026-12-01, codex)
El primer intento (gemini) se cortó por inactividad sin crear ni un archivo. Empieza por el stub de Auth y su humo; valida con salida real cada paso. Si el certificado autofirmado por PowerShell no deja arrancar el servidor HTTPS, prueba un PFX generado con node-forge SOLO si ya está instalado; si no, documenta el bloqueo y entrega el resto.

## Corrección de entorno (2026-12-01)
El worktree NO tiene 
ode_modules y el sandbox no tiene red: **no ejecutes pnpm install ni builds**. Escribe los scripts y el README con máximo cuidado; el orquestador los ejecuta en el árbol principal (que tiene dependencias y PG17). En stack.json incluye además dminUrl y 	okens por actor (solo local/desechable), porque el sembrador los usa. No toques HANDOFF.md.
