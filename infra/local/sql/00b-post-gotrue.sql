-- OL-12e: Phase 2 (post-GoTrue) idempotent hardening and compatibility bootstrap
-- for local/self-hosted PostgreSQL 17.
--
-- Execute ONLY AFTER GoTrue has completed its own migrations (so `auth.users` exists):
--   1. Verifies `auth.users` exists without recreating or altering its structure.
--   2. Downgrades `supabase_auth_admin` to NOCREATEROLE and normalizes all roles.
--   3. Creates fallback `auth.uid()`, `auth.role()`, `auth.jwt()` ONLY if GoTrue did not create them.
--   4. Ensures schema/function grants and `supabase_migrations.schema_migrations` table.
--   5. Enforces final least-privilege guard across all bootstrap roles.

DO $$
BEGIN
  IF to_regclass('auth.users') IS NULL THEN
    RAISE EXCEPTION 'auth.users no existe: ejecute las migraciones de GoTrue entre 00a-pre-gotrue.sql y 00b-post-gotrue.sql.';
  END IF;
END
$$;

-- Hardening: revoke temporary CREATEROLE from `supabase_auth_admin` and normalize all roles.
DO $$
BEGIN
  ALTER ROLE anon NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  ALTER ROLE authenticated NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  ALTER ROLE service_role NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  ALTER ROLE authenticator NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  ALTER ROLE supabase_auth_admin LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  ALTER ROLE sr_api LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE EXCEPTION 'No se pudieron normalizar los roles post-GoTrue: se requieren permisos suficientes (incluido superusuario para roles privilegiados).';
END
$$;

ALTER SCHEMA auth OWNER TO supabase_auth_admin;
ALTER TABLE auth.users OWNER TO supabase_auth_admin;

GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role, authenticator;

-- Supabase-compatible auth helpers: only create if GoTrue did not already create them.
DO $$
BEGIN
  IF to_regprocedure('auth.uid()') IS NULL THEN
    CREATE FUNCTION auth.uid()
    RETURNS uuid
    LANGUAGE sql
    STABLE
    AS $f$ SELECT COALESCE(NULLIF(current_setting('request.jwt.claim.sub', true), ''), (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $f$;
    ALTER FUNCTION auth.uid() OWNER TO supabase_auth_admin;
  END IF;

  IF to_regprocedure('auth.role()') IS NULL THEN
    CREATE FUNCTION auth.role()
    RETURNS text
    LANGUAGE sql
    STABLE
    AS $f$ SELECT COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'))::text $f$;
    ALTER FUNCTION auth.role() OWNER TO supabase_auth_admin;
  END IF;

  IF to_regprocedure('auth.jwt()') IS NULL THEN
    CREATE FUNCTION auth.jwt()
    RETURNS jsonb
    LANGUAGE sql
    STABLE
    AS $f$ SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $f$;
    ALTER FUNCTION auth.jwt() OWNER TO supabase_auth_admin;
  END IF;
END
$$;

GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.role() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.jwt() TO anon, authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS supabase_migrations;

CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (
  version text PRIMARY KEY,
  statements text[],
  name text
);

-- Final guard: no bootstrap role may retain elevated cluster privileges (including CREATEROLE);
-- only `sr_api` and `supabase_auth_admin` may log in.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, rolcanlogin
    FROM pg_catalog.pg_roles
    WHERE rolname IN ('anon', 'authenticated', 'service_role', 'authenticator', 'sr_api', 'supabase_auth_admin')
  LOOP
    IF r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls THEN
      RAISE EXCEPTION 'Rol % conserva privilegios elevados post-GoTrue (rolsuper=%, rolcreatedb=%, rolcreaterole=%, rolreplication=%, rolbypassrls=%)',
        r.rolname, r.rolsuper, r.rolcreatedb, r.rolcreaterole, r.rolreplication, r.rolbypassrls;
    END IF;

    IF r.rolname IN ('anon', 'authenticated', 'service_role', 'authenticator') THEN
      IF r.rolcanlogin THEN
        RAISE EXCEPTION 'Rol % no debe tener LOGIN post-GoTrue (rolcanlogin=%)',
          r.rolname, r.rolcanlogin;
      END IF;
    ELSE
      IF NOT r.rolcanlogin THEN
        RAISE EXCEPTION 'Rol % debe conservar LOGIN post-GoTrue (rolcanlogin=%)',
          r.rolname, r.rolcanlogin;
      END IF;
    END IF;
  END LOOP;
END
$$;
