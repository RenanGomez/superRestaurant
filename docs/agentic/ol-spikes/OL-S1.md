VEREDICTO: SIGUE

# Spike OL-S1 — GoTrue (Supabase Auth) en Windows/amd64 contra PostgreSQL 17 local

- **Fecha**: 2026-12-01
- **Estado**: Completado — las 6 llamadas requeridas + rechazo de `POST /signup` + contrato JWT del API + `auth.uid()`/`auth.jwt()`/`auth.role()` pasan contra PostgreSQL 17.12 local.
- **Condición operativa**: `supabase/auth` v2.198.0 **no compila en Windows sin parche** (ver hallazgo principal). Con un parche mínimo de 2 líneas en `cmd/serve_cmd.go`, compila, migra y opera con paridad total con Supabase Auth.

---

## 1. Hallazgo principal (compilación en Windows)

El código oficial de `supabase/auth` (`v2.198.0`) falla al compilar con `GOOS=windows GOARCH=amd64` porque `cmd/serve_cmd.go` importa `syscall` y `golang.org/x/sys/unix` para configurar `unix.SO_REUSEPORT` en `net.ListenConfig.Control`.

Parche aplicado (`C:/tmp/ol-spikes/_cache/gotrue-windows.patch.diff`):

```diff
8d7
< 	"syscall"
11d9
< 	"golang.org/x/sys/unix"
186,196c184
< 	lc := net.ListenConfig{
< 		Control: func(network, address string, c syscall.RawConn) error {
< 			var serr error
< 			if err := c.Control(func(fd uintptr) {
< 				serr = unix.SetsockoptInt(int(fd), unix.SOL_SOCKET, unix.SO_REUSEPORT, 1) // #nosec G115
< 			}); err != nil {
< 				return err
< 			}
< 			return serr
< 		},
< 	}
---
> 	lc := net.ListenConfig{}
```

**Implicación para OL-13**: el pipeline de release en CI (`windows-latest`) debe compilar `auth.exe` aplicando este parche (o manteniendo un archivo con build tags `//go:build !windows` / fork mínimo fijado al tag) y publicar su SHA-256 en el lock de binarios.

---

## 2. Versiones, tamaños y hashes verificados

| Componente | Versión exacta | Tamaño | SHA-256 |
|---|---|---|---|
| `supabase/auth` fuente | `v2.198.0` (`auth-v2.198.0.tar.gz`) | 817,295 B | `7cf618e0c84b11441d67a2053c9193a7c19af16e28a9061215e048eb798c4148` |
| Go SDK | `go1.27.4 windows/amd64` | 79,077,744 B (zip) | — (caché predescargado) |
| `auth.exe` compilado (parcheado) | `v2.198.0` + `gotrue-windows.patch.diff` | `54,304,256` B (`51.79 MB`) | `afa52970d006581d70f545bd2ca6bbd07786cfe229d175da6a3f8884a17fc3e1` |
| PostgreSQL EDB portable | `17.12` (`windows-x64-binaries.zip`) | 386,263,884 B (zip) | `a2cd8a774389347b70be7748ac4a37ef43cb6ee539c5fc3e85ae264b15e4a04c` |
| Node.js portable | `v24.19.0` | — | — |

---

## 3. Métricas medidas (arranque y memoria)

Mediciones en ejecución limpia (incluyendo migración completa del esquema `auth` desde cero en PG 17.12):

- **Arranque de `auth.exe` hasta `GET /health` → HTTP 200**: `1931 ms` (rango observado en 3 corridas limpias: `1378–2067 ms`).
- **Memoria residente en reposo (`WorkingSet64`)**: `27.48 MB` (rango observado: `26.92–27.65 MB`).
- **Tamaño del binario `auth.exe`**: `51.79 MB`.
- **Puertos utilizados**: solo loopback (`127.0.0.1:54322` para PostgreSQL 17 con `scram-sha-256`, `127.0.0.1:9999` para GoTrue).

---

## 4. Comandos ejecutados y salida real

Comando reproducible (ejecuta `initdb`, bootstrap de roles Supabase, arranque de PG17 y `auth.exe`, `node spikes/operable-local/OL-S1/probe.mjs` y apagado limpio con `pg_ctl stop -m fast`):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File spikes\operable-local\OL-S1\run.ps1
```

Salida real:

```text
[OL-S1] Running initdb (scram-sha-256) in C:\tmp\ol-spikes\OL-S1\pg...
[OL-S1] Starting PostgreSQL 17 on 127.0.0.1:54322...
[OL-S1] Bootstrapping database superrestaurant and Supabase Auth roles...
[OL-S1] Starting auth.exe on 127.0.0.1:9999 (auto-migrating)...
[OL-S1] auth.exe healthy in 1931 ms | idle RSS = 27.48 MB | PG port = 54322
[OL-S1] Running node spikes/operable-local/OL-S1/probe.mjs...
OK 0. health: HTTP 200
OK signup_disabled (POST /signup): HTTP 422 (Signups not allowed for this instance)
OK 1. admin_create_user (POST /admin/users): HTTP 200 user_metadata.must_change_password=true
OK 2. password_grant (POST /token?grant_type=password): HTTP 200
OK 3. refresh_rotation (POST /token?grant_type=refresh_token): r1->r2=HTTP 200 r2->r3=HTTP 200 replay_r1=HTTP 400 revoked_r3=HTTP 400
OK 4. get_user (GET /user): HTTP 200 id_match=true jwt(alg=HS256 sig=true sub=true role=authenticated exp=true)
OK 5. logout (POST /logout): logout=HTTP 204 user_after=HTTP 403 refresh_after=HTTP 400
OK 6. admin_update_and_delete (PUT/DELETE /admin/users/:id): put=HTTP 200 login_new=HTTP 200 delete=HTTP 200 login_after_del=HTTP 400
auth.uid() = present
auth.jwt() = present
auth.role() = present
auth_tables (27): audit_log_entries, custom_oauth_providers, flow_state, identities, instances, mfa_amr_claims, mfa_challenges, mfa_factors, mfa_recovery_code_sets, mfa_recovery_codes, oauth_authorizations, oauth_client_states, oauth_clients, oauth_consents, one_time_tokens, refresh_tokens, saml_providers, saml_relay_states, schema_migrations, scim_tokens, scim_users, sessions, sso_domains, sso_providers, users, webauthn_challenges, webauthn_credentials
[OL-S1] Stopping auth.exe (PID 18324)...
[OL-S1] Stopping PostgreSQL (pg_ctl stop -m fast)...
```

---

## 5. Inspección SQL del esquema `auth` (insumo para OL-S2)

Tras las migraciones propias de GoTrue (sin crear ningún shim previo de funciones `auth.*`):

- `auth.uid()` = **present**
- `auth.jwt()` = **present**
- `auth.role()` = **present**
- **27 tablas en el esquema `auth`**: `audit_log_entries`, `custom_oauth_providers`, `flow_state`, `identities`, `instances`, `mfa_amr_claims`, `mfa_challenges`, `mfa_factors`, `mfa_recovery_code_sets`, `mfa_recovery_codes`, `oauth_authorizations`, `oauth_client_states`, `oauth_clients`, `oauth_consents`, `one_time_tokens`, `refresh_tokens`, `saml_providers`, `saml_relay_states`, `schema_migrations`, `scim_tokens`, `scim_users`, `sessions`, `sso_domains`, `sso_providers`, `users`, `webauthn_challenges`, `webauthn_credentials`.

Bootstrap mínimo requerido antes de arrancar GoTrue: roles `anon`, `authenticated`, `service_role`, `authenticator`, `supabase_auth_admin` (`CREATEROLE LOGIN`), esquema `auth` propiedad de `supabase_auth_admin` y `ALTER ROLE supabase_auth_admin SET search_path = auth, public`.

---

## 6. Sorpresas y hallazgos para olas siguientes

1. **`GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated` es obligatorio**: sin esta variable, GoTrue firma el JWT con `"role": ""` en lugar de `"authenticated"`, lo que rompería políticas RLS basadas en `auth.role()`. Debe fijarse en `apps/local-host` y en `compose`.
2. **Semántica de reuso de refresh token en v2.198.0**: en `internal/tokens/service.go:382`, GoTrue permite intencionalmente un reintento del padre inmediato del token activo (`activeRefreshToken.Parent == token.Token`) para tolerar respuestas perdidas en red, incluso con `GOTRUE_SECURITY_REFRESH_TOKEN_REUSE_INTERVAL=0`. Al rotar `r1 → r2 → r3` y reenviar `r1`, GoTrue detecta el replay, revoca toda la familia de tokens (`RevokeTokenFamily`) y devuelve HTTP 400 tanto para `r1` como para `r3`.
3. **Contrato de verificación JWT del API (`apps/api/src/auth/authentication.ts`)**: `SupabaseAuthPrincipalVerifier` valida tokens invocando `@supabase/supabase-js` `auth.getUser(accessToken)` (`GET <SUPABASE_URL>/auth/v1/user` con `Authorization: Bearer <jwt>` y cabecera `apikey`) y comprobando `data.user.id` contra formato UUID. GoTrue responde HTTP 200 con `id` UUID coincidente, `email` y `user_metadata`, y el JWT pasa verificación HS256 (`sub`, `role=authenticated`, `exp > iat`). Con Caddy enrutando `/auth/v1/* → 127.0.0.1:9999/*`, el API valida los tokens sin cambios de contrato.
4. **Arranque de PostgreSQL en Windows desde PowerShell**: encadenar `pg_ctl start | Out-Null` puede bloquearse indefinidamente porque `postgres.exe` hereda los handles del pipe de stdout. Arrancar `postgres.exe -D <pgdata>` directamente con `Start-Process` (escribiendo `listen_addresses` y `port` en `postgresql.auto.conf`) + sondeo con `pg_isready` y cierre con `pg_ctl stop -m fast` evita bloqueos y problemas de comillas en Windows.
