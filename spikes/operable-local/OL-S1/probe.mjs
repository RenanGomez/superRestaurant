import { createHmac, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";

const baseUrl = (process.env.GOTRUE_URL ?? "http://127.0.0.1:9999").replace(/\/+$/u, "");
const jwtSecret = process.env.GOTRUE_JWT_SECRET;
const databaseUrl = process.env.PROBE_DATABASE_URL ?? process.env.DATABASE_URL;
const psqlBin = process.env.PSQL_BIN ?? "psql";

if (!jwtSecret || jwtSecret.length < 32) {
  console.error("FAIL config: GOTRUE_JWT_SECRET env var (>= 32 bytes) is required");
  process.exit(1);
}

function b64url(input) {
  return Buffer.from(input)
    .toString("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

function signHs256(payload, secret) {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const data = `${header}.${body}`;
  const sig = createHmac("sha256", secret)
    .update(data)
    .digest("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  return `${data}.${sig}`;
}

async function req(method, path, { token, body, headers = {} } = {}) {
  const reqHeaders = {
    Accept: "application/json",
    ...headers,
  };
  if (token) reqHeaders.Authorization = `Bearer ${token}`;
  if (body !== undefined) reqHeaders["Content-Type"] = "application/json";

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, ok: res.ok, json, text };
}

const now = Math.floor(Date.now() / 1000);
const serviceRoleJwt = signHs256(
  {
    role: "service_role",
    aud: "authenticated",
    iss: "supabase",
    iat: now,
    exp: now + 300,
  },
  jwtSecret,
);

const runTag = randomBytes(6).toString("hex");
const email = `ols1-${runTag}@example.test`;
const password1 = `P1-${randomBytes(12).toString("base64url")}!`;
const password2 = `P2-${randomBytes(12).toString("base64url")}!`;

let failures = 0;
function report(label, passed, detail) {
  if (!passed) failures += 1;
  console.log(`${passed ? "OK" : "FAIL"} ${label}: ${detail}`);
}

let userId = null;

try {
  // 0. Health check
  const health = await req("GET", "/health");
  report("0. health", health.status === 200, `HTTP ${health.status}`);

  // Signup disabled check
  const signup = await req("POST", "/signup", {
    body: { email: `signup-${runTag}@example.test`, password: password1 },
  });
  const signupRejected = signup.status >= 400 && signup.status < 500;
  report(
    "signup_disabled (POST /signup)",
    signupRejected,
    `HTTP ${signup.status} (${signup.json?.msg ?? signup.json?.error_description ?? signup.json?.error_code ?? "rejected"})`,
  );

  // 1. Admin creates user
  const create = await req("POST", "/admin/users", {
    token: serviceRoleJwt,
    body: {
      email,
      password: password1,
      email_confirm: true,
      user_metadata: { must_change_password: true },
    },
  });
  userId = create.json?.id ?? null;
  const createOk =
    create.status === 200 &&
    typeof userId === "string" &&
    create.json?.user_metadata?.must_change_password === true;
  report(
    "1. admin_create_user (POST /admin/users)",
    createOk,
    `HTTP ${create.status} user_metadata.must_change_password=${String(create.json?.user_metadata?.must_change_password)}`,
  );

  if (!userId) {
    throw new Error("Cannot continue without created user id");
  }

  // 2. Password grant
  const login = await req("POST", "/token?grant_type=password", {
    body: { email, password: password1 },
  });
  const access1 = login.json?.access_token ?? null;
  const refresh1 = login.json?.refresh_token ?? null;
  const loginOk = login.status === 200 && Boolean(access1) && Boolean(refresh1);
  report("2. password_grant (POST /token?grant_type=password)", loginOk, `HTTP ${login.status}`);

  // 3. Refresh with rotation + replay detection (family revocation)
  // Note: GoTrue intentionally allows a single retry of the immediate parent
  // of the active refresh token (network-loss idempotency). Rotating twice
  // (r1 -> r2 -> r3) and replaying r1 triggers family revocation + HTTP 400.
  const refreshA = await req("POST", "/token?grant_type=refresh_token", {
    body: { refresh_token: refresh1 },
  });
  const refresh2 = refreshA.json?.refresh_token ?? null;
  const rotated1 = refreshA.status === 200 && Boolean(refresh2) && refresh2 !== refresh1;

  const refreshB = await req("POST", "/token?grant_type=refresh_token", {
    body: { refresh_token: refresh2 },
  });
  const access3 = refreshB.json?.access_token ?? null;
  const refresh3 = refreshB.json?.refresh_token ?? null;
  const rotated2 = refreshB.status === 200 && Boolean(access3) && Boolean(refresh3) && refresh3 !== refresh2;

  const reuse = await req("POST", "/token?grant_type=refresh_token", {
    body: { refresh_token: refresh1 },
  });
  const reuseRejected = reuse.status >= 400 && reuse.status < 500;

  const familyRevoked = await req("POST", "/token?grant_type=refresh_token", {
    body: { refresh_token: refresh3 },
  });
  const familyRejected = familyRevoked.status >= 400 && familyRevoked.status < 500;

  report(
    "3. refresh_rotation (POST /token?grant_type=refresh_token)",
    rotated1 && rotated2 && reuseRejected && familyRejected,
    `r1->r2=HTTP ${refreshA.status} r2->r3=HTTP ${refreshB.status} replay_r1=HTTP ${reuse.status} revoked_r3=HTTP ${familyRevoked.status}`,
  );

  // 4. GET /user with access token + API JWT verification contract
  // Re-login after family revocation to get a clean active session.
  const loginClean = await req("POST", "/token?grant_type=password", {
    body: { email, password: password1 },
  });
  const activeAccess = loginClean.json?.access_token ?? null;
  const activeRefresh = loginClean.json?.refresh_token ?? null;

  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
  const jwtParts = typeof activeAccess === "string" ? activeAccess.split(".") : [];
  let jwtVerified = false;
  let jwtDiag = "malformed";
  if (jwtParts.length === 3) {
    const header = JSON.parse(Buffer.from(jwtParts[0], "base64url").toString("utf8"));
    const expectedSig = createHmac("sha256", jwtSecret)
      .update(`${jwtParts[0]}.${jwtParts[1]}`)
      .digest("base64")
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
    const claims = JSON.parse(Buffer.from(jwtParts[1], "base64url").toString("utf8"));
    const sigOk = expectedSig === jwtParts[2];
    const subOk = claims.sub === userId;
    const roleOk = claims.role === "authenticated";
    const expOk = typeof claims.exp === "number" && typeof claims.iat === "number" && claims.exp > claims.iat;
    jwtVerified = header.alg === "HS256" && sigOk && subOk && roleOk && expOk;
    jwtDiag = `alg=${header.alg} sig=${sigOk} sub=${subOk} role=${claims.role ?? "none"} exp=${expOk}`;
  }

  const userRes = await req("GET", "/user", {
    token: activeAccess,
    headers: { apikey: "sb_publishable_spike_test" },
  });
  const userOk =
    userRes.status === 200 &&
    userRes.json?.id === userId &&
    uuidPattern.test(userRes.json?.id ?? "") &&
    userRes.json?.email === email &&
    jwtVerified;
  report(
    "4. get_user (GET /user)",
    userOk,
    `HTTP ${userRes.status} id_match=${String(userRes.json?.id === userId)} jwt(${jwtDiag})`,
  );

  // 5. POST /logout -> /user must fail OR refresh must be revoked
  const logoutRes = await req("POST", "/logout", {
    token: activeAccess,
  });
  const afterLogoutUser = await req("GET", "/user", {
    token: activeAccess,
  });
  const afterLogoutRefresh = await req("POST", "/token?grant_type=refresh_token", {
    body: { refresh_token: activeRefresh },
  });
  const logoutOk =
    (logoutRes.status === 204 || logoutRes.status === 200) &&
    (afterLogoutUser.status >= 400 || afterLogoutRefresh.status >= 400);
  report(
    "5. logout (POST /logout)",
    logoutOk,
    `logout=HTTP ${logoutRes.status} user_after=HTTP ${afterLogoutUser.status} refresh_after=HTTP ${afterLogoutRefresh.status}`,
  );

  // 6. Admin updates password and deletes user
  const updateRes = await req("PUT", `/admin/users/${userId}`, {
    token: serviceRoleJwt,
    body: { password: password2, user_metadata: { must_change_password: false } },
  });
  const loginNewPwd = await req("POST", "/token?grant_type=password", {
    body: { email, password: password2 },
  });
  const deleteRes = await req("DELETE", `/admin/users/${userId}`, {
    token: serviceRoleJwt,
  });
  const afterDeleteLogin = await req("POST", "/token?grant_type=password", {
    body: { email, password: password2 },
  });
  const adminLifecycleOk =
    updateRes.status === 200 &&
    loginNewPwd.status === 200 &&
    deleteRes.status === 200 &&
    afterDeleteLogin.status >= 400;
  report(
    "6. admin_update_and_delete (PUT/DELETE /admin/users/:id)",
    adminLifecycleOk,
    `put=HTTP ${updateRes.status} login_new=HTTP ${loginNewPwd.status} delete=HTTP ${deleteRes.status} login_after_del=HTTP ${afterDeleteLogin.status}`,
  );
  if (deleteRes.status === 200) userId = null;

  // SQL inspection for OL-S2 (auth.uid(), auth.jwt(), auth.role(), tables in auth)
  if (databaseUrl) {
    const fnQuery = `
      SELECT p.proname
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'auth' AND p.proname IN ('uid', 'jwt', 'role')
      ORDER BY p.proname;
    `;
    const fnRes = spawnSync(psqlBin, [databaseUrl, "-t", "-A", "-c", fnQuery], {
      encoding: "utf8",
      windowsHide: true,
    });
    if (fnRes.status !== 0) {
      report("sql_auth_functions", false, `psql exited ${fnRes.status}: ${fnRes.stderr.trim()}`);
    } else {
      const fns = new Set(fnRes.stdout.split(/\r?\n/u).map((s) => s.trim()).filter(Boolean));
      const uidState = fns.has("uid") ? "present" : "absent";
      const jwtState = fns.has("jwt") ? "present" : "absent";
      const roleState = fns.has("role") ? "present" : "absent";
      console.log(`auth.uid() = ${uidState}`);
      console.log(`auth.jwt() = ${jwtState}`);
      console.log(`auth.role() = ${roleState}`);
      if (!fns.has("uid")) failures += 1;
    }

    const tblQuery = `
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = 'auth'
      ORDER BY tablename;
    `;
    const tblRes = spawnSync(psqlBin, [databaseUrl, "-t", "-A", "-c", tblQuery], {
      encoding: "utf8",
      windowsHide: true,
    });
    if (tblRes.status === 0) {
      const tables = tblRes.stdout.split(/\r?\n/u).map((s) => s.trim()).filter(Boolean);
      console.log(`auth_tables (${tables.length}): ${tables.join(", ")}`);
    } else {
      report("sql_auth_tables", false, `psql exited ${tblRes.status}`);
    }
  } else {
    console.log("WARN sql_check: DATABASE_URL not set; skipped auth.uid() inspection");
  }
} catch (err) {
  failures += 1;
  console.error(`FAIL unexpected: ${err instanceof Error ? err.message : String(err)}`);
  if (userId) {
    try {
      await req("DELETE", `/admin/users/${userId}`, { token: serviceRoleJwt });
    } catch {
      // best-effort cleanup
    }
  }
}

process.exit(failures === 0 ? 0 : 1);
