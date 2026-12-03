-- OL-71: asigna contraseñas a los roles LOGIN creados por 00a-pre-gotrue.sql.
-- Se ejecuta antes de que GoTrue pueda conectarse. Las variables llegan por
-- `psql -v` (nunca interpoladas en argv de shell ni en logs).
SET log_min_error_statement = panic;
SET log_statement = 'none';

ALTER ROLE sr_api WITH PASSWORD :'sr_api_password';
ALTER ROLE supabase_auth_admin WITH PASSWORD :'auth_admin_password';
