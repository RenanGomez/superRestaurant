# Compose selfhost (OL-71)

Topología Docker de `superRestaurant` para correr el POS fuera de Supabase Cloud:
PostgreSQL 17, GoTrue (Supabase Auth), `apps/api`, `apps/web`, `apps/kds` y Caddy
como gateway TLS. Es la base de OL-73 (smoke de compose en CI).

## Servicios

| Servicio | Imagen / build | Rol |
|---|---|---|
| `certs` | `node:24-slim` + `certs/generate-certs.mjs` | Genera CA, certificado de `postgres` y del gateway en el volumen `certs`. |
| `postgres` | `postgres:17-bookworm` | Base `superrestaurant` con TLS (`ssl=on`) y `scram-sha-256`. |
| `gotrue` | `supabase/gotrue:v2.198.0` | Auth; auto-migra el esquema `auth` al arrancar. |
| `init` | `init.Dockerfile` | Aplica bootstrap SQL, espera a GoTrue, aplica migraciones y escribe `/config.json` de KDS. Un solo uso. |
| `api` | `infra/docker/api.Dockerfile` | API NestJS; conecta como `app_api` con `sslmode=verify-full`. |
| `web` | `infra/docker/web.Dockerfile` | Next.js server-side. |
| `kds` | `infra/docker/kds.Dockerfile` | SPA Vite servida por nginx no root. |
| `caddy` | `caddy:2.11.9` | Gateway HTTPS: web, API, Auth, KDS y storage público. |

## Arranque

1. Copia y completa secretos (nunca los versiones):

   ```bash
   cp infra/docker/.env.example infra/docker/.env
   ```

2. Levanta el stack:

   ```bash
   docker compose --env-file infra/docker/.env -f infra/docker/compose.yml up -d
   docker compose --env-file infra/docker/.env -f infra/docker/compose.yml ps
   ```

3. Confía en la CA del gateway en el equipo que abre el navegador. La CA está en
   el volumen `certs` (archivo `root.crt`). Extráela, por ejemplo:

   ```bash
   docker run --rm -v superrestaurant_certs:/certs -v "$PWD":/out alpine \
     cp /certs/root.crt /out/root.crt
   ```

   Instala `root.crt` como autoridad de confianza del sistema/navegador. Sin ese
   paso el navegador mostrará advertencia TLS (Caddy usa un certificado propio,
   no Let's Encrypt).

4. Abre `https://superrestaurant.localhost:8443/`. Los navegadores resuelven
   `*.localhost` a loopback; por eso el host público por defecto es
   `superrestaurant.localhost`. Si usas otro `SR_HOST`, añade su resolución
   (DNS o `hosts`) y vuelve a crear el volumen `certs` si cambiaste el nombre.

## Orden de arranque e `init`

`init` es el único servicio que muta el esquema. Su secuencia es:

1. Espera a PostgreSQL.
2. Aplica `infra/local/sql/00a-pre-gotrue.sql` (roles, esquema `auth` y
   `CREATEROLE` temporal de `supabase_auth_admin`).
3. Asigna contraseñas a `sr_api` y `supabase_auth_admin`
   (`10-passwords.sql`; las contraseñas viajan por variables de entorno y
   `\getenv` de psql, no por argv). Los SQL propios de `init` viven en
   `/app/init-sql` (`INIT_SQL_DIR`); `/bootstrap` (`BOOTSTRAP_DIR`) solo
   contiene `00a`, `00b` y `01` montados desde `infra/local/sql`.
4. Espera `GET http://gotrue:9999/health` → 200. GoTrue puede reiniciarse hasta
   que el paso 2 exista; el `restart` del servicio lo recupera.
5. Aplica `00b-post-gotrue.sql` (quita `CREATEROLE`) y `01-storage-shim.sql`.
6. Escribe un respaldo `pg_dump -Fc` en el volumen `backups` y ejecuta
   `runMigrations` de `apps/local-host/src/migrate.ts` (OL-22) sobre las
   migraciones de `supabase/migrations`.
7. Habilita `LOGIN` a `app_api` (`20-app-api-password.sql`).
8. Escribe el `config.json` runtime de KDS en el volumen `kds_config`.

### Nota sobre transacciones en migraciones

El runner de OL-22 rechaza `BEGIN`/`COMMIT` de nivel superior (cada migración se
ejecuta en su propia transacción). Las migraciones actuales del repositorio
envuelven su contenido con `begin; ... commit;`. Para no editar migraciones ya
versionadas, `init` copia cada `.sql` a `/tmp/sr-migrations` quitando solo el
`begin;` inicial y el `commit;` final antes de pasarlo al runner. El checksum que
registra el runner corresponde a esa copia normalizada; es determinista entre
arranques, pero **difiere del checksum de la CLI de Supabase** para los mismos
archivos (no mezclar este historial con `supabase db push`). Cuando el repositorio normalice sus migraciones, este paso puede
eliminarse.

## Rutas del gateway (`Caddyfile`)

| Ruta | Destino |
|---|---|
| `/auth/v1/*` | GoTrue, sin el prefijo `/auth/v1`. |
| `/auth/v1/admin*`, `/auth/v1/invite*`, `/auth/v1/generate_link*` | `403` (nunca se exponen). |
| `/api/*` | API sin quitar el prefijo (la API sirve `/api/v1/*`). |
| `/health`, `/ready` | API. |
| `/kds/` | KDS estático (redirección 308 desde `/kds`). |
| `/config.json`, `/kds/config.json` | Configuración runtime de KDS generada por `init`. |
| `/storage/v1/object/public/*` | Volumen `storage` en solo lectura (no hay servicio Storage en este compose). |
| `/` | Web. |

TLS se termina en Caddy con `/certs/gateway.crt` y `/certs/gateway.key`. El
listener HTTP `:8080` solo responde `/healthz` para el healthcheck interno.

## Variables

Todas las variables están en `.env.example`. Las obligatorias las exige compose
con `${VAR:?}`; no hay valores reales en el repositorio.

| Variable | Uso |
|---|---|
| `SR_HOST` | Host público y SAN del certificado (default `superrestaurant.localhost`). |
| `SR_HTTPS_PORT` | Puerto publicado del gateway (default `8443`). |
| `SR_HTTPS_BIND` | Interfaz donde se publica el gateway (default `127.0.0.1`, solo este equipo). Para otros dispositivos de la LAN usa `0.0.0.0` (o la IP de la LAN) y asegúrate de que `SR_HOST` resuelva a esa IP en cada cliente. |
| `POSTGRES_DB` / `POSTGRES_USER` | Base y superusuario (default `superrestaurant` / `postgres`). |
| `POSTGRES_PASSWORD` | Superusuario PostgreSQL; solo lo usan `postgres` e `init`. |
| `SR_API_PASSWORD` | Rol `sr_api` creado por `00a`; se le asigna contraseña para no dejarlo sin credencial. |
| `APP_API_PASSWORD` | Rol `app_api` que usa `apps/api` (login habilitado tras migrar). |
| `SUPABASE_AUTH_ADMIN_PASSWORD` | Rol `supabase_auth_admin` de GoTrue. |
| `GOTRUE_JWT_SECRET` | Firma JWT de GoTrue (≥ 32 caracteres). |
| `SYNC_CURSOR_SECRET` | Firma de cursores de sincronización que exige `apps/api` al arrancar (≥ 32 caracteres); genera con `openssl rand -hex 32`. |
| `SUPABASE_PUBLISHABLE_KEY` | Clave pública exigida por `apps/api`; formato `sb_publishable_*`. En selfhost GoTrue no la valida. |
| `SUPABASE_SECRET_KEY` | Opcional; sin ella la subida de imágenes responde `unconfigured`. |
| `RECEIPT_COOKIE_SECRET` | Opcional; sin ella no se muestra el recibo. |
| `METRICS_TOKEN` | Opcional; sin él `/metrics` responde 404. |

Las contraseñas dentro de `DATABASE_URL` deben ser URL-safe (sin `@ : / ? # %`),
porque se interpolan en una URI. `init` no imprime secretos.

## Salud y verificación

- `postgres`: `pg_isready`.
- `api`, `web`, `kds`: `HEALTHCHECK` definidos en sus Dockerfiles (OL-70).
- `caddy`: `GET http://127.0.0.1:8080/healthz`.
- `gotrue`: sin healthcheck de compose (la imagen no garantiza `wget`); `init`
  verifica `/health` antes de continuar y `api`/`web` solo arrancan cuando `init`
  termina.

Validación estática del archivo sin daemon Docker:

```bash
docker compose --env-file infra/docker/.env.example -f infra/docker/compose.yml config
```

## Límites conocidos

- **NO VERIFICADO:** los tags `supabase/gotrue:v2.198.0` y `caddy:2.11.9` no se
  comprobaron con `docker manifest inspect`; verifícalos antes del primer `up`.
- **CA:** `root.key` se guarda solo en el volumen `ca_key` (montado únicamente
  en `certs`); el resto de servicios recibe solo `root.crt`.

- **NO VERIFICADO en ejecución:** en la tarea OL-71 el daemon Docker no estaba
  disponible; no se hizo `docker compose up`, no se descargó
  `supabase/gotrue:v2.198.0` ni se probaron los healthchecks en vivo. Solo se
  validó `docker compose config`.
- **Storage:** este compose no incluye el servicio Storage de Supabase. La ruta
  `/storage/v1/object/public/*` sirve un volumen vacío; la subida de imágenes
  requiere `SUPABASE_SECRET_KEY` y un servicio Storage aún no definido.
- **Backups:** `init` hace un `pg_dump` antes de migrar. No hay rotación ni
  respaldo diario programado en este compose (OL-25 cubre el host local, no este
  despliegue).
- **DNS/TLS:** el navegador debe confiar en la CA generada y resolver `SR_HOST`.
  En contenedores, `SR_HOST` se mapea a `host-gateway` para que `apps/api` y
  `apps/web` alcancen el mismo origen HTTPS que el navegador.
