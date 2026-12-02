# OL-12e — hecha

Cambios: Se dividió el bootstrap local `infra/local/sql/00-bootstrap.sql` en dos fases idempotentes compatibles con GoTrue (según `docs/agentic/ol-spikes/OL-S1.md`):
- `infra/local/sql/00a-pre-gotrue.sql`: crea/normaliza los 6 roles (`anon`, `authenticated`, `service_role`, `authenticator` con `NOLOGIN`; `sr_api` con `LOGIN NOCREATEROLE`; `supabase_auth_admin` con `LOGIN CREATEROLE` temporal), crea y asigna propietario del esquema `auth` a `supabase_auth_admin`, fija `ALTER ROLE supabase_auth_admin SET search_path = auth, public`, y valida invariantes pre-GoTrue. No crea `auth.users` ni `auth.uid()`/`auth.role()`/`auth.jwt()`.
- `infra/local/sql/00b-post-gotrue.sql`: exige que `auth.users` exista (falla rápido si GoTrue aún no migró, sin recrear `auth.users`), revoca `CREATEROLE` a `supabase_auth_admin` (`NOCREATEROLE`) y normaliza todos los roles, crea `auth.uid()`, `auth.role()` y `auth.jwt()` únicamente si GoTrue no los creó (`to_regprocedure(...) IS NULL`), asegura grants y `supabase_migrations.schema_migrations`, y aplica guarda final de mínimo privilegio.
- `infra/local/sql/01-storage-shim.sql`: conservado sin cambios.
- `infra/local/sql/verify.mjs` y `infra/local/sql/verify.test.mjs`: actualizados para validar la secuencia `00a-pre-gotrue.sql` → migración GoTrue (simulada como `supabase_auth_admin` si `auth.users` no existe, o real con `SKIP_GOTRUE_SIMULATION=1`) → `00b-post-gotrue.sql` → `01-storage-shim.sql` → migraciones de `supabase/migrations`, más idempotencia y preservación de objetos de GoTrue.
- `infra/local/sql/00-bootstrap.sql`: eliminado con `git rm` tras confirmar con `git grep` que ninguna otra app, script o workflow de CI (`.github/workflows`) lo referencia (solo quedan menciones históricas en `.agents/reports/OL-12.md`, `docs/agentic/ol-spikes/OL-S2.md`, `docs/plans/operable-local/PLAN.md` y el spike independiente `spikes/operable-local/OL-S2/apply.mjs`).

Archivos:
- `infra/local/sql/00a-pre-gotrue.sql` (nuevo)
- `infra/local/sql/00b-post-gotrue.sql` (nuevo)
- `infra/local/sql/00-bootstrap.sql` (eliminado con `git rm`)
- `infra/local/sql/verify.mjs` (modificado)
- `infra/local/sql/verify.test.mjs` (nuevo)
- `.agents/reports/OL-12e.md` (nuevo)

Verificación:
1. `node --check infra/local/sql/verify.mjs` → OK.
2. `node --test infra/local/sql/verify.test.mjs` contra PostgreSQL 17.12 local (`C:\tmp\ol-spikes\_cache\pgx\pgsql\bin`) → 7/7 pruebas pasan (contrato estático, `00a` aislado, fallo rápido de `00b` sin `auth.users`, preservación de `auth.users`/`auth.uid()`/`auth.role()`/`auth.jwt()` creados por GoTrue, y `runVerify` completo 97/97 + re-ejecución no-op idempotente).
3. Verificación end-to-end adicional con binario real de GoTrue v2.198.0 (`C:\tmp\ol-spikes\_cache\auth.exe`): `00a-pre-gotrue.sql` → auto-migración real de `auth.exe` → `node infra/local/sql/verify.mjs` con `SKIP_GOTRUE_SIMULATION=1` (1.ª corrida 97/97 aplicadas, 2.ª corrida 0/97 no-op).

Salida real:
```text
# tests 7
# suites 2
# pass 7
# fail 0
# skipped 0

OL-12e verify (127.0.0.1:54337/superrestaurant, gotrue=existing): 97/97 aplicadas, 0 omitidas; schema_migrations=97/97 (16745 ms)
OL-12e verify (127.0.0.1:54337/superrestaurant, gotrue=existing): 0/97 aplicadas, 97 omitidas (no-op); schema_migrations=97/97 (920 ms)
```

Riesgos/pendientes: Ninguno en el alcance. `.github/workflows` no tenía referencias a `00-bootstrap.sql` y no fue modificado. No quedaron procesos de PostgreSQL/GoTrue ni directorios temporales residuales.

Notas: Commit realizado en el worktree `.harness/worktrees/OL-12e` (rama `harness/OL-12e`).
