`VEREDICTO: CORREGIR`

> Nota de rango: el diff `09d2c59a..7bb0058a` excluye el propio commit `09d2c59a`, donde vive la migración `supabase/migrations/20261202000100_customer_consents.sql`. Se revisó el PR #197 completo (`08fc18ee..7bb0058a`).

## Hallazgos

### P1 (bloqueantes)

1. **`packages/shared-types/src/customer-consents.ts:5` — Texto legal de `marketing_email` corrupto (`electr?nico`) y SHA-256 calculado sobre el texto dañado.**
   - `CUSTOMER_CONSENT_TEXTS.marketing_email.text` contiene `"Acepto recibir comunicaciones de marketing por correo electr?nico."` (`?` ASCII en lugar de `ó`) y su `sha256` (`664104f990f52d9dcc4e0cd722f999f1f4d8602524253d375754955d75ebe033`) corresponde a la cadena corrupta.
   - Según ADR-017 §2.3, el catálogo versionado es la evidencia legal inmutable referenciada por `(text_version, text_hash)` en `app.customer_consents`. Integrarlo así corrompe la versión `"1"` desde el inicio y mostraría `electr?nico` al usuario.
   - **Acción:** corregir a `"Acepto recibir comunicaciones de marketing por correo electrónico."` y actualizar `sha256` a `"afb1bb801484371c4e8d976753dbf7b6d397cf730a1a3ec26d7e7ca9cfef43c0"` (los otros dos canales sí coinciden exactamente con su SHA-256 UTF-8). Añadir una aserción en el runtime test que recalcule el SHA-256 de los 3 textos con `node:crypto`.

2. **`packages/shared-types/package.json:19` (omitido en el PR) — `customer-consents.runtime.test.ts` no se ejecuta en `pnpm --filter @super-restaurant/shared-types test` ni en CI.**
   - El script `"test"` de `packages/shared-types/package.json` ejecuta explícitamente uno por uno los 33 archivos `*.runtime.test.js` compilados en `.test-dist/`, pero el PR no agregó `&& node .test-dist/customer-consents.runtime.test.js`.
   - En consecuencia, `packages/shared-types/src/customer-consents.runtime.test.ts` nunca corre en las puertas locales ni en CI (el script pasa sin probar el contrato nuevo).

### P2 (recomendado corregir antes de fusionar)

3. **`packages/shared-types/src/customer-consents.ts:63-68` — `parseRecordCustomerConsentCommandV1` no valida `(textVersion, textHash)` contra `CUSTOMER_CONSENT_TEXTS[channel]`.**
   - Actualmente solo valida forma (`1..64` chars y `64` hex), aceptando versiones/hashes inventados que no corresponden a ningún texto del catálogo (por ejemplo `textVersion: "999"` con `textHash: "aaaa..."`).
   - **Acción:** exigir en `parseRecordCustomerConsentCommandV1` que `(textVersion, textHash)` coincida con una versión conocida de `CUSTOMER_CONSENT_TEXTS[r.channel]` (manteniendo `parseCustomerConsentStateV1` permisivo en versión/hash para lectura histórica si el catálogo evoluciona).

4. **`supabase/tests/customer_consents_invariants.sql:29-51` — Cobertura incompleta de aislamiento cross-tenant, cursor keyset y allowlist.**
   - **Cliente ajeno en restaurante propio sin probar:** líneas 29-30 prueban `outsider` pasando `restaurantId = ra` (donde no tiene membresía), por lo que corta en el check de membresía (`supabase/migrations/20261202000100_customer_consents.sql:209-224` y `462-477`) y nunca ejercita la guarda de pertenencia del cliente (`c.restaurant_id = v_restaurant and c.id = v_customer`, líneas `227-234` y `480-487`). Falta probar `outsider` con `restaurantId = rb` y `customerId = customer` (de `ra`) recibiendo `denied` en lectura y escritura.
   - **Paginación keyset sin probar:** con los 3 eventos ya insertados, falta comprobar `limit: 2` → 2 eventos + `nextCursor` no nulo y segunda llamada con `cursor: nextCursor` → 1 evento + `nextCursor: null` (además de un cursor inválido → `rejected`).
   - Tampoco se prueban rol sin permiso en el mismo restaurante (`viewer`/`auditor` → `denied`) ni clave extra en `record_customer_consent` (`rejected`).

### P3 (mejoras menores)

5. **`supabase/migrations/20261202000100_customer_consents.sql:251-261` — El replay idempotente no compara `v_existing.actor_id` contra `p_actor_id`.**
   - En terminales compartidos (`device_id` igual), si un segundo actor reenvía la misma `idempotencyKey` con el mismo payload, responde `replayed` aunque la evidencia registrada pertenezca a otro `actor_id` (a diferencia de `create_customer_directory_command.sql:173`, que incluye `p_actor_id` en el fingerprint). Agregar `or v_existing.actor_id is distinct from p_actor_id` refuerza la trazabilidad.

6. **`packages/shared-types/src/customer-consents.ts:35-41,67,79,87,94` — Endurecimiento menor del parser fail-closed.**
   - `record()` verifica `"value" in d` sin `d.enumerable === true`; si un objeto trajera una clave requerida no enumerable, `{ ...r }` la descartaría silenciosamente al clonar.
   - En `parseCustomerConsentStateV1` (líneas `89-93`), si `events.length === 0`, un `nextCursor` distinto de `null` debería rechazarse (`undefined`).

7. **`supabase/tests/customer_consents_invariants.sql:44-53` — Cierre y aserción del trigger.**
   - Líneas `47` y `51` atrapan `insufficient_privilege` sin verificar `SQLERRM = 'CUSTOMER_CONSENTS_IMMUTABLE'` (y no ejercitan `TRUNCATE`). Línea `53` termina en `commit;` (seguro dentro de `run_invariant` y del `SAVEPOINT` del verificador, pero `rollback;` evita contaminar si se ejecuta directamente con `psql -f`).

---

## Resumen de verificación del checklist

| # | Punto | Estado | Notas |
|---|---|---|---|
| 1 | Trigger `UPDATE`/`DELETE` cualquier rol; RLS sin políticas; `revoke all` | OK | `supabase/migrations/20261202000100_customer_consents.sql:61-82`: `BEFORE UPDATE OR DELETE OR TRUNCATE FOR EACH STATEMENT`, `ENABLE` + `FORCE ROW LEVEL SECURITY` sin políticas, `REVOKE ALL` a `public, anon, authenticated, service_role, app_api`. |
| 2 | Estado vigente por `(customer_id, channel)` orden `(received_at, id)`; sin evento `allowed:false` | OK | `supabase/migrations/20261202000100_customer_consents.sql:289-298,489-517,550-567`: `received_at` monotónico por cliente y `ORDER BY received_at DESC, id DESC LIMIT 1`; `coalesce(cs.state = 'granted', false)`. |
| 3 | `record_customer_consent`: allowlist, replay vs `conflict`, `denied` ajeno, `EXECUTE` solo `app_api`, `SECURITY DEFINER` + `search_path = ''` | OK (con P3 #5) | `supabase/migrations/20261202000100_customer_consents.sql:84-363`: cumple allowlist, RBAC `customers.update`, lock determinístico, replay/conflict, `SECURITY DEFINER`, `search_path = ''`, `EXECUTE` exclusivo para `app_api`. |
| 4 | `read_customer_consent_state`: 3 canales, cursor keyset, sin PII | OK | `supabase/migrations/20261202000100_customer_consents.sql:365-620`: siempre devuelve los 3 canales, cursor keyset `v1|<ISO UTC .US>|<uuid>` consistente con `ORDER BY received_at DESC, id DESC`, sin campos PII ni importes. |
| 5 | Contrato: parser fail-closed, catálogo versiones/hash, sin importes | **CORREGIR (P1 #1, #2; P2 #3; P3 #6)** | Sin importes, pero texto/hash de `marketing_email` corrupto (`electr?nico`), runtime test sin cablear en `packages/shared-types/package.json` y sin validar membresía del catálogo en el comando. |
| 6 | Invariantes y verificador: 3 eventos, idempotencia, `UPDATE` falla, aislamiento | **Parcial (P2 #4; P3 #7)** | `apps/api/src/operations/run-customer-consents-schema-verification.ts` y `.github/workflows/ci.yml` bien cableados (baseline/migrated/postcheck, privilegios de función y tabla, rollback limpio); faltan en `customer_consents_invariants.sql` el caso de cliente ajeno con restaurante propio y la paginación keyset. |