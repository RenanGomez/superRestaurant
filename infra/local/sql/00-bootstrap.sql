-- OL-12: Idempotent Supabase compatibility bootstrap for local/self-hosted PostgreSQL 17.
-- Passwords for LOGIN roles (sr_api, supabase_auth_admin) are intentionally omitted here
-- and must be generated and assigned during installation.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticator') THEN
    CREATE ROLE authenticator NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'supabase_auth_admin') THEN
    CREATE ROLE supabase_auth_admin LOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'sr_api') THEN
    CREATE ROLE sr_api LOGIN;
  END IF;
END
$$;

-- Existing roles must not retain elevated cluster privileges or login access.
DO $$
BEGIN
  ALTER ROLE anon NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  ALTER ROLE authenticated NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  ALTER ROLE service_role NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  ALTER ROLE authenticator NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  ALTER ROLE supabase_auth_admin LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  ALTER ROLE sr_api LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE EXCEPTION 'No se pudieron normalizar los roles del bootstrap: se requieren permisos suficientes (incluido superusuario para roles privilegiados).';
END
$$;

GRANT anon TO authenticator;
GRANT authenticated TO authenticator;
GRANT service_role TO authenticator;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION supabase_auth_admin;

GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role, authenticator;

ALTER ROLE supabase_auth_admin SET search_path = auth, public;

CREATE TABLE IF NOT EXISTS auth.users (
  id uuid PRIMARY KEY,
  email text,
  deleted_at timestamptz,
  raw_user_meta_data jsonb
);

ALTER SCHEMA auth OWNER TO supabase_auth_admin;
ALTER TABLE auth.users OWNER TO supabase_auth_admin;

-- Supabase-compatible auth helpers: read the JWT claims set by PostgREST per request.
CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $f$ SELECT COALESCE(NULLIF(current_setting('request.jwt.claim.sub', true), ''), (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $f$;

CREATE OR REPLACE FUNCTION auth.role()
RETURNS text
LANGUAGE sql
STABLE
AS $f$ SELECT COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'))::text $f$;

CREATE OR REPLACE FUNCTION auth.jwt()
RETURNS jsonb
LANGUAGE sql
STABLE
AS $f$ SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $f$;

GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.role() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.jwt() TO anon, authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS supabase_migrations;

CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (
  version text PRIMARY KEY,
  statements text[],
  name text
);

-- Final guard: no API-facing role may retain elevated cluster privileges. The
-- request-routing roles anon/authenticated/service_role must not be able to log
-- in directly; authenticator may LOGIN but must not be superuser or bypass RLS.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT rolname, rolsuper, rolbypassrls, rolcanlogin
    FROM pg_catalog.pg_roles
    WHERE rolname IN ('anon', 'authenticated', 'service_role', 'authenticator', 'sr_api', 'supabase_auth_admin')
  LOOP
    IF r.rolname IN ('anon', 'authenticated', 'service_role') THEN
      IF r.rolsuper OR r.rolbypassrls OR r.rolcanlogin THEN
        RAISE EXCEPTION 'Rol % conserva privilegios elevados (rolsuper=%, rolbypassrls=%, rolcanlogin=%)',
          r.rolname, r.rolsuper, r.rolbypassrls, r.rolcanlogin;
      END IF;
    ELSE
      IF r.rolsuper OR r.rolbypassrls THEN
        RAISE EXCEPTION 'Rol % conserva privilegios elevados (rolsuper=%, rolbypassrls=%)',
          r.rolname, r.rolsuper, r.rolbypassrls;
      END IF;
    END IF;
  END LOOP;
END
$$;
