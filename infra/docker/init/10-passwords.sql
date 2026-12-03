-- OL-71: asigna contraseñas a los roles LOGIN creados por 00a-pre-gotrue.sql.
-- Se ejecuta antes de que GoTrue pueda conectarse. Las contraseñas llegan por
-- variables de entorno del proceso y se leen con `\getenv` (psql >= 15); no
-- pasan por argv (`psql -v` las dejaría visibles en la lista de procesos).
\getenv sr_api_password SR_API_PASSWORD
\getenv auth_admin_password AUTH_ADMIN_PASSWORD
SET log_min_error_statement = panic;
SET log_statement = 'none';

ALTER ROLE sr_api WITH PASSWORD :'sr_api_password';
ALTER ROLE supabase_auth_admin WITH PASSWORD :'auth_admin_password';
