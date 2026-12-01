# Brief local-e2e-seed

## Objetivo
Script `tools/agentic/local-stack/seed-segments.mjs` que siembra un stack local ya levantado (lo produce
`start.mjs` de `local-e2e-stack`) con datos deterministas para el pase visual de segmentos y de la ficha:
un cliente por segmento, más de 50 filas para «Cargar más», un cliente en la página 2 del resumen y un cliente
sin pedidos en el periodo (para el estado «no se pudo determinar» del resumen). **Solo base local desechable.**

Tiempo estimado: 35 min.

## Alcance
- Crear `tools/agentic/local-stack/seed-segments.mjs` (y nada más; puedes añadir un `README` corto en el mismo
  archivo como comentario de cabecera).
- Prohibido: tocar `start.mjs`, `stub-auth.mjs`, producto (`apps/**`, `packages/**`, `supabase/migrations`),
  remoto, `.env*`, `git commit`/`push`, instalar paquetes.
- **No ejecutes nada**: el worktree no tiene `node_modules` ni red. Escribe el script; el orquestador lo corre.

## Entrada
`stack.json` en `.harness/state/tmp/local-stack/stack.json` (lo escribe `start.mjs`): al menos
`{ adminUrl, apiBaseUrl, fixtures: { restaurantId, branchId, actorIds }, tokens: { manager, auditor } }`.
Acepta `--stack <ruta>` (default la de arriba) y `--fillers <n>` (default 1002). Lee `pg` desde el repo
(`import pg from "pg"`), sin dependencias nuevas.

## Qué debe dejar (nombres exactos para el spec visual)
Dentro de **una transacción** como superusuario (`adminUrl`), con `restaurant_id`/`branch_id` y el actor manager
que salen de `stack.json` (`actorIds.manager`):

1. **«Cliente Nuevo E2E»** (1 pago capturado ahora), **«Cliente Recurrente E2E»** (3 pagos: ahora, −1 h, −2 h),
   **«Cliente Inactivo E2E»** (2 pagos hace 400 días y ninguno en el periodo de 366 días).
2. **«Cliente Página 2 E2E»**: 1 pago hace 30 min (queda por detrás de los rellenos, que son de ahora; la lista
   ordena por última compra, así que cae más allá de la fila 200).
3. **«Cliente Sin Pedidos E2E»**: fila en `app.customers` sin pedidos ni snapshot (activa el tope de 5 páginas).
4. **Rellenos**: `--fillers` clientes «E2E Relleno 0001..N» con 1 pago capturado ahora cada uno (así el total
   segmentable supera 1 000 y el resumen del cliente sin pedidos agota el tope).

Forma mínima que pasa los CHECK (no inventes columnas; esto ya está verificado contra el esquema):
```sql
-- los ids de relleno salen de una tabla temporal
create temp table e2e_seed on commit drop as
  select n, gen_random_uuid() customer_id, gen_random_uuid() order_id,
         gen_random_uuid() payment_id, gen_random_uuid() draft_id
  from generate_series(1, $n) n;

insert into app.customers (id, restaurant_id, display_name, created_by, updated_by)
  select customer_id, $restaurant, 'E2E Relleno ' || lpad(n::text,4,'0'), $actor, $actor from e2e_seed;

insert into app.orders (id, restaurant_id, branch_id, channel, status, aggregate, version, created_by, updated_by)
  select order_id, $restaurant, $branch, 'counter', 'paid',
    jsonb_build_object('schemaVersion','1','orderId',order_id::text,'restaurantId',$restaurant::text,
      'branchId',$branch::text,'channel','counter','status','paid','items','[]'::jsonb),
    1, $actor, $actor from e2e_seed;

insert into app.payments (id, restaurant_id, branch_id, order_id, cash_register_session_id, method,
    amount_minor, currency, state, aggregate, captured_at, captured_by)
  select payment_id, $restaurant, $branch, order_id, $registerSession, 'cash', 10000, 'MXN', 'captured',
    jsonb_build_object('schemaVersion','1','paymentId',payment_id::text,'restaurantId',$restaurant::text,
      'branchId',$branch::text,'orderId',order_id::text,'method','cash','state','captured',
      'amount',jsonb_build_object('amountMinor',10000,'currency','MXN')),
    $paidAt, $actor from e2e_seed;

insert into app.capture_drafts (id, restaurant_id, branch_id, folio, source_channel, fulfillment_channel,
    status, attention_status, recovery_expires_at, confirmed_order_id, created_by, updated_by)
  select draft_id, $restaurant, $branch, 'E2E-' || n, 'counter', 'counter', 'confirmed', 'unclaimed',
    now() + interval '1 day', order_id, $actor, $actor from e2e_seed;

insert into app.order_fulfillment_snapshots (restaurant_id, branch_id, order_id, capture_draft_id,
    capture_version, customer_id, fulfillment_channel, snapshot, confirmed_at, confirmed_by)
  select $restaurant, $branch, order_id, draft_id, 1, customer_id, 'counter',
    jsonb_build_object('schemaVersion','1','orderId',order_id::text,'captureDraftId',draft_id::text,
      'captureVersion','1','fulfillmentChannel','counter','deliveryInstructions',null::jsonb),
    $paidAt, $actor from e2e_seed;
```
`$registerSession` no se puede inventar (FK a `app.cash_register_sessions`): **antes** de la transacción haz un
POST real a `POST {apiBaseUrl}/cash-registers/open` con el token `manager` y el mismo cuerpo que usa
`apps/api/src/operations/http-flow-support.ts` (`openShiftAndRegister`; léelo y replica el cuerpo), o reutiliza
`bootstrapHttpApp`/`provisionHttpFixtures` no: solo HTTP contra `apiBaseUrl`. Guarda el `cashRegisterSessionId`.

Casos con valores distintos: para «Inactivo» usa `captured_at = now() - interval '400 days'`, para «Página 2» y
los nombrados inserta sus propias filas (misma forma, ids nuevos) en vez de usar `e2e_seed`; «Sin Pedidos» solo
inserta el `app.customers`. `confirmed_at` del snapshot puede ser igual a `captured_at`.

## Salida y verificación
- Imprime y escribe `.harness/state/tmp/local-stack/seed.json`:
  `{ ok: true, restaurantId, branchId, registerSessionId, named: { nuevo, recurrente, inactivo, pagina2, sinPedidos }, fillers, counts: { segmentables, nuevos, recurrentes, inactivos } }`.
- Cuenta `segmentables` con la misma lógica del lector: clientes con ≥1 pago `captured` en
  `[today-365, today]`, `orders.status in ('paid','closed')`, `customers.deleted_at is null`, unidos por
  `order_fulfillment_snapshots.customer_id` y filtrando `branch_id`. Usa la zona `America/Hermosillo` (la de los
  fixtures) para calcular «hoy».
- Fallas cerrado: si `adminUrl` o `apiBaseUrl` no están, o el POST de caja no da 2xx, imprime el error y sal
  con código 1 sin escribir `seed.json`.
- Al final `client.end()`. Nada de `process.exit` a mitad sin cerrar.

## Hecho cuando
- El script existe, `node --check` lo acepta (no hace falta ejecutarlo) y explica en cabecera cómo se corre y que
  es solo para la base local desechable.
- En el result: rutas, decisiones (cuerpo del POST de caja que replicaste) y cualquier duda.

## Ponytail
Aplica Ponytail: el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores.
