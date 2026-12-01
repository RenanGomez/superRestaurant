# Brief crm-consent (nivel A)

## Objetivo
Tabla inmutable de consentimiento de marketing `app.customer_consents`, sus dos funciones en `app_private`
(registrar evento, leer estado vigente), contrato en `packages/shared-types`, invariantes SQL y verificador local.
Estado vigente = ├║ltimo evento por `(customer_id, channel)` por `(received_at, id)`; sin evento el cliente nunca es
contactable; corregir = insertar otro evento. **No hay endpoint ni UI en esta tarea y no se aplica a remoto.**

Tiempo estimado: 40 min.

## Alcance
- Crear:
  - `supabase/migrations/20261202000100_customer_consents.sql`
  - `supabase/tests/customer_consents_invariants.sql`
  - `packages/shared-types/src/customer-consents.ts` (+ `customer-consents.test.ts` si el paquete usa runtime tests;
    mira `customer-segments.runtime.test.ts` para el patr├│n)
  - `apps/api/src/operations/run-customer-consents-schema-verification.ts`
- Editar: `packages/shared-types/src/index.ts` (export), `apps/api/package.json` (script), `.github/workflows/ci.yml`
  (hook de invariantes + verifier en el job `pg-verify`).
- Prohibido: tocar `apps/api/src/*` de producto, `apps/web`, endpoint HTTP, RLS existente, otras migraciones ya
  aplicadas; `git commit`/`push`; Supabase remoto; leer `.env.adr010.local`.
- Temporales: `.harness/state/tmp/`.

## Dise├▒o fijado (no reabrir)
Referencias: `docs/adr/ADR-017.md` ┬º2.3 y `docs/plans/plan-2026-11-30-ola9-ola10-dashboard-y-crm.md` ┬º7.1.

Tabla `app.customer_consents` (solo-insertar):
`id uuid pk default gen_random_uuid()`, `restaurant_id uuid not null`, `customer_id uuid not null`,
`channel text not null check in ('marketing_email','marketing_whatsapp','marketing_sms')`,
`state text not null check in ('granted','revoked')`, `text_version text not null` (1..64),
`text_hash text not null` (64 hex min├║sculas), `actor_id uuid not null`, `device_id uuid not null`,
`occurred_at timestamptz not null` (reloj del dispositivo), `received_at timestamptz not null default now()`,
`idempotency_key uuid not null`, `reason text null` con `check (state = 'granted' or (reason is not null and
length(btrim(reason)) between 1 and 200))`.
- FK de tenancy compuesta si `app.customers` la permite (`(restaurant_id, id)`); si no, FK a `app.customers(id)` y
  validaci├│n de restaurante dentro de la funci├│n.
- `unique (restaurant_id, idempotency_key)`.
- Trigger que rechaza `UPDATE` y `DELETE` (`raise exception`), cubriendo incluso al propietario de la tabla.
- ├ìndice `(restaurant_id, customer_id, channel, received_at desc, id desc)`.
- RLS habilitada y **sin pol├¡ticas**; `revoke all` de `authenticated`, `anon`, `service_role` y `app_api` sobre la
  tabla. No se expone por Data API.

Funciones `security definer`, `search_path = ''`, `EXECUTE` solo `app_api` (patr├│n de
`20261201000100_customer_segments.sql`):
- `app_private.record_customer_consent(p_actor_id uuid, p_request jsonb) returns jsonb`
  Claves exactas permitidas: `schemaVersion` (=1), `restaurantId`, `customerId`, `channel`, `state`,
  `deviceId`, `occurredAt` (ISO con zona), `idempotencyKey`, `reason`, `textVersion`, `textHash`.
  Cualquier clave extra o tipo/forma inv├ílida ΓåÆ `{"status":"rejected"}`. Sin membres├¡a activa en ese restaurante
  ΓåÆ `{"status":"denied"}`. Permiso: `customers.update` (roles de la matriz; resu├⌐lvelo desde
  `app.membership_role_grants` igual que los dem├ís lectores).
  - Replay con la misma `idempotency_key` y payload id├⌐ntico ΓåÆ `{"status":"replayed", ...estado vigente}`.
  - Misma clave con payload distinto ΓåÆ `{"status":"conflict"}`.
  - Inserta y devuelve el estado vigente del canal.
- `app_private.read_customer_consent_state(p_actor_id uuid, p_request jsonb) returns jsonb`
  Claves: `schemaVersion` (=1), `restaurantId`, `customerId`, `limit` (1..50, default 20), `cursor` (opcional).
  Permiso `customers.read`. Cliente ajeno/inexistente ΓåÆ `{"status":"denied"}` (nunca 404 con datos).
  Devuelve `{"status":"ok","restaurantId","customerId","channels":[{"channel","state":null|"granted"|"revoked",
  "allowed":bool,"textVersion","occurredAt","receivedAt"}...], "events":[{...}],"nextCursor":...}`.
  `channels` cubre SIEMPRE los tres canales (`state:null, allowed:false` si no hay evento). `allowed` es `true`
  solo si el ├║ltimo evento del canal es `granted`. Orden de estado: `(received_at desc, id desc)`; el cursor
  es keyset `v1|<received_at ISO UTC>|<id>` y `events` va del m├ís nuevo al m├ís viejo.

Contrato `packages/shared-types/src/customer-consents.ts`:
- Constantes `CUSTOMER_CONSENT_CHANNELS`, `CUSTOMER_CONSENT_STATES`, `CUSTOMER_CONSENTS_SCHEMA_VERSION = 1`.
- Cat├ílogo de textos versionados `CUSTOMER_CONSENT_TEXTS`: por canal `{ version, text, sha256 }` (texto en espa├▒ol;
  calcula el hash SHA-256 real del texto exacto y f├¡jalo como constante).
- `parseRecordCustomerConsentCommandV1`, `parseCustomerConsentStateV1` (fallan cerrado; importes/fechas/UUIDs
  validados como en `customer-segments.ts`, sin dependencias nuevas).

Invariantes (`supabase/tests/customer_consents_invariants.sql`, patr├│n de
`customer_segments_invariants.sql`): otorgar ΓåÆ revocar ΓåÆ volver a otorgar deja 3 eventos y el estado vigente es
el ├║ltimo; la misma `idempotency_key` repetida no inserta (sigue en 3); un `UPDATE` directo falla; un actor de otro
restaurante recibe `denied` al leer y al escribir; cliente sin evento ΓåÆ `allowed:false` en los tres canales; una
revoluci├│n sin `reason` se rechaza.

Verificador local: modelo `run-branch-day-summary-schema-verification.ts` (LocalPostgres, `listMigrationNames()`,
aplica la candidata dentro de una transacci├│n y la revierte): baseline +1 tabla y +2 funciones SECURITY DEFINER,
invariantes en un savepoint, `EXECUTE` solo `app_api` (authenticated/anon/service_role sin ACL).
Script `"verify:customer-consents-schema:rollback"` en `apps/api/package.json` y s├║malo a la lista
┬½Run compatible rollback verifiers┬╗ de `.github/workflows/ci.yml`. En el mismo workflow a├▒ade
`run_invariant customer_consents_invariants.sql` para `*20261202000100_customer_consents.sql`.

## Hecho cuando
- `pnpm --filter @super-restaurant/shared-types build` y `test` verdes.
- `pnpm --filter @super-restaurant/api typecheck` y el verificador nuevo
  (`pnpm --filter @super-restaurant/api run verify:customer-consents-schema:rollback`) en verde, con la salida
  real en el result (status=ok, funciones/tablas).
- La migraci├│n NO se aplica a ning├║n remoto.

## Pruebas (ahorro de cuota)
- Corre las puertas una vez al final (m├íximo 3 ciclos). Filtra la salida.
- Si el worktree no tiene `node_modules`: `pnpm install --frozen-lockfile --prefer-offline` una vez; si tarda m├ís
  de 10 min o falla, entrega el cambio y dilo.
- El verificador necesita el PostgreSQL local desechable (`--local-disposable-only` ya est├í en el script).

## Ponytail
Aplica Ponytail: el cambio m├ís peque├▒o correcto, reutiliza lo existente, sin recortar validaci├│n/errores/seguridad/tests.

## Correcci├│n de entorno (2026-12-01)
El worktree NO tiene 
ode_modules y el sandbox no tiene red: **no ejecutes pnpm install, ni builds, ni tests**. Escribe la migraci├│n, el contrato, los invariantes, el verificador y los hooks de CI con m├íximo cuidado (los revisar├í el orquestador), y entrega el diff. El orquestador corre las puertas en el ├írbol principal, que s├¡ tiene dependencias y PostgreSQL 17 local. No toques HANDOFF.md.
