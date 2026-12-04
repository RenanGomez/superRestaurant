// OL-73: siembra el stack de infra/docker/compose.yml para el smoke de CI.
// Se ejecuta dentro de la red de compose con la imagen `super-restaurant-init:local`,
// así que GoTrue y PostgreSQL se alcanzan por nombre de servicio. Solo usa valores
// de prueba inyectados por entorno; nunca imprime secretos ni tokens.
import { createHash, createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import pg from "pg";

const databaseHost = process.env.PGHOST ?? "postgres";
const databasePort = Number(process.env.PGPORT ?? "5432");
const databaseName = process.env.POSTGRES_DB ?? "superrestaurant";
const databaseUser = process.env.POSTGRES_USER ?? "postgres";
const databasePassword = required("POSTGRES_PASSWORD");
const caCertPath = process.env.CA_CERT_PATH ?? "/certs/root.crt";
const gotrueUrl = (process.env.GOTRUE_URL ?? "http://gotrue:9999").replace(/\/+$/u, "");
const jwtSecret = required("GOTRUE_JWT_SECRET");
const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY ?? "";
const email = required("SMOKE_EMAIL").trim().toLowerCase();
const password = required("SMOKE_PASSWORD");
const restaurantName = "Compose Smoke";
const branchName = "Sucursal Smoke";
const timeZone = "America/Hermosillo";
const currency = "MXN";

function required(name) {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") throw new Error(`${name} is required`);
  return value;
}

function base64url(value) {
  return Buffer.from(value).toString("base64url");
}

/** JWT HS256 de service_role firmado con el secreto de GoTrue (solo vive en memoria). */
function serviceRoleToken() {
  const issuedAt = Math.floor(Date.now() / 1_000);
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64url(JSON.stringify({
    aud: "authenticated",
    exp: issuedAt + 3_600,
    iat: issuedAt,
    iss: "supabase",
    role: "service_role",
  }));
  const signature = createHmac("sha256", jwtSecret).update(`${header}.${payload}`).digest("base64url");
  return `${header}.${payload}.${signature}`;
}

function adminHeaders() {
  return {
    apikey: publishableKey,
    authorization: `Bearer ${serviceRoleToken()}`,
    "content-type": "application/json",
  };
}

async function readJson(response) {
  const text = await response.text();
  if (text === "") return {};
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

async function findUserId(targetEmail) {
  const response = await fetch(`${gotrueUrl}/admin/users?page=1&per_page=1000`, { headers: adminHeaders() });
  if (!response.ok) throw new Error(`GoTrue list users -> HTTP ${response.status}`);
  const body = await readJson(response);
  const users = Array.isArray(body.users) ? body.users : [];
  const match = users.find((user) => typeof user?.email === "string" && user.email.toLowerCase() === targetEmail);
  return typeof match?.id === "string" ? match.id : undefined;
}

/** Crea el usuario por la API admin de GoTrue (email confirmado) o reutiliza el existente. */
async function ensureUser() {
  const create = await fetch(`${gotrueUrl}/admin/users`, {
    body: JSON.stringify({ app_metadata: { provider: "email", providers: ["email"] }, email, email_confirm: true, password }),
    headers: adminHeaders(),
    method: "POST",
  });
  if (create.ok) {
    const created = await readJson(create);
    const id = typeof created.id === "string" ? created.id : created.user?.id;
    if (typeof id === "string") return id;
    throw new Error("GoTrue admin create no devolvió id");
  }
  const existing = await findUserId(email);
  if (existing === undefined) {
    const detail = (await create.text()).slice(0, 300);
    throw new Error(`GoTrue admin create -> HTTP ${create.status}: ${detail}`);
  }
  const update = await fetch(`${gotrueUrl}/admin/users/${encodeURIComponent(existing)}`, {
    body: JSON.stringify({ email_confirm: true, password }),
    headers: adminHeaders(),
    method: "PUT",
  });
  if (!update.ok) throw new Error(`GoTrue admin update -> HTTP ${update.status}`);
  return existing;
}

async function main() {
  const client = new pg.Client({
    host: databaseHost,
    port: databasePort,
    user: databaseUser,
    password: databasePassword,
    database: databaseName,
    ssl: {
      ca: readFileSync(caCertPath, "utf8"),
      rejectUnauthorized: true,
      servername: databaseHost,
    },
  });
  await client.connect();
  try {
    const userId = await ensureUser();
    console.log("[seed] usuario de prueba asegurado");

    await client.query("begin");
    try {
      await client.query(
        "insert into app.system_admins(user_id, granted_by, grant_reason) values ($1, $1, 'OL-73 CI compose smoke') on conflict (user_id) do nothing",
        [userId],
      );

      const existingRestaurant = await client.query(
        "select id from app.restaurants where lower(name) = lower($1) limit 1",
        [restaurantName],
      );
      if (existingRestaurant.rows.length === 0) {
        const requestHash = createHash("sha256").update(`${email}:${restaurantName}:${branchName}`).digest("hex");
        const provisioned = await client.query(
          `select app_private.provision_system_restaurant(
            $1::uuid, $2::uuid, $3::text, $4::uuid, $5::text,
            $6::text, $7::text, $8::text, $9::text, 'development_minimal_v1'
          ) as result`,
          [userId, userId, email, randomUUID(), requestHash, restaurantName, timeZone, currency, branchName],
        );
        const result = provisioned.rows[0]?.result;
        if (result?.status !== "invitation_pending") {
          throw new Error(`provision_system_restaurant devolvió ${JSON.stringify(result)}`);
        }
      } else {
        console.log("[seed] restaurante de prueba ya existía; se reutiliza");
      }

      const product = await client.query(
        `select id, restaurant_id, catalog_id
           from app.menu_products
          where restaurant_id = (select id from app.restaurants where lower(name) = lower($1) limit 1)
            and name = 'Pizza de prueba'
          limit 1`,
        [restaurantName],
      );
      const row = product.rows[0];
      if (row === undefined) throw new Error("No se encontró el producto sembrado por provision_system_restaurant");

      await client.query(
        "update app.menu_products set unit_price_minor = 15000 where restaurant_id = $1 and catalog_id = $2 and id = $3",
        [row.restaurant_id, row.catalog_id, row.id],
      );
      const variant = await client.query(
        `select id from app.menu_product_variants
          where restaurant_id = $1 and catalog_id = $2 and product_id = $3 and lower(name) = 'grande'
          limit 1`,
        [row.restaurant_id, row.catalog_id, row.id],
      );
      if (variant.rows.length === 0) {
        await client.query(
          `insert into app.menu_product_variants(
             restaurant_id, catalog_id, product_id, id, name, sku, unit_price_minor, active, display_order
           ) values ($1, $2, $3, $4, 'Grande', null, 15000, true, 0)`,
          [row.restaurant_id, row.catalog_id, row.id, randomUUID()],
        );
      }
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    }
    console.log("[seed] restaurante, sucursal y catálogo listos");
  } finally {
    await client.end().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(`[seed] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
