# Plan «Operable local» (OL): instalación autocontenida en una PC + túnel para los móviles, lista para hosting

- Fecha: 2026-12-01. Autor: orquestador (Opus). Ejecutor previsto: Sonnet como orquestador de DeepSeek (`dsh`).
- Decisión de arquitectura: [ADR-018](../../adr/ADR-018.md) (estado PROPUESTA hasta que Emmanuel la acepte; el plan arranca igual con la Ola 0, que son spikes reversibles).
- Manual del orquestador: [ORQUESTACION_SONNET.md](ORQUESTACION_SONNET.md). Prompt para arrancar: [KICKOFF.md](KICKOFF.md).
- Seguimiento: sección «Operable local (OL)» de `TODO.md`, `HANDOFF.md`, smoke HTML (§19.5).

---

## 0. Qué significa «100 % operable» (criterios de salida del plan)

El plan termina cuando **todas** estas pruebas pasan con evidencia guardada en `docs/agentic/ol-evidence/`:

| # | Criterio | Cómo se prueba |
|---|---|---|
| S1 | En una Windows 10/11 limpia, sin Node, sin Docker, sin Git ni nada instalado, `setup.exe` deja el sistema funcionando y un acceso directo «superRestaurant». | OL-80: Windows Sandbox con el `setup.exe` del release. |
| S2 | Doble clic en **Iniciar superRestaurant** levanta Postgres, Auth, API, web, KDS y el gateway HTTPS en < 90 s, y abre el navegador en la pantalla correcta. | OL-80 + OL-83 (medido). |
| S3 | El primer arranque muestra un asistente de bienvenida que crea dueño, restaurante y sucursal. Ninguna consola, ningún archivo `.env`, ningún comando. | OL-81 (Playwright sobre el paquete instalado). |
| S4 | El «día completo» de la lista Día operable (D1–D7, T1–T4) pasa de punta a punta sobre la instalación local en desktop y 390×844, con consola limpia. | OL-81. |
| S5 | El dueño empareja su teléfono escaneando un QR de la página de estado. La app Android instalada del APK firmado inicia sesión, opera y, sin red, encola y luego sincroniza. | OL-82 (emulador por el túnel) + verificación física del humano (lote H). |
| S6 | Apagar la PC a la fuerza, matar Postgres o reiniciar Windows no pierde operaciones confirmadas; el sistema vuelve solo al iniciar sesión. | OL-83. |
| S7 | Hay respaldo diario automático con rotación y copia a una carpeta externa; **Restaurar** recupera un respaldo y el sistema vuelve a operar. | OL-83 (simulacro de restauración). |
| S8 | Una actualización (`setup.exe` de una versión nueva) respalda, migra y, si falla, vuelve sola a la versión anterior sin perder datos. | OL-63 + OL-83. |
| S9 | El mismo código corre en hosting: `docker compose up` (Postgres, Auth, API, web, KDS, gateway) pasa el smoke del CI, y la herramienta de exportación lleva los datos locales a esa base. | OL-70…OL-73. |
| S10 | Guía del dueño (una página, con capturas) y runbook del técnico escritos y verificados contra el paquete real. | OL-84. |

Mientras un criterio no tenga evidencia, el plan no está terminado. No se reduce el rigor de AGENTS §19.2 para cerrar.

---

## 1. Punto de partida (diagnóstico del 2026-12-01)

El producto hoy depende de Supabase hospedado en cinco puntos. Son los que el plan tiene que resolver:

| Dependencia | Dónde | Qué exige hoy |
|---|---|---|
| Verificación de tokens | `apps/api/src/auth/authentication.ts:98` (`auth.getUser`) | Un servidor Auth compatible con Supabase en `SUPABASE_URL/auth/v1`. |
| Configuración del API | `apps/api/src/config.ts` (`readApiConfig`) | `SUPABASE_URL` https con ruta `/`, `SUPABASE_PUBLISHABLE_KEY` con prefijo `sb_publishable_`. |
| Conexión a Postgres | `apps/api/src/database.ts` | `DATABASE_URL` + `DATABASE_CA_CERT_PATH` + *project ref* derivado de `SUPABASE_URL` (TLS verify-full). Loopback solo con `NODE_ENV=test`. |
| Imágenes del menú | `apps/api/src/catalog-image-storage.ts` | Supabase Storage REST, bucket `catalog-images` (ADR-011). |
| Altas de usuarios | `apps/api/src/system-onboarding.ts` (`SystemOnboardingAuthPort`) | `inviteUser` por correo; en local no hay correo. |
| Clientes | `apps/web/src/env.ts`, `apps/kds/src/config.ts` (`VITE_*`), `apps/mobile/src/config.ts` (`EXPO_PUBLIC_*`) | Orígenes https fijados al compilar; KDS y mobile hacen login directo contra Auth desde el cliente. |

Lo que ya existe y se reutiliza:

- **Esquema**: el job `pg-verify` de `.github/workflows/ci.yml` ya aplica las 97 migraciones sobre `postgres:17` vacío con un bootstrap mínimo (roles `anon/authenticated/service_role`, `auth.users`, `auth.uid()`); `apps/api/src/operations/local-postgres.ts` repite ese shim. Solo `20261004000100_catalog_images.sql` usa `storage.*`.
- **Pila local de desarrollo**: `tools/agentic/local-stack/` (PG17 desechable, stub de Auth HTTPS, CA local en el almacén del usuario, `NODE_EXTRA_CA_CERTS`). Es para agentes, no para clientes, pero el patrón TLS se aprovecha.
- **Recuperación de acceso**: `tools/local-admin-recovery.mjs`, `tools/local-admin-password-setter.mjs`.
- **Alta de restaurantes**: `app_private.provision_system_restaurant` vía `system-onboarding.ts`.
- **Offline en mobile**: outbox durable (`apps/mobile/src/offline/`).

---

## 2. Arquitectura objetivo

### 2.1 Una PC = un servidor

```
                         Internet (opcional)
                               │
              Cloudflare Tunnel (cloudflared, token de túnel con nombre)
           app.<dominio>   api.<dominio>   kds.<dominio>
                               │
┌──────────────────────────── PC del restaurante (Windows 10/11) ─────────────────────────────┐
│  Supervisor «superRestaurant» (Node, apps/local-host)  ── página /estado en 127.0.0.1:8440   │
│        │ arranca, vigila, reinicia, respalda                                                 │
│        ▼                                                                                     │
│  Caddy (gateway TLS con CA local)                                                            │
│    :8443 → web (Next standalone, 127.0.0.1:3000)                                             │
│    :8444 → /auth/v1/*  → GoTrue (127.0.0.1:9999)                                             │
│            /storage/v1/object/public/* → archivos de data\storage (solo lectura)             │
│            /*          → API NestJS (127.0.0.1:3001)                                         │
│    :8445 → KDS (estático Vite)                                                               │
│                                                                                              │
│  PostgreSQL 17 portable (127.0.0.1:54322, TLS con la CA local, sin acceso externo)           │
│  data\  pgdata · storage · config (secretos cifrados con DPAPI) · logs · backups             │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Todo escucha en 127.0.0.1.** Lo único accesible desde fuera es lo que publica el túnel. El firewall de Windows no se abre.
- **Un solo origen del API por instalación** (`https://localhost:8444` en la PC, `https://api.<dominio>` fuera). Como Auth vive en `/auth/v1` del mismo origen, `SUPABASE_URL` = origen del API, igual que en Supabase. Los clientes no cambian de forma.
- **Sin servidor LAN.** Las tabletas de cocina y los teléfonos entran por el túnel (necesitan internet). Si el internet cae: la PC sigue operando en `localhost`; el KDS puede correr en un segundo monitor de la misma PC; mobile encola en su outbox. El modo LAN con autoridad y failover requiere su propia ADR (AGENTS §11) y queda fuera.

### 2.2 Carpetas de la instalación

```
C:\superRestaurant\
  app\<versión>\         api\ (pnpm deploy --prod), web\ (Next standalone), kds\ (dist), local-host\, sql\ (migraciones + bootstrap)
  app\current            → junction a la versión activa (el actualizador cambia el junction)
  runtime\               node\ (24.19.0 portable), pgsql\ (17.x zip EDB), gotrue\, caddy\, cloudflared\
  data\                  pgdata\, storage\, config\ (install.json + secrets.dat DPAPI), logs\, backups\, ca\
  Iniciar superRestaurant.bat · Detener.bat · Respaldar.bat · Restaurar.bat · Estado.bat
  Restablecer-Acceso.bat · Diagnostico.bat · Configurar-Acceso-Remoto.bat (técnico)
```

`app\` y `runtime\` se reemplazan en cada versión; `data\` nunca se toca al actualizar ni al desinstalar.

### 2.3 Componentes y decisiones (detalle y alternativas en ADR-018)

| Pieza | Decisión por defecto | Plan B (lo decide un spike con criterio fijo) |
|---|---|---|
| Auth | **GoTrue (Supabase Auth) compilado para windows/amd64**, `GOTRUE_DISABLE_SIGNUP=true`, `MAILER_AUTOCONFIRM=true`, JWT HS256 con secreto local. Paridad total con el hosting. | Si OL-S1 falla: módulo `local-auth` en NestJS compatible con el subconjunto de GoTrue que usan los clientes (password grant, refresh rotatorio, `/user`, `/logout`, admin create/update/delete), `crypto.scrypt`, nivel A con doble revisión. |
| Base de datos | PostgreSQL 17 portable (zip EDB), `initdb` en primer arranque, TLS con la CA local, `scram-sha-256`. | — |
| Esquema | Bootstrap de compatibilidad Supabase (roles, `auth` de GoTrue, shim `storage`) + las mismas migraciones de `supabase/migrations`, aplicadas por un runner propio que escribe `supabase_migrations.schema_migrations` con checksum. | — |
| Archivos | Adaptador de sistema de archivos detrás del puerto de imágenes de catálogo; Caddy sirve las públicas en la misma URL que Supabase Storage. | — |
| Gateway | Caddy con certificados emitidos por una CA local generada en la instalación y confiada en el almacén **del usuario** de Windows. | — |
| Túnel | **Cloudflare Tunnel con nombre** (token), 3 hostnames. Lo configura el técnico una vez. | Tailscale Funnel si no hay dominio (documentado, no implementado en la primera entrega). |
| Supervisor | `apps/local-host`: Node, sin dependencias nativas, servicio de usuario lanzado por el `.bat` y por la carpeta Inicio. | — |
| Mobile | APK Android firmado, emparejado en tiempo de ejecución con un QR (origen + clave pública). iPhone usa la web (PWA) por el túnel. | iOS nativo cuando exista cuenta Apple Developer (fuera de alcance). |
| Instalador | Inno Setup, `setup.exe` compilado en CI (windows-latest). Sin firma de código (aviso de SmartScreen documentado). | — |
| Hosting | Dockerfiles de api/web/kds + `compose` (postgres, gotrue, caddy) con la misma topología; o Supabase Cloud con `DEPLOYMENT_MODE=hosted` (lo de hoy). | — |

### 2.4 Contrato de entorno: `DEPLOYMENT_MODE`

| Variable | `hosted` (hoy, Supabase Cloud) | `local` (PC) | `selfhost` (compose) |
|---|---|---|---|
| `SUPABASE_URL` | `https://<ref>.supabase.co/` | `https://localhost:8444/` | `https://api.<dominio>/` |
| `DATABASE_URL` | pooler privado | `postgresql://sr_api@127.0.0.1:54322/superrestaurant` | `postgresql://sr_api@postgres:5432/superrestaurant` |
| CA de la base | CA de Supabase + project ref | `data\ca\root.crt`, host esperado `localhost` | CA del compose, host `postgres` |
| Imágenes | Supabase Storage | `filesystem:data\storage` | `filesystem:/data/storage` (volumen) |
| Altas de usuario | invitación por correo | alta con contraseña inicial | alta con contraseña inicial |
| Proxy confiable | 0 saltos | 1 salto (Caddy) + `CF-Connecting-IP` si viene de cloudflared | 1 salto |

Reglas: `hosted` conserva exactamente el comportamiento de hoy (prueba de regresión obligatoria en OL-10); `local` y `selfhost` mantienen TLS verify-full contra su CA. Nunca se acepta una conexión sin TLS fuera de `NODE_ENV=test`.

### 2.5 Seguridad del modo local

- Secretos (JWT de GoTrue, contraseña de `sr_api`, `postgres`, clave privada de la CA, token del túnel) generados en la instalación, guardados en `data\config\secrets.dat` cifrado con DPAPI del usuario de Windows. Nunca en logs ni en `install.json`.
- `/bienvenida` y `/estado` solo responden a peticiones de loopback que **no** traen cabeceras de cloudflared (`CF-Connecting-IP`, `Cf-Ray`); el túnel no publica `:8440`.
- Rate limiting del API con la IP real (`CF-Connecting-IP` solo si el salto anterior es cloudflared local). Bloqueo progresivo en login de GoTrue (config `GOTRUE_RATE_LIMIT_*`).
- CORS: el API acepta solo los orígenes de `install.json` (localhost + hostnames del túnel).
- La CA local solo firma `localhost`/`127.0.0.1`; los hostnames públicos usan el certificado de Cloudflare en el borde.

---

## 3. Reglas de ejecución (resumen; manual completo en ORQUESTACION_SONNET.md)

- **Orquestador**: Sonnet 5.5 en la pestaña Code, modo de permisos Auto, arrancado con el prompt de KICKOFF.md y `/loop` sin intervalo.
- **Escritores: los tres motores en paralelo** (decisión de Emmanuel del 2026-12-01, igual que `.harness/routing.md`): `codex` las piezas difíciles y de estado, `gemini` (agy) la UI y las piezas medianas, `dsh` (DeepSeek V4.1 Flash) los tests, lo mecánico y lo pequeño. Asignación por tarea en §3.1. Con ≥ 3 tareas elegibles, cada motor recibe al menos una.
- **Revisión cruzada (§19.6 puerta 4)**: siempre un motor distinto del que escribió (dsh → gemini, gemini → codex, codex → gemini); en nivel A, además el subagente `reviewer` (Sonnet).
- **Integración**: Sonnet aprueba y fusiona los PR él mismo cuando pasan las puertas de AGENTS §19.6; no espera a Emmanuel.
- **Escalado de una tarea que falla**: segundo intento en **otro** motor con `medium` y el error exacto → partir la tarea entre dos motores → `codex` (o gemini si codex ya falló) → `implementer-claude` (solo nivel A, último recurso, anotado en HANDOFF).
- **Tamaño**: 1–3 archivos de producción + sus tests, ≤ 300 líneas de diff, 10–30 min. Lo que no cabe se parte antes de lanzar.
- **Carriles de un solo escritor**: `supabase/migrations/**`, `packages/shared-types/**`, `pnpm-lock.yaml` y cualquier `package.json`, `apps/api/src/app.module.ts`, `.github/workflows/**`, `apps/local-host/src/index.ts`. Las tareas paralelas no tocan archivos de registro; una tarea de «cableado» por ola los registra.
- **Migraciones.** La base local la migra el runner de OL-22; no hace falta permiso. El plan no prevé migraciones nuevas en `supabase/migrations/`; si una tarea las exige, van por carril único, nivel A, y Sonnet las aplica después al Supabase hospedado con el protocolo de AGENTS §19.6 y `docs/runbooks/migration-apply.md` (ORQUESTACION_SONNET.md §6.4). Si el modo de permisos de la sesión lo bloquea, queda BLOCKED con el comando exacto y el resto sigue. Datos reales y claves del proyecto hospedado: no se tocan. Otro acceso remoto: push/PR/merge a GitHub y, en OL-S4/OL-50, un *quick tunnel* de Cloudflare (sin cuenta).

### 3.1 Motor por tarea

Asignación por defecto. Sonnet puede moverla para que ningún motor quede ocioso en una ola, sin romper dos reglas: codex corre una tarea a la vez, y nadie revisa su propio diff.

| Motor | Escribe | Revisa |
|---|---|---|
| `codex` (1 a la vez) | OL-S1, OL-S2, OL-10, OL-11, OL-13 / OL-13B, OL-21, OL-22, OL-25, OL-30 (endpoint), OL-52, OL-63, OL-72, OL-83 | Diffs de gemini; diffs de dsh en nivel A |
| `gemini` | OL-15, OL-26, OL-27, OL-30 (UI), OL-31, OL-40, OL-42, OL-43, OL-51, OL-62, OL-70, OL-71, OL-84 (borrador); investigación de versiones/licencias para OL-60 | Diffs de dsh y codex en B/C; capturas |
| `dsh` | OL-S3, OL-S4, OL-S5, OL-12 (`medium`), OL-14, OL-16, OL-17, OL-20, OL-23, OL-24, OL-28, OL-29, OL-32, OL-33, OL-41, OL-50, OL-60, OL-61, OL-64, OL-73, OL-80, OL-81, OL-82; tests que falten en cualquier tarea | Diffs de gemini cuando codex está ocupado (`-Model review`) |
| Sonnet (nivel D) | OL-53, OL-74, OL-84 (final), OL-85, ADR-018 §5, informes de ola | — |

---

## 4. Olas y catálogo de tareas

Notación: **id · nivel · rutas principales · deps · ETA**. El motor de cada tarea está en §3.1. Las olas se encadenan por dependencias, no por calendario: en cuanto una tarea tiene sus deps fusionadas y sus rutas libres, se lanza.

Cada tarea lleva su «hecho cuando» con un comando cuya salida real va en el informe. Los textos que el dueño ve van en español de México, en lenguaje de usuario básico.

### Ola 0 — Spikes (reversibles, sin tocar producción)

Objetivo: convertir en hechos los cinco supuestos de riesgo antes de escribir código de producto. Cada spike deja un informe en `docs/agentic/ol-spikes/<id>.md` con veredicto **SIGUE / PLAN B** y la evidencia. Trabajan en `spikes/operable-local/<id>/` (no se integra a `apps/`).

| id | Nivel | Qué prueba | Hecho cuando |
|---|---|---|---|
| **OL-S1** GoTrue en Windows | B | Compilar `supabase/auth` (tag estable más reciente ≥ 2 semanas) con `GOOS=windows GOARCH=amd64` o usar su release si publica binario Windows; arrancarlo contra PG17 local; correr sus migraciones; hacer signup admin, password grant, refresh, `/user`, logout. | Script `spikes/operable-local/OL-S1/probe.mjs` imprime las 6 respuestas esperadas y `auth.uid()` existe tras las migraciones de GoTrue. **Criterio PLAN B**: no compila, o falla ≥ 1 de las 6 llamadas tras dos intentos (`medium`). |
| **OL-S2** PG17 portable + esquema | B | Descomprimir el zip de PG17 (EDB) en una carpeta temporal, `initdb`, bootstrap de compatibilidad + migraciones de GoTrue (si S1 SIGUE) + las 97 migraciones. | `node spikes/operable-local/OL-S2/apply.mjs` termina con 97/97 aplicadas y `select count(*) from supabase_migrations.schema_migrations` = 97. Lista de objetos `storage.*` y extensiones que hicieron falta. |
| **OL-S3** Apps fuera del repo | B | `pnpm --filter api deploy --prod <tmp>`, `next build` con `output: "standalone"`, `vite build` de KDS; correr los tres desde una carpeta sin el repo, con Node portable. | Los tres responden (`/health`, `/login`, `/`) desde `C:\tmp\ol-s3\` con el repo renombrado temporalmente fuera de PATH; tamaño total medido. |
| **OL-S4** Caddy + túnel rápido | B | Caddy con CA local (sin tocar el almacén de máquina), rutas de §2.1 contra stubs; `cloudflared tunnel --url` (quick tunnel, sin cuenta) hacia `:8444`. | `curl` a `https://localhost:8444/auth/v1/health` y a la URL `trycloudflare.com` devuelven 200; cabecera `CF-Connecting-IP` visible en el stub. |
| **OL-S5** APK en CI | B | Workflow manual `ol-apk-spike.yml`: `expo prebuild -p android` + `./gradlew assembleRelease` con keystore de prueba generado en el job. | El job sube un `.apk` como artefacto; `aapt dump badging` muestra el `applicationId` y `versionCode`. |

Paralelismo: S1, S3, S4 y S5 a la vez; S2 después de S1 (necesita saber si hay esquema `auth` de GoTrue).

**Puerta de la Ola 0**: informes de los 5 spikes en el repo (PR `docs:`) y ADR-018 actualizada con el resultado de OL-S1 (sección «Resultado de spikes»). Si OL-S1 dio PLAN B, se activan OL-13B y OL-16B (abajo) y se cancelan las tareas marcadas `[GoTrue]`.

### Ola 1 — Núcleo del modo local en el API y los clientes

| id | Nivel | Rutas | Deps | ETA | Hecho cuando |
|---|---|---|---|---|---|
| **OL-10** `DEPLOYMENT_MODE` en config | A | `apps/api/src/config.ts`, `config.test.ts` | S2 | 30 | Unit: `hosted` idéntico a hoy (tests existentes sin cambios); `local` acepta `https://localhost:8444/`, exige `DATABASE_CA_CERT_PATH` y host esperado; rechaza `http://`. |
| **OL-11** Conexión a Postgres local | A | `apps/api/src/database.ts`, `database.test.ts` | OL-10 | 30 | Unit: en `local` verify-full contra la CA local con `servername=localhost`; en `hosted` sin cambios; sin rama que desactive TLS. |
| **OL-12** Bootstrap de compatibilidad | A | `infra/local/sql/00-bootstrap.sql`, `infra/local/sql/01-storage-shim.sql` | S1, S2 | 25 | `node infra/local/sql/verify.mjs` (nuevo) sobre PG17 vacío: bootstrap + migraciones = 97/97; idempotente (correrlo dos veces no falla). Roles con `NOLOGIN` salvo `sr_api` y `supabase_auth_admin`. |
| **OL-13** Adaptador de altas sin correo `[GoTrue]` | A | `apps/api/src/auth/local-onboarding-auth.ts` (+test) | OL-10 | 30 | Implementa `SystemOnboardingAuthPort` con la API admin de GoTrue: `inviteUser` crea el usuario con contraseña temporal y `must_change_password` en metadata; nunca envía correo. Unit con fetch simulado + prueba contra GoTrue real del spike. |
| **OL-13B** `local-auth` (solo si PLAN B) | A | `apps/api/src/local-auth/**` | OL-10 | 3×30 | Partido en 3: tokens (emitir/rotar/revocar), endpoints compatibles GoTrue, admin. Doble revisión + prueba adversarial de reuso de refresh token. |
| **OL-14** Imágenes en disco | B | `apps/api/src/catalog-image-storage-fs.ts` (+test), selección en el proveedor existente | OL-10 | 30 | Mismo puerto que `catalog-image-storage.ts`; escribe en `data\storage\catalog-images\<restaurantId>\…`, rechaza `..` y tipos no permitidos (mismas reglas de ADR-011); test de path traversal. |
| **OL-15** Orígenes en web y KDS | C | `apps/web/src/env.ts`, `apps/kds/src/config.ts` (+tests) | — | 20 | Aceptan `https://localhost:<puerto>` y orígenes de túnel; KDS lee su config de `/config.json` servido junto al bundle (no al compilar), con fallback a `VITE_*`. |
| **OL-16** Proxy confiable y CORS | B | `apps/api/src/main.ts`, módulo de rate limit existente | OL-10 | 25 | `trust proxy` = 1 salto en `local`; IP real de `CF-Connecting-IP` solo cuando la conexión viene de loopback; CORS con la lista de `install.json`. Contract test con cabecera falsa desde fuera → ignorada. |
| **OL-17** Cableado Ola 1 | B | `apps/api/src/app.module.ts` | OL-13/14/16 | 15 | Proveedores elegidos por `DEPLOYMENT_MODE`; `pnpm --filter api test` y `typecheck` verdes. |

### Ola 2 — Supervisor `apps/local-host` y arranque con un clic

Paquete nuevo `apps/local-host` (TypeScript, Node puro, sin dependencias nativas). Cada módulo es una tarea:

| id | Nivel | Rutas | Deps | ETA | Hecho cuando |
|---|---|---|---|---|---|
| **OL-20** Esqueleto + `install.json` + DPAPI | B | `apps/local-host/{package.json,src/config.ts,src/secrets.ts}` | S3 | 30 | Lee/escribe `install.json` validado; `secrets.ts` cifra/descifra con DPAPI vía `powershell -NoProfile` (`ProtectedData`, CurrentUser); test que verifica que el archivo no contiene el secreto en claro. |
| **OL-21** Primer arranque (`init`) | A | `apps/local-host/src/init.ts` | OL-12, OL-20 | 30 | Genera CA + certificados, secretos, `initdb`, `pg_hba` solo loopback con scram, bootstrap, migraciones de GoTrue y de la app, `install.json`. Idempotente; si se interrumpe a la mitad, el siguiente arranque termina o reinicia limpio. |
| **OL-22** Runner de migraciones | A | `apps/local-host/src/migrate.ts` | OL-12 | 30 | Aplica en orden las pendientes en una transacción cada una, registra checksum; si un archivo aplicado cambió, **se detiene** (nunca re-aplica); respaldo previo obligatorio (llama a OL-25). Test con base temporal: 0 → N, N → N (no-op), checksum alterado → error claro. |
| **OL-23** Procesos y salud | B | `apps/local-host/src/processes.ts`, `health.ts` | OL-20 | 30 | Orden: Postgres → GoTrue → API → web → KDS → Caddy → cloudflared (si configurado). Espera salud de cada uno; reinicio con backoff (1s, 5s, 30s, máx 5/10 min); parada ordenada inversa; logs rotados (10 MB × 5) en `data\logs`. |
| **OL-24** Caddyfile generado | B | `apps/local-host/src/caddy.ts`, plantilla | OL-21 | 20 | Genera el Caddyfile de §2.1 desde `install.json`; test de snapshot; `caddy validate` pasa en el spike. |
| **OL-25** Respaldos | A | `apps/local-host/src/backup.ts` | OL-23 | 30 | `pg_dump -Fc` diario a la hora configurada + antes de migrar; rotación 14 diarios + 8 semanales; copia a carpeta externa (USB/OneDrive) si existe; `restore` a base temporal y verificación de conteos antes de declarar el respaldo válido. |
| **OL-26** Página `/estado` | C | `apps/local-host/src/status-page/**` | OL-23 | 30 | `127.0.0.1:8440/estado`: semáforo por servicio, último respaldo, espacio en disco, QR de emparejamiento, enlace al APK, botón «Reiniciar servicios». Sin jerga técnica. Desktop + 390×844 verificado. |
| **OL-27** Archivos `.bat` | C | `infra/local/bat/*.bat` | OL-23 | 20 | Iniciar, Detener, Respaldar, Restaurar (elige de una lista numerada), Estado, Restablecer-Acceso (envuelve `tools/local-admin-recovery.mjs`), Diagnóstico (zip de logs sin secretos). Cada uno con mensajes en español y `pause` al final si hubo error. |
| **OL-28** Arranque automático y energía | B | `apps/local-host/src/autostart.ts` | OL-27 | 20 | Acceso directo en `shell:startup`; `powercfg` para no suspender en corriente; desactivable desde `/estado`. Sin tareas de sistema que pidan administrador. |
| **OL-29** Cableado Ola 2 | B | `apps/local-host/src/index.ts`, `package.json` raíz | OL-21…28 | 15 | `node apps/local-host/dist/index.js start` levanta todo en una carpeta de prueba; `stop` lo baja; `pnpm --filter local-host test` verde. |

### Ola 3 — Primer uso y cuentas (sin consola)

| id | Nivel | Rutas | Deps | ETA | Hecho cuando |
|---|---|---|---|---|---|
| **OL-30** Asistente `/bienvenida` | B (UI C, endpoint A) | `apps/api/src/local-setup.controller.ts` (+test), `apps/web/src/app/bienvenida/**` | OL-13, OL-17 | 2×30 | Solo si no existe restaurante y la petición es loopback sin cabeceras de túnel. Crea dueño (correo + contraseña), restaurante, sucursal, zona horaria, moneda MXN, usando `provision_system_restaurant`. Segundo intento → 409. E2E Playwright del asistente. |
| **OL-31** Personal | B (UI C) | `apps/web/src/app/(backoffice)/personal/**`, endpoints admin existentes o nuevos en `apps/api` | OL-13 | 2×30 | Dueño crea empleado con rol y contraseña inicial, desactiva, restablece contraseña. Cambio de contraseña obligatorio al primer login. Pruebas de autorización (un mesero no puede crear usuarios). |
| **OL-32** Menú de ejemplo opcional | C | `apps/local-host/src/sample-menu.ts` | OL-30 | 20 | Casilla en el asistente: carga 3 categorías y 10 productos de ejemplo vía API (no SQL directo); se pueden borrar. |
| **OL-33** Cambio de contraseña al primer ingreso | B | `apps/web/src/app/login/**`, `apps/kds/src/App.tsx`, mobile login | OL-31 | 30 | Si `must_change_password`, el cliente obliga a cambiarla antes de operar; test por cliente. |

### Ola 4 — Mobile para los dueños

| id | Nivel | Rutas | Deps | ETA | Hecho cuando |
|---|---|---|---|---|---|
| **OL-40** Emparejamiento por QR | B | `apps/mobile/src/config.ts`, `apps/mobile/src/pairing/**` (+tests) | OL-15 | 2×30 | Config en tiempo de ejecución desde SecureStore con fallback a `EXPO_PUBLIC_*`. Pantalla «Conectar con mi restaurante»: escanear QR (expo-camera) o escribir la dirección. QR = JSON `{v:1, api, key, name}` firmado con HMAC del secreto de instalación para detectar QR falsos. «Desconectar» borra sesión y outbox solo si está vacío (si no, avisa). |
| **OL-41** APK firmado en CI | B | `.github/workflows/mobile-apk.yml` | S5, OL-40 | 30 | En tag `v*` y manual: prebuild + gradle release con keystore desde secretos de GitHub (`ANDROID_KEYSTORE_B64`, etc.); `versionCode` desde el número de build. Sin secreto → el job falla con mensaje claro (no firma con debug). |
| **OL-42** Distribución del APK | C | `apps/local-host/src/status-page/**` | OL-26, OL-41 | 20 | El APK viaja en el paquete; `/estado` y la URL `app.<dominio>/descargar` lo sirven con instrucciones «permitir instalar apps de esta fuente». |
| **OL-43** iPhone por PWA | C | `apps/web/public/manifest.webmanifest`, íconos, `apps/web/src/app/layout.tsx` | OL-15 | 20 | Lighthouse PWA instalable; instrucciones «Agregar a pantalla de inicio» en `/estado`. |

### Ola 5 — Acceso remoto (túnel)

| id | Nivel | Rutas | Deps | ETA | Hecho cuando |
|---|---|---|---|---|---|
| **OL-50** cloudflared en el supervisor | B | `apps/local-host/src/tunnel.ts` | OL-23 | 30 | Si hay token en `secrets.dat`, corre `cloudflared tunnel run --token`; estado del túnel en `/estado`; sin token, nada se publica. |
| **OL-51** `Configurar-Acceso-Remoto.bat` | B | `infra/local/bat/Configurar-Acceso-Remoto.bat`, `apps/local-host/src/configure-remote.ts` | OL-50 | 30 | El técnico pega el token y los 3 hostnames; se guardan cifrados; `install.json` agrega los orígenes (CORS, QR). Valida que el túnel responda antes de guardar. |
| **OL-52** Endurecimiento de exposición | A | `apps/api` (rate limit, cabeceras), Caddyfile | OL-16, OL-50 | 30 | Prueba adversarial: fuerza bruta de login por el túnel bloqueada; `/bienvenida`, `/estado`, admin de GoTrue y `:8440` inaccesibles desde el hostname público (devuelven 404); cabeceras de seguridad (HSTS en hostnames públicos, `X-Frame-Options`, CSP existente). |
| **OL-53** Runbook del técnico | D | `docs/runbooks/acceso-remoto-cloudflare.md` | OL-51 | orquestador | Paso a paso con la cuenta de Cloudflare del restaurante (cuenta gratuita, dominio, crear túnel, copiar token) + alternativa Tailscale Funnel. |

### Ola 6 — Empaquetado, instalador y actualizaciones

| id | Nivel | Rutas | Deps | ETA | Hecho cuando |
|---|---|---|---|---|---|
| **OL-60** Lock de terceros | B | `tools/release/third-party.lock.json`, `tools/release/fetch-runtime.mjs` | S1–S4 | 30 | Versiones exactas + SHA-256 de Node, PG17, GoTrue, Caddy, cloudflared; el script descarga, verifica hash y aborta si no coincide. Licencias añadidas a la auditoría existente. |
| **OL-61** Bundle | B | `tools/release/bundle.mjs` | OL-29, OL-60 | 30 | Produce `dist-release/superRestaurant-<ver>/` con la estructura de §2.2; sin `node_modules` de desarrollo, sin `.env`, sin fuentes de tests; inventario con hashes. |
| **OL-62** Instalador Inno Setup | B | `infra/installer/superRestaurant.iss` | OL-61 | 30 | Instala por usuario en `C:\superRestaurant` (sin admin si es posible), accesos directos, desinstalar conserva `data\`. Compila en CI. |
| **OL-63** Actualizador | A | `apps/local-host/src/update.ts` | OL-22, OL-25 | 2×30 | Respaldo → parar → nueva `app\<ver>` → junction → migrar → salud → si algo falla, junction a la anterior + restaurar respaldo si se migró. Prueba: actualización buena, migración que falla, salud que falla; datos intactos en los tres. |
| **OL-64** Release en CI | B | `.github/workflows/release.yml` | OL-41, OL-62 | 30 | En tag `v*`: build, bundle, APK, `setup.exe`, checksums, release en GitHub como borrador. |

### Ola 7 — Lista para hosting

| id | Nivel | Rutas | Deps | ETA | Hecho cuando |
|---|---|---|---|---|---|
| **OL-70** Imágenes Docker | B | `infra/docker/{api,web,kds}.Dockerfile` | OL-17 | 30 | Multi-stage, usuario no root, `HEALTHCHECK`; tamaño medido. |
| **OL-71** Compose selfhost | B | `infra/docker/compose.yml`, `infra/docker/Caddyfile` | OL-12, OL-70 | 30 | `docker compose up` levanta postgres+gotrue+api+web+kds+caddy; init aplica bootstrap y migraciones con el mismo runner (OL-22). |
| **OL-72** Exportar a hosting | A | `tools/release/export-to-hosted.mjs`, runbook | OL-25 | 30 | Toma un respaldo local y lo restaura en una base destino (compose o Supabase nuevo) incluyendo `auth.users` con hashes; verificación de conteos por tabla; nunca escribe si el destino no está vacío. |
| **OL-73** Smoke de compose en CI | B | `.github/workflows/ci.yml` (job nuevo) | OL-71 | 30 | Job que levanta el compose y corre login + crear orden + cobrar en efectivo con Playwright. |
| **OL-74** Matriz de entornos | D | `docs/architecture/entornos.md` | OL-10 | orquestador | Tabla de §2.4 completa con cada variable, quién la genera y dónde vive. |

### Ola 8 — Verificación de punta a punta y documentación

| id | Nivel | Rutas | Deps | ETA | Hecho cuando |
|---|---|---|---|---|---|
| **OL-80** Instalación limpia | B | `tools/release/sandbox-install.wsb`, script | OL-64 | 30 | En Windows Sandbox: `setup.exe` silencioso, primer arranque < 90 s, `/estado` todo verde. Evidencia: log + tiempos. Si Windows Sandbox no está disponible en la máquina, se usa el runner `windows-latest` de CI con la misma prueba. |
| **OL-81** Día completo sobre el paquete | B | `apps/web/e2e/operable-local.spec.ts` | OL-80 | 2×30 | Playwright contra la instalación: bienvenida → menú → personal → D1–D7, T1–T4 → corte de caja; desktop y 390×844; consola limpia. |
| **OL-82** Mobile por el túnel | B | `apps/mobile/harness/**` | OL-40, OL-51 | 30 | Emulador Android con el APK, emparejado por URL de quick tunnel: login, pedido, modo avión → 3 operaciones encoladas → reconexión → sincronizadas sin duplicados. |
| **OL-83** Resiliencia | A | `tools/release/chaos.mjs` | OL-80 | 30 | Matar Postgres (`taskkill /F`), matar el API, cortar el proceso del supervisor en medio de una migración, reiniciar; simulacro de restauración. En todos: cero operaciones confirmadas perdidas, vuelve solo. |
| **OL-84** Guías | D | `docs/guias/dueño.md` (1 página), `docs/runbooks/tecnico-instalacion.md` | OL-81 | orquestador | Escritas contra capturas del paquete real (las capturas las describe un subagente; el orquestador no las lee). |
| **OL-85** Cierre Día operable | D | `TODO.md` | OL-81 | orquestador | Los ítems de Día operable en REVIEW pasan a DONE con la evidencia de OL-81, citando archivo de evidencia. |

---

## 5. Grafo de dependencias (camino crítico)

```
S1 ─┬─ S2 ── OL-12 ── OL-21 ── OL-29 ── OL-61 ── OL-62 ── OL-64 ── OL-80 ── OL-81 ── OL-85
    │                   │        ▲
    └─ OL-13 ─ OL-17 ── OL-30    │
S2 ── OL-10 ── OL-11            OL-23 ── OL-25 ── OL-63
S3 ── OL-20 ──────────────────── OL-23
S5 ── OL-41 ── OL-64
OL-15 ── OL-40 ── OL-82
OL-50 ── OL-51 ── OL-52
OL-17 ── OL-70 ── OL-71 ── OL-73
```

Camino crítico estimado: Ola 0 → OL-10/12 → OL-21 → OL-29 → OL-61/62/64 → OL-80/81. Ola 4 (mobile), Ola 5 (túnel) y Ola 7 (hosting) corren en paralelo con Ola 2/3 en cuanto sus deps están fusionadas.

---

## 6. Lo que solo puede hacer un humano (lote H; nunca bloquea el plan)

El orquestador sigue con todo lo demás y deja estos puntos en «Decisiones pendientes» del smoke y en `DECISIONS_PENDING.md`:

| id | Qué | Cuándo hace falta | Mientras tanto |
|---|---|---|---|
| H1 | Aceptar ADR-018 (o pedir cambios). | Antes de integrar la Ola 1. | Ola 0 corre igual. Si no hay respuesta al terminar la Ola 0, se toman los defaults del ADR y se registra. |
| H2 | Cuenta de Cloudflare + dominio + crear túnel y guardar el token en la PC del restaurante. | Para S5 físico. | OL-82 usa quick tunnel (sin cuenta). |
| H3 | Qué teléfonos tienen los dueños (Android / iPhone). | Prioriza Ola 4. | Se hacen ambos (APK + PWA). |
| H4 | Secretos de firma Android en GitHub (`ANDROID_KEYSTORE_B64`, contraseñas). Los genera Emmanuel con el comando del runbook; el agente nunca ve sus valores. | OL-41 en release. | El job de spike firma con un keystore de prueba efímero. |
| H5 | Prueba física: instalar en la PC real del restaurante y en los teléfonos de los dueños. | Cierre de S5/S10. | OL-80/82 cubren lo automatizable. |
| H6 | Firma de código del instalador (certificado). | Fuera de alcance. | Aviso de SmartScreen documentado en la guía. |

---

## 7. Fuera de alcance (futuras actualizaciones)

Modo LAN sin internet entre dispositivos (ADR propia), iOS nativo, firma de código, integraciones de pago con terminal, CFDI/PAC, correo transaccional, notificaciones push, impresión por red desde mobile, multi-PC/alta disponibilidad, actualizaciones automáticas silenciosas (la primera entrega actualiza con `setup.exe`), CRM y consentimientos (PR #197 y tareas `crm-*` quedan aparcadas tal como están).

---

## 8. Riesgos

| Riesgo | Impacto | Mitigación |
|---|---|---|
| GoTrue no compila o no corre bien en Windows | Alto | Spike OL-S1 con criterio fijo; plan B `local-auth` ya partido en tareas. |
| Antivirus / SmartScreen bloquean binarios portables | Medio | Hashes verificados, carpeta por usuario, guía con capturas; firma de código en el futuro. |
| PC de restaurante apagada o suspendida | Alto | `powercfg`, arranque con la sesión, aviso en `/estado` si el último respaldo tiene > 26 h. |
| Disco lleno | Medio | Rotación de logs y respaldos; alerta en `/estado` < 5 GB. |
| Caída de internet | Medio | La PC opera en local; mobile encola; KDS en la misma PC. Documentado para el dueño. |
| Exposición pública por el túnel | Alto | OL-52 con prueba adversarial; solo 3 hostnames; admin y setup solo loopback. |
| DeepSeek afirma cosas falsas | Medio | «Hecho cuando» con comando y salida real; revisión cruzada por otra familia; CI como barrera objetiva. |
| Desvío de `hosted` al tocar config/DB | Alto | OL-10/11 nivel A con test de regresión de `hosted` sin cambios. |
