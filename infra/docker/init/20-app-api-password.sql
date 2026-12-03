-- OL-71: habilita login para app_api, el rol de capacidad que la API usa para
-- las escrituras críticas. La migración 20260830000100 crea app_api NOLOGIN;
-- aquí solo se le añade LOGIN y contraseña después de aplicar migraciones.
SET log_min_error_statement = panic;
SET log_statement = 'none';

ALTER ROLE app_api WITH LOGIN PASSWORD :'app_api_password';
ALTER ROLE app_api VALID UNTIL 'infinity';
