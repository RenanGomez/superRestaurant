# OL-12f — hecha

Cambios: Se corrigieron los hallazgos P1 y P2 de la revisión de #215 (`OL-rev-12e`) en el verificador de bootstrap local `infra/local/sql/verify.mjs` y su suite `infra/local/sql/verify.test.mjs` (sin requerir cambios en `00a-pre-gotrue.sql` ni `00b-post-gotrue.sql`):
- **(P1) Simulación de GoTrue opt-in**: se invirtió `skipGotrueSimulation` / `SKIP_GOTRUE_SIMULATION` a `simulateGotrue` (por defecto `false`), habilitable únicamente de forma explícita mediante el flag CLI `--simulate-gotrue` o `SIMULATE_GOTRUE=1` (pasado explícitamente en las pruebas). Cuando `auth.users` no existe tras `00a-pre-gotrue.sql` y la simulación no fue solicitada, `runVerify` falla de inmediato sin crear `auth.users` con un mensaje claro indicando `"ejecuta GoTrue primero"`.
- **(P2) Restauración de `NOCREATEROLE` ante fallos antes de `00b`**: se envolvió el tramo `00a-pre-gotrue.sql` → verificación/simulación GoTrue → `00b-post-gotrue.sql` en un bloque `try/finally` que, ante cualquier fallo previo a completar el hardening de `00b`, intenta ejecutar `RESTORE_NOCREATEROLE_SQL` (`ALTER ROLE supabase_auth_admin NOCREATEROLE` si `rolcreaterole` sigue activo) y emite un aviso por `warn`/`console.warn` sin enmascarar el error original.
- **Pruebas**: se añadió prueba unitaria de `readConfig` (`--simulate-gotrue` / `SIMULATE_GOTRUE=1` opt-in) y prueba de integración contra PostgreSQL 17 que verifica en BD vacía (vía `runVerify` y vía CLI directo) que sin `--simulate-gotrue` falla con `"ejecuta GoTrue primero"`, no crea `auth.users`, restaura `rolcreaterole = false` y emite aviso de `NOCREATEROLE`; y se actualizó la prueba de flujo completo para pasar `simulateGotrue: true` en la 1.ª corrida y `simulateGotrue: false` en la 2.ª corrida idempotente.

Archivos:
- `infra/local/sql/verify.mjs` (modificado)
- `infra/local/sql/verify.test.mjs` (modificado)
- `.agents/reports/OL-12f.md` (nuevo)

Verificación:
1. `node --check infra/local/sql/verify.mjs` → pasa.
2. `node --test infra/local/sql/verify.test.mjs` contra PostgreSQL 17.12 local (`C:\tmp\ol-spikes\_cache\pgx\pgsql\bin`) → 9/9 pruebas pasan (0 fallos, 0 omitidas).

Salida real:
```text
# tests 9
# suites 2
# pass 9
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 30325.3505
```

Riesgos/pendientes: Ninguno dentro del alcance P1/P2. (El hallazgo P3 de `OL-rev-12e` en `docs/plans/operable-local/PLAN.md` quedó fuera del alcance de este brief.)

Notas: Cambios aplicados y commiteados en el worktree `.harness/worktrees/OL-12e` (rama `harness/OL-12e`).
