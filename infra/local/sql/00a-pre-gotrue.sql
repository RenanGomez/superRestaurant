-- OL-12e: Phase 1 (pre-GoTrue) idempotent bootstrap for local/self-hosted PostgreSQL 17.
-- Prepares Supabase-compatible roles, schema `auth` owned by `supabase_auth_admin`,
-- and grants temporary CREATEROLE ONLY to `supabase_auth_admin` so GoTrue can run
-- its own migrations cleanly without any pre-existing `auth.users` or `auth.*` helpers.
--
-- Passwords for LOGIN roles (`sr_api`, `supabase_auth_admin`) are intentionally omitted
-- here and must be generated and assigned during installation.
--
-- Run `00b-post-gotrue.sql` immediately after GoTrue completes its migrations to
-- downgrade `supabase_auth_admin` to NOCREATEROLE and install fallback helpers/grants.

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
    CREATE ROLE supabase_auth_admin LOGIN NOINHERIT CREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'sr_api') THEN
    CREATE ROLE sr_api LOGIN NOINHERIT;
  END IF;
END
$$;

-- Normalize role privileges for pre-GoTrue phase.
-- Only `supabase_auth_admin` receives temporary CREATEROLE (required by GoTrue migrations
-- per OL-S1); `00b-post-gotrue.sql` revokes it back to NOCREATEROLE once GoTrue finishes.
DO $$
BEGIN
  ALTER ROLE anon NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  ALTER ROLE authenticated NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  ALTER ROLE service_role NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  ALTER ROLE authenticator NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  ALTER ROLE supabase_auth_admin LOGIN NOINHERIT NOSUPERUSER NOCREATEDB CREATEROLE NOREPLICATION NOBYPASSRLS;
  ALTER ROLE sr_api LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE EXCEPTION 'No se pudieron normalizar los roles pre-GoTrue: se requieren permisos suficientes (incluido superusuario para roles privilegiados).';
END
$$;

GRANT anon TO authenticator;
GRANT authenticated TO authenticator;
GRANT service_role TO authenticator;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION supabase_auth_admin;
ALTER SCHEMA auth OWNER TO supabase_auth_admin;

GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role, authenticator;

ALTER ROLE supabase_auth_admin SET search_path = auth, public;

-- Pre-GoTrue guard: no role may retain superuser/createdb/replication/bypassrls;
-- CREATEROLE is permitted strictly for `supabase_auth_admin` during this phase;
-- only `sr_api` and `supabase_auth_admin` may log in.
DO $$
DECLARE
  r record;
  auth_owner text;
BEGIN
  FOR r IN
    SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, rolcanlogin
    FROM pg_catalog.pg_roles
    WHERE rolname IN ('anon', 'authenticated', 'service_role', 'authenticator', 'sr_api', 'supabase_auth_admin')
  LOOP
    IF r.rolsuper OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls THEN
      RAISE EXCEPTION 'Rol % conserva privilegios elevados en fase pre-GoTrue (rolsuper=%, rolcreatedb=%, rolreplication=%, rolbypassrls=%)',
        r.rolname, r.rolsuper, r.rolcreatedb, r.rolreplication, r.rolbypassrls;
    END IF;

    IF r.rolname = 'supabase_auth_admin' THEN
      IF NOT r.rolcanlogin OR NOT r.rolcreaterole THEN
        RAISE EXCEPTION 'Rol supabase_auth_admin requiere LOGIN y CREATEROLE en fase pre-GoTrue (rolcanlogin=%, rolcreaterole=%)',
          r.rolcanlogin, r.rolcreaterole;
      END IF;
    ELSIF r.rolname = 'sr_api' THEN
      IF NOT r.rolcanlogin OR r.rolcreaterole THEN
        RAISE EXCEPTION 'Rol sr_api requiere LOGIN y NOCREATEROLE en fase pre-GoTrue (rolcanlogin=%, rolcreaterole=%)',
          r.rolcanlogin, r.rolcreaterole;
      END IF;
    ELSE
      IF r.rolcanlogin OR r.rolcreaterole THEN
        RAISE EXCEPTION 'Rol % debe ser NOLOGIN y NOCREATEROLE en fase pre-GoTrue (rolcanlogin=%, rolcreaterole=%)',
          r.rolname, r.rolcanlogin, r.rolcreaterole;
      END IF;
    END IF;
  END LOOP;

  SELECT pg_catalog.pg_get_userbyid(nspowner)
  INTO auth_owner
  FROM pg_catalog.pg_namespace
  WHERE nspname = 'auth';

  IF auth_owner IS DISTINCT FROM 'supabase_auth_admin' THEN
    RAISE EXCEPTION 'El esquema auth debe ser propiedad de supabase_auth_admin (actual: %)', COALESCE(auth_owner, '<inexistente>');
  END IF;
END
$$;
