VEREDICTO: APROBAR

P1: ninguno. `viewer`/`auditor` no reciben importes por HTTP: el servicio anula `spentMinor`/`averageMinor` (`apps/api/src/customer-segments.ts:158-161`) y el test HTTP lo comprueba (`apps/api/src/customer-segments.test.ts:386-393`).
P2: la función SQL sigue devolviendo importes a `viewer`/`auditor` (`supabase/migrations/20261201000100_customer_segments.sql:395`) y su test solo vigila `phone` (`supabase/tests/customer_segments_invariants.sql:310-336`). No es fuga al cliente, pero la ocultación depende de un único punto y no hay invariante SQL del dinero.
P3: el primer parse fija `moneyVisible: true` (`apps/api/src/customer-segments.ts:156`); si el SQL llegara a redactar por rol, el viewer recibiría 503 en vez de la página.
P3: `CUSTOMER_SEGMENTS_MONEY_ROLES` (`packages/shared-types/src/customer-segments.ts:7`) duplica los roles del SQL (:257); riesgo de deriva.
P3: `moneyVisible` es opcional en `CustomerSegmentsV1`; un payload sin el campo se asume visible (correcto para legacy, pero conviene documentarlo).

Q2-6: parser acepta productor viejo (default `true`, `customer-segments.ts:186`) y rechaza incoherentes (`:350-355`); la doble validación no deja pasar nada prohibido; `inactive` se cumple en ambos modos (`:345` + `:350`); el payload a `list_customer_segments` no cambia (`deepEqual(calls, ...)`); dinero en enteros menores + ISO y sin aritmética de negocio en cliente.

Verificación:
```
> git grep -n "spentMinor\|moneyVisible: true" harness/segments-money-visible-r3 -- apps/api/src/customer-segments.ts supabase/migrations/20261201000100_customer_segments.sql
...apps/api/src/customer-segments.ts:156: const validated = parseCustomerSegmentsV1(raw, { allowPhone, moneyVisible: true, ...
...apps/api/src/customer-segments.ts:161: items: validated.items.map((item) => ({ ...item, spentMinor: null, averageMinor: null })),
...supabase/migrations/20261201000100_customer_segments.sql:395: 'spentMinor', pe.spent_minor::bigint,
```