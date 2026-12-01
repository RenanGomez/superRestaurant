#!/usr/bin/env node
// seed-segments.mjs — siembra el stack local desechable para el pase visual de segmentos
// y de la ficha de cliente (CRM).
//
// SOLO BASE LOCAL DESECHABLE: escribe clientes, órdenes, pagos, borradores y snapshots
// directamente como superusuario en la base local que levanta `start.mjs`. Nunca contra
// un entorno remoto.
//
// Uso (desde la raíz del repo, después de `start.mjs`):
//   node tools/agentic/local-stack/seed-segments.mjs
//   node tools/agentic/local-stack/seed-segments.mjs --stack <ruta/stack.json> --fillers 1002
//
// Entrada:  .harness/state/tmp/local-stack/stack.json
//           { adminUrl, apiBaseUrl, fixtures: { restaurantId, branchId, actorIds }, tokens: { manager } }
// Salida:   .harness/state/tmp/local-stack/seed.json
//
// Antes de la transacción abre una caja real vía POST {apiBaseUrl}/cash-registers/open con el
// token manager (mismo cuerpo que openShiftAndRegister) para obtener el cashRegisterSessionId.

import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

// `pg` lives in the API workspace, not in the repo root: resolve it from there.
const require = createRequire(path.resolve("apps/api/package.json"));
const pg = require("pg");

const DEFAULT_STACK = ".harness/state/tmp/local-stack/stack.json";
const OUTPUT = ".harness/state/tmp/local-stack/seed.json";
const DEFAULT_FILLERS = 1002;
const CURRENCY = "MXN";

function parseArgs(argv) {
  let stack = DEFAULT_STACK;
  let fillers = DEFAULT_FILLERS;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--stack") {
      stack = argv[(index += 1)];
    } else if (argument.startsWith("--stack=")) {
      stack = argument.slice("--stack=".length);
    } else if (argument === "--fillers") {
      fillers = Number(argv[(index += 1)]);
    } else if (argument.startsWith("--fillers=")) {
      fillers = Number(argument.slice("--fillers=".length));
    } else {
      throw new Error(`argumento desconocido: ${argument}`);
    }
  }
  if (typeof stack !== "string" || stack.length === 0) throw new Error("--stack sin ruta");
  if (!Number.isInteger(fillers) || fillers < 0) throw new Error(`--fillers inválido: ${fillers}`);
  return { stack, fillers };
}

async function readStack(file) {
  const raw = await readFile(file, "utf8");
  return JSON.parse(raw);
}

function requireString(value, label) {
  if (typeof value !== "string" || value.length === 0) throw new Error(`stack.json sin ${label}`);
  return value;
}

async function openCashRegister({ apiBaseUrl, token, restaurantId, branchId }) {
  const base = `${apiBaseUrl.replace(/\/+$/, "")}/api/v1`;
  const deviceId = randomUUID();
  const scope = { restaurantId, branchId };
  const audit = () => ({ deviceId, eventId: randomUUID(), idempotencyKey: randomUUID(), occurredAt: new Date().toISOString() });
  const post = async (path, payload) => {
    const url = `${base}${path}`;
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    });
    const text = await response.text();
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`POST ${url} -> HTTP ${response.status}: ${text}`);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`POST ${url} respuesta no JSON: ${text}`);
    }
  };
  // A cash register always belongs to an open shift: open one first (same order as openShiftAndRegister).
  const shiftId = randomUUID();
  const registerId = randomUUID();
  const cashRegisterSessionId = randomUUID();
  await post("/shifts/open", { ...audit(), schemaVersion: 1, scope, shiftId, name: "Turno E2E stack" });
  const parsed = await post("/cash-registers/open", {
    ...audit(),
    schemaVersion: 1,
    scope,
    cashRegisterSessionId,
    registerId,
    shiftId,
    openingFloatMinor: 0,
    currency: CURRENCY,
  });
  const sessionId = parsed?.cashRegisterSessionId;
  if (typeof sessionId !== "string" || sessionId.length === 0) {
    throw new Error(`POST /cash-registers/open sin cashRegisterSessionId: ${JSON.stringify(parsed)}`);
  }
  return sessionId;
}

function buildNamed(now) {
  const at = (millisecondsAgo) => new Date(now.getTime() - millisecondsAgo).toISOString();
  const customers = {
    nuevo: { id: randomUUID(), displayName: "Cliente Nuevo E2E" },
    recurrente: { id: randomUUID(), displayName: "Cliente Recurrente E2E" },
    inactivo: { id: randomUUID(), displayName: "Cliente Inactivo E2E" },
    pagina2: { id: randomUUID(), displayName: "Cliente Página 2 E2E" },
    sinPedidos: { id: randomUUID(), displayName: "Cliente Sin Pedidos E2E" },
  };
  const order = (key, folio, capturedAt) => ({
    key, orderId: randomUUID(), paymentId: randomUUID(), draftId: randomUUID(), folio, capturedAt,
  });
  const orders = [
    order("nuevo", "E2E-NUEVO", at(0)),
    order("recurrente", "E2E-REC-1", at(0)),
    order("recurrente", "E2E-REC-2", at(60 * 60 * 1000)),
    order("recurrente", "E2E-REC-3", at(2 * 60 * 60 * 1000)),
    order("inactivo", "E2E-INACT-1", at(400 * 24 * 60 * 60 * 1000)),
    order("inactivo", "E2E-INACT-2", at(400 * 24 * 60 * 60 * 1000)),
    order("pagina2", "E2E-PAG2", at(30 * 60 * 1000)),
  ];
  return { customers, orders };
}

async function seedData(client, { restaurantId, branchId, actorId, registerSessionId, fillers, paidAt, timeZone, named }) {
  await client.query("begin");
  try {
    const customerKeys = Object.keys(named.customers);
    const customerIds = customerKeys.map((key) => named.customers[key].id);
    const customerNames = customerKeys.map((key) => named.customers[key].displayName);
    const orderKeys = named.orders.map((entry) => entry.key);
    const orderIds = named.orders.map((entry) => entry.orderId);
    const paymentIds = named.orders.map((entry) => entry.paymentId);
    const draftIds = named.orders.map((entry) => entry.draftId);
    const folios = named.orders.map((entry) => entry.folio);
    const capturedAts = named.orders.map((entry) => entry.capturedAt);

    await client.query(
      "create temp table e2e_seed on commit drop as "
      + "select gs.n, gen_random_uuid() as customer_id, gen_random_uuid() as order_id, "
      + "gen_random_uuid() as payment_id, gen_random_uuid() as draft_id, "
      + "case when gs.n % 2 = 0 then $2::timestamptz else $2::timestamptz - interval '520 days' end as paid_at "
      + "from generate_series(1, $1::int) as gs(n)",
      [fillers, paidAt],
    );
    await client.query(
      "create temp table e2e_named_customer (key text primary key, customer_id uuid not null, display_name text not null) on commit drop",
    );
    await client.query(
      "insert into e2e_named_customer (key, customer_id, display_name) "
      + "select * from unnest($1::text[], $2::uuid[], $3::text[])",
      [customerKeys, customerIds, customerNames],
    );
    await client.query(
      "create temp table e2e_named_order (key text not null, order_id uuid not null, payment_id uuid not null, "
      + "draft_id uuid not null, folio text not null, captured_at timestamptz not null) on commit drop",
    );
    await client.query(
      "insert into e2e_named_order (key, order_id, payment_id, draft_id, folio, captured_at) "
      + "select * from unnest($1::text[], $2::uuid[], $3::uuid[], $4::uuid[], $5::text[], $6::timestamptz[])",
      [orderKeys, orderIds, paymentIds, draftIds, folios, capturedAts],
    );

    await client.query(
      "insert into app.customers (id, restaurant_id, display_name, created_by, updated_by) "
      + "select customer_id, $1::uuid, 'E2E Relleno ' || lpad(n::text, 4, '0'), $2::uuid, $2::uuid from e2e_seed",
      [restaurantId, actorId],
    );
    await client.query(
      "insert into app.orders (id, restaurant_id, branch_id, channel, status, aggregate, version, created_by, updated_by) "
      + "select order_id, $1::uuid, $2::uuid, 'counter', 'paid', "
      + "jsonb_build_object('schemaVersion','1','orderId',order_id::text,'restaurantId',($1::uuid)::text,"
      + "'branchId',($2::uuid)::text,'channel','counter','status','paid','timeZone',$4::text,'items','[]'::jsonb), "
      + "1, $3::uuid, $3::uuid from e2e_seed",
      [restaurantId, branchId, actorId, timeZone],
    );
    await client.query(
      "insert into app.payments (id, restaurant_id, branch_id, order_id, cash_register_session_id, method, "
      + "amount_minor, currency, state, aggregate, captured_at, captured_by) "
      + "select payment_id, $1::uuid, $2::uuid, order_id, $3::uuid, 'cash', 10000, 'MXN', 'captured', "
      + "jsonb_build_object('schemaVersion','1','paymentId',payment_id::text,'restaurantId',($1::uuid)::text,"
      + "'branchId',($2::uuid)::text,'orderId',order_id::text,'method','cash','state','captured',"
      + "'amount',jsonb_build_object('amountMinor',10000,'currency','MXN')), "
      + "paid_at, $4::uuid from e2e_seed",
      [restaurantId, branchId, registerSessionId, actorId],
    );
    await client.query(
      "insert into app.capture_drafts (id, restaurant_id, branch_id, folio, source_channel, fulfillment_channel, "
      + "status, attention_status, recovery_expires_at, confirmed_order_id, created_by, updated_by) "
      + "select draft_id, $1::uuid, $2::uuid, 'E2E-' || n, 'counter', 'counter', 'confirmed', 'unclaimed', "
      + "now() + interval '1 day', order_id, $3::uuid, $3::uuid from e2e_seed",
      [restaurantId, branchId, actorId],
    );
    await client.query(
      "insert into app.order_fulfillment_snapshots (restaurant_id, branch_id, order_id, capture_draft_id, "
      + "capture_version, customer_id, fulfillment_channel, snapshot, confirmed_at, confirmed_by) "
      + "select $1::uuid, $2::uuid, order_id, draft_id, 1, customer_id, 'counter', "
      + "jsonb_build_object('schemaVersion','1','orderId',order_id::text,'captureDraftId',draft_id::text,"
      + "'captureVersion','1','fulfillmentChannel','counter','deliveryInstructions',null::jsonb), "
      + "paid_at, $3::uuid from e2e_seed",
      [restaurantId, branchId, actorId],
    );

    await client.query(
      "insert into app.customers (id, restaurant_id, display_name, created_by, updated_by) "
      + "select customer_id, $1::uuid, display_name, $2::uuid, $2::uuid from e2e_named_customer",
      [restaurantId, actorId],
    );
    await client.query(
      "insert into app.orders (id, restaurant_id, branch_id, channel, status, aggregate, version, created_by, updated_by) "
      + "select o.order_id, $1::uuid, $2::uuid, 'counter', 'paid', "
      + "jsonb_build_object('schemaVersion','1','orderId',o.order_id::text,'restaurantId',($1::uuid)::text,"
      + "'branchId',($2::uuid)::text,'channel','counter','status','paid','timeZone',$4::text,'items','[]'::jsonb), "
      + "1, $3::uuid, $3::uuid from e2e_named_order o",
      [restaurantId, branchId, actorId, timeZone],
    );
    await client.query(
      "insert into app.payments (id, restaurant_id, branch_id, order_id, cash_register_session_id, method, "
      + "amount_minor, currency, state, aggregate, captured_at, captured_by) "
      + "select o.payment_id, $1::uuid, $2::uuid, o.order_id, $3::uuid, 'cash', 10000, 'MXN', 'captured', "
      + "jsonb_build_object('schemaVersion','1','paymentId',o.payment_id::text,'restaurantId',($1::uuid)::text,"
      + "'branchId',($2::uuid)::text,'orderId',o.order_id::text,'method','cash','state','captured',"
      + "'amount',jsonb_build_object('amountMinor',10000,'currency','MXN')), "
      + "o.captured_at, $4::uuid from e2e_named_order o",
      [restaurantId, branchId, registerSessionId, actorId],
    );
    await client.query(
      "insert into app.capture_drafts (id, restaurant_id, branch_id, folio, source_channel, fulfillment_channel, "
      + "status, attention_status, recovery_expires_at, confirmed_order_id, created_by, updated_by) "
      + "select o.draft_id, $1::uuid, $2::uuid, o.folio, 'counter', 'counter', 'confirmed', 'unclaimed', "
      + "now() + interval '1 day', o.order_id, $3::uuid, $3::uuid from e2e_named_order o",
      [restaurantId, branchId, actorId],
    );
    await client.query(
      "insert into app.order_fulfillment_snapshots (restaurant_id, branch_id, order_id, capture_draft_id, "
      + "capture_version, customer_id, fulfillment_channel, snapshot, confirmed_at, confirmed_by) "
      + "select $1::uuid, $2::uuid, o.order_id, o.draft_id, 1, c.customer_id, 'counter', "
      + "jsonb_build_object('schemaVersion','1','orderId',o.order_id::text,'captureDraftId',o.draft_id::text,"
      + "'captureVersion','1','fulfillmentChannel','counter','deliveryInstructions',null::jsonb), "
      + "o.captured_at, $3::uuid from e2e_named_order o join e2e_named_customer c on c.key = o.key",
      [restaurantId, branchId, actorId],
    );

    const counts = await client.query(
      "with bounds as ("
      + "  select "
      + "    ((now() at time zone $3::text)::date - 365)::timestamp at time zone $3::text as start_ts, "
      + "    (((now() at time zone $3::text)::date + 1))::timestamp at time zone $3::text as end_ts, "
      + "    (((now() at time zone $3::text)::date - 365 - 180))::timestamp at time zone $3::text as inactive_start_ts"
      + "), paid_orders as ("
      + "  select ofs.customer_id, o.branch_id, o.id as order_id, o.channel, max(p.captured_at) as paid_at "
      + "  from app.order_fulfillment_snapshots ofs "
      + "  join app.customers c on c.restaurant_id = ofs.restaurant_id and c.id = ofs.customer_id and c.deleted_at is null "
      + "  join app.orders o on o.restaurant_id = ofs.restaurant_id and o.branch_id = ofs.branch_id "
      + "    and o.id = ofs.order_id and o.status in ('paid','closed') "
      + "  join app.payments p on p.restaurant_id = o.restaurant_id and p.branch_id = o.branch_id "
      + "    and p.order_id = o.id and p.state = 'captured' "
      + "  where ofs.restaurant_id = $1::uuid and ofs.customer_id is not null and ofs.branch_id = $2::uuid "
      + "  group by ofs.customer_id, o.branch_id, o.id, o.channel"
      + "), customer_stats as ("
      + "  select po.customer_id, "
      + "    count(*) filter (where po.paid_at >= b.start_ts and po.paid_at < b.end_ts) as period_orders, "
      + "    count(*) filter (where po.paid_at < b.start_ts) as before_orders, "
      + "    count(*) filter (where po.paid_at >= b.inactive_start_ts and po.paid_at < b.start_ts) as inactive_window_orders "
      + "  from paid_orders po cross join bounds b group by po.customer_id"
      + "), segmented as ("
      + "  select customer_id, case "
      + "    when period_orders = 1 and before_orders = 0 then 'new' "
      + "    when period_orders >= 3 then 'recurring' "
      + "    when period_orders = 0 and inactive_window_orders >= 1 then 'inactive' "
      + "    else null end as segment "
      + "  from customer_stats"
      + ") "
      + "select "
      + "  (select count(distinct po.customer_id) from paid_orders po cross join bounds b "
      + "     where po.paid_at >= b.start_ts and po.paid_at < b.end_ts) as segmentables, "
      + "  count(*) filter (where segment = 'new') as nuevos, "
      + "  count(*) filter (where segment = 'recurring') as recurrentes, "
      + "  count(*) filter (where segment = 'inactive') as inactivos "
      + "from segmented",
      [restaurantId, branchId, timeZone],
    );

    await client.query("commit");
    const row = counts.rows[0];
    return {
      segmentables: Number(row.segmentables),
      nuevos: Number(row.nuevos),
      recurrentes: Number(row.recurrentes),
      inactivos: Number(row.inactivos),
    };
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const stack = await readStack(args.stack);
  const adminUrl = requireString(stack.adminUrl, "adminUrl");
  const apiBaseUrl = requireString(stack.apiBaseUrl, "apiBaseUrl");
  // Solo base local desechable: nunca una URL que no sea loopback, aunque venga en el stack.json.
  for (const [label, value] of [["adminUrl", adminUrl], ["apiBaseUrl", apiBaseUrl]]) {
    const host = new URL(value).hostname;
    if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`${label} is not loopback: ${host}`);
  }
  const restaurantId = requireString(stack.fixtures?.restaurantId, "fixtures.restaurantId");
  const branchId = requireString(stack.fixtures?.branchId, "fixtures.branchId");
  const actorId = requireString(stack.fixtures?.actorIds?.manager, "fixtures.actorIds.manager");
  const managerToken = requireString(stack.tokens?.manager, "tokens.manager");

  const registerSessionId = await openCashRegister({ apiBaseUrl, token: managerToken, restaurantId, branchId });

  const now = new Date();
  const named = buildNamed(now);
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    const timeZoneRow = await client.query(
      "select time_zone from app.restaurants where id = $1::uuid",
      [restaurantId],
    );
    if (timeZoneRow.rows.length !== 1) throw new Error(`restaurante no encontrado: ${restaurantId}`);
    const timeZone = timeZoneRow.rows[0].time_zone;

    const counts = await seedData(client, {
      restaurantId, branchId, actorId, registerSessionId, fillers: args.fillers,
      paidAt: now.toISOString(), timeZone, named,
    });

    const seed = {
      ok: true,
      restaurantId,
      branchId,
      registerSessionId,
      named: {
        nuevo: named.customers.nuevo.id,
        recurrente: named.customers.recurrente.id,
        inactivo: named.customers.inactivo.id,
        pagina2: named.customers.pagina2.id,
        sinPedidos: named.customers.sinPedidos.id,
      },
      fillers: args.fillers,
      counts,
    };

    await mkdir(path.dirname(OUTPUT), { recursive: true });
    await writeFile(OUTPUT, `${JSON.stringify(seed, null, 2)}\n`, "utf8");
    console.log(JSON.stringify(seed, null, 2));
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
