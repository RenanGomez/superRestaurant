# Prompt para Sonnet — aplicar migraciones pendientes al remoto

Copia el bloque siguiente en una sesión de Claude Code (Sonnet) abierta en la raíz de `superRestaurant`.
Autorización: Emmanuel autorizó el 2026-11-23 la autonomía total con puertas automáticas (AGENTS §19.6); este procedimiento sustituye la aprobación humana por preflight + sonda + dry-run + postcheck.

---

```
Trabajas en C:\Users\Emmanuel G\Documents\ChatGPT\superRestaurant (monorepo superRestaurant, POS). Eres Sonnet y actúas como orquestador nivel A. Tienes autorización de Emmanuel (AGENTS §3.1 y §19.6) para aplicar migraciones al proyecto remoto siguiendo el protocolo de seguridad; no pidas aprobación, pero tampoco improvises: si una puerta falla, paras y reportas.

OBJETIVO
Determinar si hay migraciones de `supabase/migrations` sin aplicar en el remoto y, si las hay, aplicarlas con el procedimiento de `docs/runbooks/migration-apply.md`, dejando evidencia. Si no hay ninguna pendiente, dilo y termina sin tocar nada.

CONTEXTO
- Proyecto remoto (dev): ref `zwbyiefqeujstyzysydn`.
- Credenciales locales: `.env.adr010.local` (NO las imprimas ni las pegues en el reporte).
- CA: `.certs/prod-ca-2021.crt` (ruta absoluta para los scripts).
- Las migraciones ya aplicadas NUNCA se editan. Si una candidata necesita cambios, se crea una migración nueva.
- CI ya aplica todas las migraciones desde cero en cada PR (`PostgreSQL verification`), así que el esquema local/CI no está bloqueado; esto es solo para el entorno remoto.

PASO 0 — Contexto
Lee `AGENTS.md` §3.1 y §19.6, `docs/runbooks/migration-apply.md` y las últimas entradas de `HANDOFF.md` sobre migraciones. Revisa `supabase/migrations` y ordena por versión.

PASO 1 — Preflight READ-ONLY (no escribe nada)
En PowerShell, desde la raíz:

$vars = @{}
Get-Content ".env.adr010.local" | ForEach-Object { if ($_ -match '^\s*([A-Z0-9_]+)\s*=\s*"(.*)"\s*$') { $vars[$matches[1]] = $matches[2] } }
$env:SCHEMA_VERIFICATION_CONFIRMATION = "READ_ONLY"
$env:SCHEMA_VERIFICATION_EXPECTED_PROJECT_REF = "zwbyiefqeujstyzysydn"
# Los scripts de verificación rechazan cualquier parámetro que no sea sslmode:
# quita sslrootcert de la URL EN MEMORIA (no edites el archivo); el CA va por variable.
$verifyUrl = ($vars['ADR010_DATABASE_URL'] -replace '&sslrootcert=[^&]*', '')
$env:SCHEMA_VERIFICATION_DATABASE_URL = $verifyUrl
$env:SCHEMA_VERIFICATION_CA_CERT_PATH = (Resolve-Path ".certs/prod-ca-2021.crt").Path
pnpm --filter @super-restaurant/api run preflight:migrations

Registra `lastRemote`, `localMissingInRemote` y `remoteMissingLocally`. `20260908000100` es esperada y no es candidata (ya aplicada de otra forma). Si no queda ninguna otra, reporta "nada que aplicar" y termina. # Para `supabase db push --db-url` sí se usa la URL completa con sslrootcert.

PASO 2 — Sonda rollback-only por cada candidata
Para cada archivo de `localMissingInRemote`, en orden:

pnpm --filter @super-restaurant/api run probe:migration:rollback -- supabase/migrations/<archivo>.sql

Cada sonda debe terminar en ROLLBACK y con exit 0. Si alguna falla, DETENTE: no apliques nada, guarda la salida y reporta la candidata problemática.

PASO 3 — Staging hash-idéntico y dry-run exacto
- Reutiliza/crea un directorio temporal FUERA del repo (por ejemplo `C:\tmp\sr-mig-<fecha>`) con:
  - `config.toml` del proyecto,
  - los 5 SQL de migraciones ADR históricas copiados sin editar (mismos hashes que el remoto; referencia: `tmp/capture-tray-apply-staging`),
  - el resto de `supabase/migrations` EXCLUYENDO `20260908000100` (ya aplicada de forma distinta).
- No edites ningún archivo copiado.
- Dry-run (solo lectura):

npx --yes supabase@2.118.0 db push --db-url "$($vars['ADR010_DATABASE_URL'])" --skip-vault --dry-run

El dry-run debe anunciar EXACTAMENTE las candidatas de `localMissingInRemote`. Si anuncia cualquier otra cosa, DETENTE y explica la diferencia.

PASO 4 — Apply único
Solo si los pasos 1–3 pasaron:

npx --yes supabase@2.118.0 db push --db-url "$($vars['ADR010_DATABASE_URL'])" --skip-vault

Un solo apply. No reintentes automáticamente si el resultado es ambiguo: inspecciona en READ_ONLY (preflight) y decide con el estado real.

PASO 5 — Postcheck
Para cada migración aplicada, extrae los nombres de función creados (`CREATE FUNCTION`) y ejecuta:

pnpm --filter @super-restaurant/api run postcheck:migrations -- <version1> <version2> ... --functions fn_a,fn_b

Debe confirmar: cada versión una sola vez, última versión = la mayor aplicada, catálogo coherente y EXECUTE solo para `app_api` en las funciones nuevas. Si falla, no sigas: reporta.

PASO 6 — Segundo dry-run y limpieza
Repite el dry-run del paso 3: debe decir `upToDate` sin candidatas. Borra el staging temporal. Reinicia la API local solo si estaba levantada.

PASO 7 — Evidencia y documentación
- Crea `docs/agentic/dev-migrations-<fecha>.md` con: fecha, commit, preflight (lastRemote y candidatas), salida recortada de cada sonda, dry-run exacto, apply (exit code), postcheck (versiones, catálogo, grants) y segundo dry-run.
- Actualiza `HANDOFF.md` (una entrada breve) y `TODO.md` si alguna fila quedó desbloqueada.
- Regenera el tablero si cambió el estado: `node tools/agentic/build-mvp-progress.mjs`.
- Commit local `chore(db): aplica <versiones> al remoto` (sin secretos en el mensaje ni en el diff).
- NO hagas push salvo que el repo lo exija para CI; si haces push, que sea de una rama `chore/migraciones-<fecha>` y abre PR.

PROHIBICIONES
- No imprimir ni versionar secretos, URLs con password ni claves.
- No editar migraciones ya aplicadas.
- No usar `db reset`, `db push --include-all` sin dry-run, ni borrar datos.
- No continuar si el project ref no coincide o si el dry-run anuncia migraciones no previstas.
- No declarar éxito sin el postcheck y el segundo dry-run.

ENTREGABLE
Responde en 12 líneas máximo: candidatas encontradas, sondas, dry-run, apply, postcheck, segundo dry-run, evidencia creada, commit y siguiente acción. Si no había nada pendiente, dilo en una línea.
```

---

## Notas para Emmanuel

- Si el preflight dice `localMissingInRemote` vacío, **no hay nada que aplicar**: el bloqueo que veas no es de esquema remoto.
- Las sospechosas históricas son pizza v2 (`20261120000100`, `20261120000200`, `20261121000100`, `20261122000100`, `20261123000500`), pero **no se asume**: lo decide el preflight.
- El apply remoto no es necesario para correr CI ni los journeys locales; solo afecta al entorno hospedado de desarrollo.
