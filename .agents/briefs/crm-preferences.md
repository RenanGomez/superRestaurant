# Brief crm-preferences (B)

## Objetivo
`app_private.read_customer_preferences(p_actor_id uuid, p_request jsonb)` en la **misma migración**
`20261202000100_customer_consents.sql`: preferencias derivadas del historial (ADR-017 §2.2). Ventana 180 días
locales, `minOrders = 5`. Sin tabla nueva. Tiempo: 30 min.

## Alcance
- Editar esa migración (añadir la función al final, sin tocar lo existente) y `supabase/tests/` (+ hook en `ci.yml`).
- Crear `packages/shared-types/src/customer-preferences.ts` (+ runtime test) y exportarlo en `index.ts`.
- Prohibido: API/Web, otras migraciones, commit/push, instalar.

## Reglas
- Ventana: 180 días anteriores a la fecha de consulta en la zona del restaurante.
- Menos de 5 pedidos pagados → `{"status":"insufficient"}` (nunca lista vacía).
- Productos: líneas de `orders.aggregate -> 'items'` no `cancelled`, agrupadas por `snapshot.productId` +
  `snapshot.variantId`, nombre congelado; una pizza a la mitad cuenta como el producto. Máximo 10.
- Exclusiones: solo `groupId = 'fraction-exclusion'`, presentes en ≥2 pedidos distintos; nunca `items[].note`.
- Permiso `customers.read` desde `app.membership_role_grants`; actor/cliente ajeno → `denied`.
- `security definer`, `search_path = ''`, `EXECUTE` solo `app_api`.

## Contrato
`CustomerPreferencesV1 = { schemaVersion:1, status:"ok", restaurantId, customerId, windowDays:180, minOrders:5,
products:[{productId, variantId|null, name, quantity}], exclusions:[{optionId, name, orders}] }`, parser fail-closed.

## Hecho cuando
- Invariantes: 2 pedidos → `insufficient`; 5 → `ok` y coincide con el historial; sin pedidos → `insufficient`;
  >180 días no cuenta; exclusión en 1 pedido no aparece.
- Verificador local de consentimiento verde con +1 función; evidencia real en el result.

## Ponytail
El cambio más pequeño correcto; reutiliza `list_customer_segments` como patrón.
