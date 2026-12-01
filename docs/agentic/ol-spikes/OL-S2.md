SIGUE

# Spike OL-S2 — PostgreSQL 17 portable + bootstrap + 97 migraciones

- **Fecha:** 2026-12-01
- **Veredicto:** `SIGUE` — PostgreSQL 17.12 portable (zip EDB, sin instalador ni permisos de administrador) inicializa con `initdb` (`scram-sha-256`, `UTF8`, `locale=C`), aplica el bootstrap idempotente de compatibilidad Supabase y el shim `storage.*`, ejecuta las **97/97 migraciones** de `supabase/migrations/` en transacciones atómicas registradas en `supabase_migrations.schema_migrations`, confirma segunda corrida no-op sin errores y pasa **61/61** pruebas de invariantes post-migración (`supabase/tests/*.sql`).

## Versiones y artefactos

- **PostgreSQL:** `postgres (PostgreSQL) 17.12` / `psql (PostgreSQL) 17.12` (EDB binaries zip, pre-cacheado en `C:/tmp/ol-spikes/_cache/pgx/pgsql/` y copiado a `C:/tmp/ol-spikes/OL-S2/pgsql/`).
  - **SHA-256 del zip EDB (provisto por orquestador, sandbox sin red):** `a2cd8a774389347b70be7748ac4a37ef43cb6ee539c5fc3e85ae264b15e4a04c`
- **Node.js:** `v24.19.0` portable (`C:/Users/Emmanuel G/AppData/Local/Programs/node24/node.exe`), sin dependencias externas (invoca `initdb.exe`, `pg_ctl.exe` y `psql.exe` por `child_process`).
- **Auth shim:** El informe de OL-S1 aún no existe; se usó el shim de CI (`auth.users`, `auth.uid()`) en `00-bootstrap.sql`. La integración de GoTrue (propietario de `auth.users`) queda para OL-S1.

## Tamaños medidos

| Artefacto | Tamaño | Notas |
|---|---|---|
| `C:/tmp/ol-spikes/OL-S2/pgsql` (zip EDB completo) | **961.01 MB** (1,007,692,169 B) | Incluye `pgAdmin 4`, `StackBuilder`, `doc`, `include` |
| `pgsql/{bin,lib,share}` (runtime mínimo servidor) | **136.64 MB** (143,281,796 B) | Suficiente para empaquetar en `setup.exe` |
| `C:/tmp/ol-spikes/OL-S2/pgdata` (tras 97 migraciones) | **70.31 MB** (73,728,579 B) | Cluster `UTF8`/`C` + 97 migraciones y `schema_migrations` |

## Archivos creados

- `spikes/operable-local/OL-S2/00-bootstrap.sql`: roles idempotentes (`anon`, `authenticated`, `service_role`, `authenticator` con `NOLOGIN`; `supabase_auth_admin` y `sr_api` con `LOGIN`), esquema `auth` (`auth.users`, `auth.uid()`), esquema `supabase_migrations` (`supabase_migrations.schema_migrations(version, statements, name)`).
- `spikes/operable-local/OL-S2/01-storage-shim.sql`: esquema `storage`, `storage.buckets`, `storage.objects` con RLS habilitado.
- `spikes/operable-local/OL-S2/apply.mjs`: ejecuta `initdb` con `--pwfile` aleatorio temporal, levanta PG en `127.0.0.1` en puerto libre `54322–54340`, aplica bootstrap (×2 para verificar idempotencia), aplica las 97 migraciones en orden lexicográfico (cada una en su transacción junto con el `INSERT` en `schema_migrations`), corre segunda pasada no-op, audita extensiones y objetos `storage.*`, opcionalmente corre `supabase/tests/*.sql` (`--run-tests`) y detiene Postgres al final.

## Comandos ejecutados y salida real

### 1. Corrida principal («Hecho cuando»)

```powershell
& "C:\Users\Emmanuel G\AppData\Local\Programs\node24\node.exe" spikes/operable-local/OL-S2/apply.mjs
```

```text
PostgreSQL: postgres (PostgreSQL) 17.12 (127.0.0.1:54322)
Auth shim: CI shim (auth.users + auth.uid()); GoTrue deferred to OL-S1
Primera corrida: 97/97 aplicadas (19306 ms)
Conteo schema_migrations: 97/97
Segunda corrida: 0 aplicadas, 97 omitidas (no-op, 126 ms), conteo=97
Extensiones instaladas (pg_extension): plpgsql (1.0)
Extensiones probe disponibles en zip EDB: pgcrypto@1.3, uuid-ossp@1.1, pg_trgm@1.6, pg_stat_statements@1.11
Extensiones probe ausentes en zip EDB: pgsodium, pgjwt, pg_net
Extensiones faltantes requeridas por migraciones: ninguna (0/97 migraciones ejecutan CREATE EXTENSION)
Objetos storage.*:
  - bucket:catalog-images (public=true, limit=2097152)
  - policy:storage.objects.catalog_images_public_read (SELECT)
  - table:storage.buckets
  - table:storage.objects
Tiempos: initdb=11771ms start=463ms bootstrap=860ms mig1=19306ms mig2=126ms total=34537ms
Postgres detenido correctamente.
```

### 2. Pruebas SQL (`supabase/tests/*.sql`)

```powershell
& "C:\Users\Emmanuel G\AppData\Local\Programs\node24\node.exe" spikes/operable-local/OL-S2/apply.mjs --run-tests
```

```text
Primera corrida: 97/97 aplicadas (20647 ms)
Conteo schema_migrations: 97/97
Segunda corrida: 0 aplicadas, 97 omitidas (no-op, 132 ms), conteo=97
SQL tests (post-migration invariants): 61/61 passed, 0 failed (32 mid-migration catalog audits skipped; total files=93)
Postgres detenido correctamente.
```

*(Los 32 archivos omitidos son auditorías puntuales de catálogo/invariantes que `.github/workflows/ci.yml` ejecuta a mitad de migración antes de que migraciones posteriores modifiquen esos objetos.)*

## Hallazgos y sorpresas

1. **Extensiones faltantes: ninguna.** Ninguna de las 97 migraciones ejecuta `CREATE EXTENSION` (usan `pg_catalog.gen_random_uuid()`, nativo desde PG13, y `plpgsql`). El zip EDB sí incluye `pgcrypto@1.3`, `uuid-ossp@1.1`, `pg_trgm@1.6` y `pg_stat_statements@1.11`; no incluye `pgsodium`, `pgjwt` ni `pg_net` (ninguna usada por el esquema).
2. **Objetos `storage.*`:** Solo `20261004000100_catalog_images.sql` usa `storage.*`. Con `01-storage-shim.sql` crea el bucket `catalog-images` (`public=true`, `file_size_limit=2097152`) y la política `storage.objects.catalog_images_public_read (SELECT)`, y pasan incluso las aserciones de Storage en `catalog_images_invariants.sql`.
3. **Transacciones dentro de migraciones:** 96/97 archivos tienen `BEGIN; ... COMMIT;` explícito (solo `20261120000200_capture_selection_plan_probe_v2.sql` no lo trae). El runner de producción (OL-22) debe retirar el `begin;`/`commit;` externo para registrar el `INSERT` en `schema_migrations` en la misma transacción atómica.
4. **BOM UTF-8 en SQL:** `supabase/tests/inventory_ledger_invariants.sql` empieza con BOM (`\uFEFF`), lo que falla si se antepone `BEGIN;\n`. El runner debe limpiar BOM inicial al leer archivos SQL.
5. **Windows `pg_ctl start` y pipes heredados:** En Windows, `spawnSync("pg_ctl", [..., "start"])` con `stdio: "pipe"` se cuelga indefinidamente porque `postgres.exe` hereda los handles de stdout/stderr. Es obligatorio usar `stdio: "ignore"` (igual que `apps/api/src/operations/local-postgres.ts`).
6. **Recorte de empaquetado:** Excluir `pgAdmin 4`, `StackBuilder`, `doc` e `include` reduce el zip EDB de **961 MB** a **136.6 MB**.
