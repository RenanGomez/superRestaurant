# M-23 — Consentimiento CRM: endpoint HTTP y panel UI

- Fecha: 2026-12-13. Unidad M-23 (W2, nivel B) del `PLAN_CIERRE_MVP_1.0.md`.
- Entorno: Windows local, Node 24 (pnpm) + Node 22 (stack), PostgreSQL 17.6 portable
  (`.cache/postgres-local`), stub de Auth y stack desechable `tools/agentic/local-stack`.

## Alcance verificado

`journey-24-customer-consents.spec.ts` siembra un cliente por API y comprueba:

1. `GET /api/v1/customers/:customerId/consents` → 200, `status:"ok"`, 3 canales y
   `allowed:false` en todos, `events:[]`.
2. `POST` grant `marketing_email` → 200, `correct state`, `allowed:true`.
3. `POST` **replay idéntico** con la misma `idempotencyKey` → 200 y mismo `eventId`
   (regresión del defecto corregido).
4. `POST` revoke sin `reason` → 400 `CUSTOMER_CONSENT_REQUEST_REJECTED`.
5. `POST` revoke con `reason` → 200, `allowed:false`.
6. `GET` posterior → exactamente 2 eventos.
7. `GET` con token de rol `viewer` → 403 (el servidor decide, no la UI).
8. UI en `/app/customers?customerId=`: el panel muestra «Revocado» para correo,
   «Sin consentimiento» para WhatsApp; «Otorgar» deja «Autorizado»; «Revocar» exige
   motivo (botón deshabilitado vacío), guarda «Revocado» y el historial muestra
   `Motivo: El cliente pidió no recibir mensajes`. Sin alertas y con consola/red limpias
   (fixture `diag`).

## Defecto real encontrado y corregido

La función SQL devuelve `status:"replayed"` en un reintento idéntico
(`supabase/migrations/20261202000100_customer_consents.sql:274`). El servicio del API solo
conocía `denied|rejected|conflict|ok`, así que el parser fail-closed rechazaba el replay y el
BFF respondía **503 `CUSTOMER_CONSENT_UNAVAILABLE`**. Un reintento tras una respuesta perdida
debía ser éxito idempotente. `apps/api/src/customer-consents.ts` ahora normaliza
`replayed → ok` antes de validar el contrato; `apps/api/src/customer-consents.test.ts` añade
la prueba «record treats an identical idempotent replay as a successful write».

## Comandos y resultados exactos

| Comando | Resultado |
|---|---|
| `pnpm --filter @super-restaurant/api run typecheck` | exit 0 |
| `pnpm exec tsc --project tsconfig.test.build.json` + `node .test-dist/customer-consents.test.js` (en `apps/api`) | **7/7 pass**, exit 0 |
| `pnpm --filter @super-restaurant/api run build` | exit 0 |
| `pnpm --filter @super-restaurant/api run lint` | exit 0 |
| `pnpm --filter @super-restaurant/web run typecheck` (`e2e:typecheck` para e2e) | exit 0 |
| `pnpm --filter @super-restaurant/web run lint` | exit 0 |
| `node tools/agentic/local-stack/start.mjs` + `save-sessions.mjs` | stack y sesiones ok |
| `pnpm exec playwright test e2e/journeys/journey-24-customer-consents.spec.ts --project desktop` | **1 passed (4.4 s)** |
| idem `--project mobile` (390×844) | **1 passed (3.6 s)** |
| `git diff --check` | limpio |

## CI

La spec se añadió a la lista explícita del paso `Run ${{ matrix.project }} journeys` en
`.github/workflows/ci.yml`, por lo que corre en `desktop` y `mobile` con `postgres:17` en el
job `Playwright journeys`. Rama `feat/m23-crm-consent-http-ui`, PR #246 (apilado sobre #245).

## Archivos

- `apps/web/e2e/journeys/journey-24-customer-consents.spec.ts` (nuevo)
- `apps/api/src/customer-consents.ts` (normaliza `replayed`)
- `apps/api/src/customer-consents.test.ts` (prueba del replay)
- `.github/workflows/ci.yml` (spec en la matriz de journeys)
- `TODO.md`, `HANDOFF.md`, `docs/agentic/mvp-progress.json`, `MVP_PROGRESS.html`,
  `docs/smoke/smoke-2026-12-13.data.json/.html`

Sin migraciones, sin credenciales reales, sin datos de producción; solo la base desechable.
Push de rama `feat/*` y PR #246; sin push a `main`.
