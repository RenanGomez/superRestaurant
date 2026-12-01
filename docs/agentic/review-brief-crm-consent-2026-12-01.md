# Brief de revisión Sonnet — `crm-consent` (nivel A, segunda familia)

Rango: `09d2c59a..7bb0058a` (rama `harness/crm-consent-base`, PR #197). Base `main` = `e5235e36`.
También sirve la revisión de `crm-consent-endpoint` y `crm-preferences` cuando estén (mismo PR o siguientes;
entonces el rango se extiende).

## Qué revisar (ADR-017 §2.3 y plan §7.1)

1. **Tabla solo-insertar** (`supabase/migrations/20261202000100_customer_consents.sql`): `UPDATE` y `DELETE`
   rechazados por trigger incluso para el propietario; RLS sin políticas; `revoke all` a `authenticated`, `anon`,
   `service_role` y `app_api`; unicidad `(restaurant_id, idempotency_key)`; motivo obligatorio al revocar;
   FK de tenancy compuesta correcta.
2. **Estado vigente**: último evento por `(customer_id, channel)` por `(received_at, id)`; sin evento el cliente
   **nunca** es contactable (`allowed:false`); `occurred_at` del dispositivo no ordena; corregir = nuevo evento.
3. **`record_customer_consent`**: allowlist estricta de claves, tipos y UUIDs; `denied` para actor ajeno;
   replay idéntico vs `conflict`; no se puede invocar sin `customers.update`; `SECURITY DEFINER` + `search_path = ''`;
   `EXECUTE` solo `app_api` y sin ACL para los roles de Supabase.
4. **`read_customer_consent_state`**: tres canales siempre; `customers.read`; cliente ajeno = `denied`; cursor keyset
   y límites; no filtra PII.
5. **Contrato** (`packages/shared-types/src/customer-consents.ts`): parser falla cerrado, catálogo de textos con
   SHA-256 real y `textVersion`; el comando exige versión y hash coherentes.
6. **Invariantes** (`supabase/tests/customer_consents_invariants.sql`): otorgar→revocar→otorgar = 3 eventos y estado
   final correcto; misma `idempotency_key` no inserta; `UPDATE` falla; actor de otro restaurante `denied`; cliente
   sin evento no contactable.
7. **Verificador** (`run-customer-consents-schema-verification.ts` + CI): baseline +1 tabla y +2 funciones, rollback
   real, grants comprobados.

## Evidencia ya ejecutada por el orquestador

- `packages/shared-types`: build y `test` verdes (runtime test de consentimiento incluido).
- `apps/api`: `typecheck` y `lint` en 0.
- `verify:customer-consents-schema:rollback` → `status=ok`, `priorMigrationsApplied=96`,
  `baseline 69/15/164 → migrated 70/15/166 → postcheck 69/15/164`, `local_cleanup stopped=true`.
- La migración **no** se aplicó a ningún remoto (queda BLOCKED hasta el postcheck de Emmanuel).

## Formato de respuesta

`VEREDICTO: APROBAR | CORREGIR` y hallazgos `P1/P2/P3` con archivo:línea y una frase de qué falla. Si no hay
hallazgos, dilo explícitamente.
