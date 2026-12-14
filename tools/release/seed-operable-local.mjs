// Provisions the installed package (OL-80/M-30) for the OL-81 day-complete spec:
// one restaurant, one branch, one manager account and the pizza catalog the
// capture workspace needs. Everything runs against the local install over
// loopback; no remote service is touched.
//
// Usage:
//   node tools/release/seed-operable-local.mjs --install-dir C:\superRestaurant --out operable-local-state.json
import { createHash, createHmac, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const MANAGER_EMAIL = "operable-local@invalid.test";
const MANAGER_PASSWORD = "operable-local-only";
const RESTAURANT_NAME = "Operable local CI";
const BRANCH_NAME = "Sucursal CI";
const TIME_ZONE = "America/Hermosillo";

const base64url = (value) => Buffer.from(value).toString("base64url");

function serviceRoleToken(jwtSecret) {
  const issuedAt = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64url(JSON.stringify({
    iss: "supabase",
    role: "service_role",
    aud: "authenticated",
    iat: issuedAt,
    exp: issuedAt + 600,
  }));
  const signature = createHmac("sha256", jwtSecret).update(`${header}.${payload}`).digest("base64url");
  return `${header}.${payload}.${signature}`;
}

function requestJson({ secure, host, port, path, method = "GET", headers = {}, body, ca }) {
  const transport = secure ? httpsRequest : httpRequest;
  return new Promise((resolveRequest, rejectRequest) => {
    const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const request = transport({
      host,
      port,
      path,
      method,
      ca,
      servername: secure ? host : undefined,
      headers: {
        accept: "application/json",
        ...(payload === undefined ? {} : { "content-type": "application/json", "content-length": String(payload.length) }),
        ...headers,
      },
      timeout: 30_000,
    }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let parsed = null;
        try { parsed = text === "" ? null : JSON.parse(text); } catch { parsed = text; }
        resolveRequest({ status: response.statusCode ?? 0, body: parsed });
      });
    });
    request.on("timeout", () => request.destroy(new Error("request timeout")));
    request.on("error", rejectRequest);
    if (payload !== undefined) request.write(payload);
    request.end();
  });
}

async function readInstall(installDir) {
  const install = JSON.parse(readFileSync(join(installDir, "data", "config", "install.json"), "utf8"));
  const { readSecrets } = await import(pathToFileURL(join(ROOT, "apps", "local-host", "dist", "secrets.js")).href);
  const secrets = await readSecrets(join(installDir, "data", "config", "secrets.dat"));
  const caPath = join(installDir, "data", "ca", "root.crt");
  return { ports: install.ports, secrets, ca: readFileSync(caPath), caPath };
}

async function openDatabase({ ports, secrets, ca }) {
  const require = createRequire(join(ROOT, "apps", "api", "package.json"));
  const { Client } = require("pg");
  const client = new Client({
    host: "127.0.0.1", port: ports.postgres, user: "postgres", password: secrets.postgresPassword,
    database: "superrestaurant", ssl: { ca, rejectUnauthorized: true },
  });
  await client.connect();
  // pgcrypto may live in `public` or in Supabase's `extensions` schema; both are searched.
  await client.query("select set_config('search_path', 'public,extensions', false)");
  return client;
}

async function userIdByEmail(client) {
  const { rows } = await client.query("select id from auth.users where lower(email) = $1 and deleted_at is null limit 1", [MANAGER_EMAIL]);
  return rows[0]?.id;
}

/**
 * Creates the operator account. The GoTrue admin API is tried first; when the
 * install does not grant `service_role` the admin role, the same row is written
 * directly with pgcrypto's bcrypt so GoTrue password login still works.
 */
async function ensureManager({ ports, secrets }, client) {
  const token = serviceRoleToken(secrets.jwtSecret);
  const created = await requestJson({
    secure: false, host: "127.0.0.1", port: ports.auth, path: "/admin/users", method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: { email: MANAGER_EMAIL, password: MANAGER_PASSWORD, email_confirm: true },
  }).catch(() => ({ status: 0, body: null }));
  if ((created.status === 200 || created.status === 201) && typeof created.body?.id === "string") return created.body.id;

  await client.query("create extension if not exists pgcrypto");
  const existing = await userIdByEmail(client);
  if (existing !== undefined) {
    await client.query("update auth.users set encrypted_password = crypt($2, gen_salt('bf')), email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now() where id = $1", [existing, MANAGER_PASSWORD]);
    return existing;
  }
  const id = randomUUID();
  await client.query(
    `insert into auth.users
      (id, email, encrypted_password, email_confirmed_at, created_at, updated_at, aud, role,
       raw_app_meta_data, raw_user_meta_data)
     values ($1,$2,crypt($3, gen_salt('bf')),now(),now(),now(),'authenticated','authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb,'{}'::jsonb)`,
    [id, MANAGER_EMAIL, MANAGER_PASSWORD],
  );
  return id;
}

async function provisionTenant(client, userId) {
  const restaurantId = randomUUID();
  const branchId = randomUUID();
  try {
    await client.query("begin");
    await client.query("insert into app.restaurants (id, name, time_zone) values ($1,$2,$3)", [restaurantId, RESTAURANT_NAME, TIME_ZONE]);
    await client.query("insert into app.branches (id, restaurant_id, name) values ($1,$2,$3)", [branchId, restaurantId, BRANCH_NAME]);
    const membership = await client.query(
      "insert into app.memberships (user_id, restaurant_id, branch_id, granted_by) values ($1,$2,$3,$1) returning id",
      [userId, restaurantId, branchId],
    );
    await client.query(
      "insert into app.membership_role_grants (membership_id, role_code, granted_by) values ($1,'manager',$2)",
      [membership.rows[0].id, userId],
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
  return { restaurantId, branchId };
}

async function loginAsManager({ ports }) {
  const response = await requestJson({
    secure: false, host: "127.0.0.1", port: ports.auth, path: "/token?grant_type=password", method: "POST",
    body: { email: MANAGER_EMAIL, password: MANAGER_PASSWORD },
  });
  const token = response.body?.access_token;
  if (response.status !== 200 || typeof token !== "string") {
    throw new Error(`GoTrue login failed: HTTP ${response.status} ${JSON.stringify(response.body)}`);
  }
  return token;
}

const productId = randomUUID();
const categoryId = randomUUID();
const variantId = randomUUID();
const crustGroupId = randomUUID();
const ingredientsGroupId = randomUUID();
const payPizza = randomUUID();
const quesoCrust = randomUUID();
const salchicha = randomUUID();
const tocino = randomUUID();

function catalogPayload(scope, version) {
  return {
    schemaVersion: 1,
    scope,
    expectedVersion: version,
    eventId: randomUUID(),
    idempotencyKey: randomUUID(),
    deviceId: randomUUID(),
    occurredAt: new Date().toISOString(),
    catalogVersion: randomUUID(),
    currency: "MXN",
    categories: [{ categoryId, name: "Pizzas", active: true, displayOrder: 0, imagePath: null, color: null }],
    products: [{
      productId, categoryId, name: "Pizza Personalizada", sku: "PIZ-OL81", active: true, displayOrder: 0,
      stationId: "kitchen", unit: "piece", unitPriceMinor: 15_000, tax: null, imagePath: null,
      modifierGroupIds: [crustGroupId, ingredientsGroupId],
      variants: [{
        variantId, name: "Grande", sku: null, active: true, displayOrder: 0, unitPriceMinor: 18_000,
        fraction: { enabled: true, flavorGroupId: ingredientsGroupId, extraGroupId: null, excludableIngredientIds: [], lockedIngredientOptionIds: [] },
      }],
    }],
    modifierGroups: [
      {
        groupId: crustGroupId, productId, name: "Orillas", active: true, displayOrder: 0, minimumQuantity: 1, maximumQuantity: 1,
        options: [
          { optionId: payPizza, name: "Pay Pizza", unitPriceMinor: 0, active: true, imagePath: null, maximumQuantity: null },
          { optionId: quesoCrust, name: "Orilla de Queso", unitPriceMinor: 0, active: true, imagePath: null, maximumQuantity: null },
        ],
      },
      {
        groupId: ingredientsGroupId, productId, name: "Ingredientes", active: true, displayOrder: 1, minimumQuantity: 0, maximumQuantity: 2,
        options: [
          { optionId: salchicha, name: "Salchicha", unitPriceMinor: 0, active: true, imagePath: null, maximumQuantity: null },
          { optionId: tocino, name: "Tocino", unitPriceMinor: 0, active: true, imagePath: null, maximumQuantity: null },
        ],
      },
    ],
  };
}

async function seedCatalog({ ports, ca }, scope, token) {
  const query = new URLSearchParams(scope).toString();
  const headers = { authorization: `Bearer ${token}` };
  const current = await requestJson({ secure: true, host: "localhost", port: ports.api, ca, path: `/api/v1/catalog/menu?${query}`, headers });
  if (current.status !== 200) throw new Error(`catalog read failed: HTTP ${current.status} ${JSON.stringify(current.body)}`);
  const payload = catalogPayload(scope, current.body?.catalog?.version ?? 0);
  const saved = await requestJson({
    secure: true, host: "localhost", port: ports.api, ca, path: `/api/v1/catalog/menu?${query}`, method: "PUT", headers, body: payload,
  });
  if (saved.status !== 200 && saved.status !== 201) {
    throw new Error(`catalog save failed: HTTP ${saved.status} ${JSON.stringify(saved.body)}`);
  }
  return saved.body?.catalog?.version;
}

/**
 * The capture workspace refuses to confirm without an open operational shift,
 * and the register is always opened inside one. The install boots with none, so
 * the seed opens one for the day (idempotent: an existing open shift is reused).
 */
async function ensureShift({ ports, ca }, scope, token) {
  const query = new URLSearchParams(scope).toString();
  const headers = { authorization: `Bearer ${token}` };
  const active = await requestJson({ secure: true, host: "localhost", port: ports.api, ca, path: `/api/v1/shifts/active?${query}`, headers });
  if (active.status !== 200) throw new Error(`shift read failed: HTTP ${active.status} ${JSON.stringify(active.body)}`);
  const open = (active.body?.shifts ?? []).find((shift) => shift?.status === "open");
  if (typeof open?.shiftId === "string") return open.shiftId;
  const shiftId = randomUUID();
  const created = await requestJson({
    secure: true, host: "localhost", port: ports.api, ca, path: "/api/v1/shifts/open", method: "POST", headers,
    body: {
      schemaVersion: 1, scope, shiftId, name: "Turno OL-81",
      deviceId: randomUUID(), eventId: randomUUID(), idempotencyKey: randomUUID(), occurredAt: new Date().toISOString(),
    },
  });
  if (created.status !== 200 && created.status !== 201) {
    throw new Error(`shift open failed: HTTP ${created.status} ${JSON.stringify(created.body)}`);
  }
  return typeof created.body?.shiftId === "string" ? created.body.shiftId : shiftId;
}

function parseArgs(argv) {
  const args = { installDir: "C:\\superRestaurant", out: "operable-local-state.json" };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--install-dir") args.installDir = argv[++index];
    else if (value === "--out") args.out = argv[++index];
    else throw new Error(`unknown argument: ${value}`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const install = await readInstall(args.installDir);
  const client = await openDatabase(install);
  try {
    const userId = await ensureManager(install, client);
    const scope = await provisionTenant(client, userId);
    const token = await loginAsManager(install);
    const catalogVersion = await seedCatalog(install, scope, token);
    const shiftId = await ensureShift(install, scope, token);
    const state = {
      webUrl: `https://localhost:${install.ports.web}`,
      apiUrl: `https://localhost:${install.ports.api}`,
      email: MANAGER_EMAIL,
      password: MANAGER_PASSWORD,
      restaurantId: scope.restaurantId,
      branchId: scope.branchId,
      catalogVersion,
      shiftId,
      installDir: resolve(args.installDir),
      managerId: userId,
      // Only a short fingerprint of the install; never the secret itself.
      secretsFingerprint: createHash("sha256").update(install.secrets.jwtSecret).digest("hex").slice(0, 12),
    };
    writeFileSync(args.out, `${JSON.stringify(state, null, 2)}\n`);
    console.log(JSON.stringify({ seeded: true, restaurantId: scope.restaurantId, branchId: scope.branchId, catalogVersion, out: resolve(args.out) }, null, 2));
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(`OPERABLE_LOCAL_SEED_FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
