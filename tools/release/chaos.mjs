// OL-83 (M-32) resilience drill over the installed package.
//
// Kills PostgreSQL, the API and the whole supervisor of a real
// `superRestaurant` install, waits for automatic recovery, restarts the
// product, restores a backup and proves that durable operations survive.
//
// Usage:
//   node tools/release/chaos.mjs --install-dir C:\superRestaurant \
//     --state operable-local-state.json --out chaos-report.json
//
// Only loopback services of the local install are touched; no remote
// service, credential or production database is involved.
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const STATUS_PAGE_URL = "http://127.0.0.1:8440/estado";
const CRITICAL_TABLES = [
  "app.customers",
  "app.customer_phones",
  "app.customer_command_events",
  "app.orders",
  "app.order_audit_events",
  "app.payments",
  "app.cash_movements",
  "app.cash_register_sessions",
  "app.order_fulfillment_snapshots",
  "app.order_command_events",
];

export function parseArgs(argv) {
  const args = {
    installDir: "C:\\superRestaurant",
    state: "operable-local-state.json",
    out: "chaos-report.json",
    timeoutSeconds: 240,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--install-dir") args.installDir = argv[++index];
    else if (value === "--state") args.state = argv[++index];
    else if (value === "--out") args.out = argv[++index];
    else if (value === "--timeout-seconds") args.timeoutSeconds = Number(argv[++index]);
    else throw new Error(`unknown argument: ${value}`);
  }
  return args;
}

function requestJson({ secure, host, port, path, method = "GET", headers = {}, body, ca, timeoutMs = 30_000 }) {
  const transport = secure ? httpsRequest : httpRequest;
  return new Promise((resolveRequest, rejectRequest) => {
    const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const request = transport(
      {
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
        timeout: timeoutMs,
      },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let parsed = null;
          try {
            parsed = text === "" ? null : JSON.parse(text);
          } catch {
            parsed = text;
          }
          resolveRequest({ status: response.statusCode ?? 0, body: parsed });
        });
      },
    );
    request.on("timeout", () => request.destroy(new Error("request timeout")));
    request.on("error", rejectRequest);
    if (payload !== undefined) request.write(payload);
    request.end();
  });
}

function runCommand(command, args, options = {}) {
  return new Promise((resolveRun) => {
    execFile(
      command,
      args,
      { timeout: options.timeoutMs ?? 120_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        resolveRun({
          exitCode: error === null ? 0 : (typeof error.code === "number" ? error.code : 1),
          stdout: String(stdout ?? ""),
          stderr: String(stderr ?? ""),
        });
      },
    );
  });
}

export function parseWindowsProcessList(raw) {
  const text = String(raw ?? "").trim();
  if (text === "") return [];
  const parsed = JSON.parse(text);
  const items = Array.isArray(parsed) ? parsed : [parsed];
  return items
    .filter((item) => item && typeof item.ProcessId === "number")
    .map((item) => ({
      pid: item.ProcessId,
      name: String(item.Name ?? ""),
      commandLine: String(item.CommandLine ?? ""),
    }));
}

/** Splits the live process table into the roles the drill kills. */
export function classifyProcesses(processes, { installDir, dataDir }) {
  const normalizedInstall = resolve(installDir).toLowerCase().replaceAll("/", "\\");
  const normalizedData = resolve(dataDir).toLowerCase().replaceAll("/", "\\");
  const roles = { postgres: [], api: [], web: [], kds: [], gotrue: [], caddy: [], supervisor: [] };
  for (const item of processes) {
    const command = item.commandLine.toLowerCase().replaceAll("/", "\\");
    if (!command.includes(normalizedInstall) && !command.includes(normalizedData)) continue;
    const name = item.name.toLowerCase();
    if (name === "postgres.exe" || command.includes("postgres.exe")) {
      if (command.includes(normalizedData)) roles.postgres.push(item.pid);
      continue;
    }
    if (name === "gotrue.exe" || command.includes("gotrue.exe")) {
      roles.gotrue.push(item.pid);
      continue;
    }
    if (name === "caddy.exe" || command.includes("caddy.exe")) {
      roles.caddy.push(item.pid);
      continue;
    }
    if (command.includes("local-host\\dist\\index.js") && /(^|\s)start(\s|$)/u.test(command)) {
      roles.supervisor.push(item.pid);
      continue;
    }
    if (command.includes("\\api\\dist\\main.js")) roles.api.push(item.pid);
    else if (command.includes("\\web\\server.js")) roles.web.push(item.pid);
    else if (command.includes("\\kds\\server.js")) roles.kds.push(item.pid);
  }
  return roles;
}

export function countStatusPage(html) {
  const text = String(html ?? "");
  const up = (text.match(/: En marcha"/gu) ?? []).length;
  const broken = (text.match(/Con problemas"|Detenido"/gu) ?? []).length;
  return { up, broken };
}

export function summarizeCounts(baseline, current) {
  const tables = {};
  let lost = 0;
  for (const table of CRITICAL_TABLES) {
    const before = baseline?.[table] ?? 0;
    const after = current?.[table] ?? 0;
    tables[table] = { before, after };
    if (after < before) lost += before - after;
  }
  return { tables, lost };
}

async function listProcesses() {
  const script =
    "Get-CimInstance Win32_Process | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress";
  const result = await runCommand(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
    { timeoutMs: 60_000 },
  );
  if (result.exitCode !== 0) throw new Error(`process list failed: ${result.stderr.slice(0, 300)}`);
  return parseWindowsProcessList(result.stdout);
}

async function killPids(pids) {
  for (const pid of pids) {
    await runCommand("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { timeoutMs: 30_000 });
  }
}

async function waitForNoProcesses(predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last = [];
  while (Date.now() < deadline) {
    last = predicate(await listProcesses());
    if (last.length === 0) return true;
    await sleep(500);
  }
  return false;
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

async function readStatusPage() {
  return new Promise((resolvePage) => {
    const request = httpRequest(STATUS_PAGE_URL, { timeout: 5_000, agent: false }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolvePage({ ok: response.statusCode === 200, html: Buffer.concat(chunks).toString("utf8") }));
    });
    request.on("timeout", () => request.destroy(new Error("status timeout")));
    request.on("error", () => resolvePage({ ok: false, html: "" }));
    request.end();
  });
}

async function waitForHealthy(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let snapshot = { up: 0, broken: 0 };
  while (Date.now() < deadline) {
    const page = await readStatusPage();
    if (page.ok) {
      snapshot = countStatusPage(page.html);
      if (snapshot.up >= 6 && snapshot.broken === 0) return { ok: true, ...snapshot };
    }
    await sleep(1_000);
  }
  return { ok: false, ...snapshot };
}

/**
 * A 5xx (or a dropped connection) right after a restart means the service is
 * still warming up: `/health` answers before GoTrue's database pool is usable.
 * A 4xx is a real credential/permission problem and must not be retried.
 */
export function isRetryableLoginStatus(status) {
  return status === 0 || status === 429 || status >= 500;
}

/** Keeps only the tail of each installed service log so a failure is diagnosable. */
export function collectLogTails(installDir, { maxLines = 60 } = {}) {
  const logsDir = join(installDir, "data", "logs");
  let names = [];
  try {
    names = readdirSync(logsDir).filter((name) => name.endsWith(".log"));
  } catch {
    return {};
  }
  const tails = {};
  for (const name of names) {
    try {
      const lines = readFileSync(join(logsDir, name), "utf8").split(/\r?\n/u).filter(Boolean);
      tails[name] = lines.slice(-maxLines);
    } catch {
      continue;
    }
  }
  return tails;
}

async function apiHealth({ ports, ca }) {
  try {
    const response = await requestJson({
      secure: true,
      host: "localhost",
      port: ports.api,
      path: "/health",
      ca,
      timeoutMs: 8_000,
    });
    return response.status === 200;
  } catch {
    return false;
  }
}

function installBinary(installDir, ...parts) {
  return join(installDir, ...parts);
}

async function runLocalHostCli({ installDir, dataDir, node, argv }) {
  const entryCandidates = [
    installBinary(installDir, "app", "current", "local-host", "dist", "index.js"),
    installBinary(installDir, "app", "current", "local-host", "dist", "index.js"),
  ];
  const entry = entryCandidates.find((candidate) => {
    try {
      readFileSync(candidate);
      return true;
    } catch {
      return false;
    }
  });
  if (entry === undefined) throw new Error(`local-host entry not found under ${installDir}`);
  return runCommand(node, [entry, ...argv, "--data-dir", dataDir], { timeoutMs: 900_000 });
}

/**
 * Logs in as the seeded manager. Right after a restart GoTrue may answer 500
 * while its database pool warms up, so retry until `timeoutMs`; a 4xx other
 * than 429 aborts immediately because retrying a bad credential would hide it.
 */
async function loginManager({ ports, timeoutMs = 30_000, attempts = [] }) {
  const deadline = Date.now() + timeoutMs;
  let last = "sin respuesta";
  while (true) {
    const at = new Date().toISOString();
    try {
      const response = await requestJson({
        secure: false,
        host: "127.0.0.1",
        port: ports.auth,
        path: "/token?grant_type=password",
        method: "POST",
        timeoutMs: 8_000,
        body: { email: "operable-local@invalid.test", password: "operable-local-only" },
      });
      const token = response.body?.access_token;
      if (response.status === 200 && typeof token === "string") {
        attempts.push({ at, status: 200 });
        return token;
      }
      const detail =
        response.body?.msg ?? response.body?.error_description ?? response.body?.error ?? undefined;
      last = detail === undefined ? `HTTP ${response.status}` : `HTTP ${response.status} ${detail}`;
      attempts.push({ at, status: response.status, ...(detail === undefined ? {} : { detail }) });
      if (!isRetryableLoginStatus(response.status)) {
        throw new Error(`GoTrue login rejected: ${last}`);
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("GoTrue login rejected")) throw error;
      last = error instanceof Error ? error.message : String(error);
      attempts.push({ at, error: last });
    }
    if (Date.now() + 1_000 > deadline) {
      throw new Error(`GoTrue login failed after ${attempts.length} attempts (last ${last})`);
    }
    await sleep(1_000);
  }
}

function customerProfilePayload({ scope, customerId, displayName }) {
  return {
    schemaVersion: 1,
    scope,
    customerId,
    expectedVersion: 0,
    eventId: randomUUID(),
    deviceId: randomUUID(),
    idempotencyKey: randomUUID(),
    occurredAt: new Date().toISOString(),
    displayName,
    phones: [],
  };
}

async function createCustomer({ ports, ca, token, scope, displayName }) {
  const customerId = randomUUID();
  const response = await requestJson({
    secure: true,
    host: "localhost",
    port: ports.api,
    path: "/api/v1/customers/profile",
    method: "POST",
    ca,
    headers: { authorization: `Bearer ${token}` },
    body: customerProfilePayload({ scope, customerId, displayName }),
  });
  if (response.status !== 200) {
    throw new Error(`customer create failed: HTTP ${response.status} ${JSON.stringify(response.body)}`);
  }
  return customerId;
}

async function customerExists({ ports, ca, token, scope, customerId }) {
  const response = await requestJson({
    secure: true,
    host: "localhost",
    port: ports.api,
    path: "/api/v1/customers/detail",
    method: "POST",
    ca,
    headers: { authorization: `Bearer ${token}` },
    body: { schemaVersion: 1, scope, customerId },
  });
  return response.status === 200;
}

async function snapshotCounts({ apiRequire, ports, secrets, ca }) {
  const { Client } = apiRequire("pg");
  const client = new Client({
    host: "127.0.0.1",
    port: ports.postgres,
    user: "postgres",
    password: secrets.postgresPassword,
    database: "superrestaurant",
    ssl: { ca, rejectUnauthorized: true },
  });
  await client.connect();
  try {
    const counts = {};
    for (const table of CRITICAL_TABLES) {
      const result = await client.query(`select count(*)::int as count from ${table}`);
      counts[table] = result.rows[0]?.count ?? 0;
    }
    return counts;
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function readInstall(installDir) {
  const config = JSON.parse(readFileSync(join(installDir, "data", "config", "install.json"), "utf8"));
  const { readSecrets } = await import(pathToFileURL(join(ROOT, "apps", "local-host", "dist", "secrets.js")).href);
  const secrets = await readSecrets(join(installDir, "data", "config", "secrets.dat"));
  const ca = readFileSync(join(installDir, "data", "ca", "root.crt"));
  const nodeCandidates = [
    join(installDir, "runtime", "node", "node.exe"),
    process.execPath,
  ];
  const node = nodeCandidates.find((candidate) => {
    try {
      readFileSync(candidate);
      return true;
    } catch {
      return false;
    }
  });
  return { config, ports: config.ports, secrets, ca, node, dataDir: join(installDir, "data") };
}

async function startProduct(installDir) {
  const launcher = join(installDir, "Iniciar superRestaurant.bat");
  readFileSync(launcher);
  const child = spawn("cmd.exe", ["/c", launcher], {
    cwd: installDir,
    windowsHide: true,
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  return launcher;
}

async function stopProduct(installDir) {
  const stopper = join(installDir, "Detener.bat");
  const result = await runCommand("cmd.exe", ["/c", stopper], { timeoutMs: 120_000 });
  return result.exitCode === 0;
}

function phase(name, extra) {
  return { name, startedAt: new Date().toISOString(), ...extra };
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const installDir = resolve(args.installDir);
  const state = JSON.parse(readFileSync(resolve(args.state), "utf8"));
  const scope = { restaurantId: state.restaurantId, branchId: state.branchId };
  const install = await readInstall(installDir);
  const apiRequire = createRequire(join(ROOT, "apps", "api", "package.json"));
  const report = {
    status: "failed",
    runId: randomUUID().slice(0, 12),
    installDir,
    startedAt: new Date().toISOString(),
    phases: [],
    operationsLost: null,
    automaticRecovery: { postgres: false, api: false },
    fullRestart: false,
    backup: null,
    restore: null,
    authAttempts: [],
    stage: "baseline",
    errors: [],
  };

  const finish = (status) => {
    report.status = status;
    report.finishedAt = new Date().toISOString();
    try {
      report.logs = collectLogTails(installDir);
    } catch {
      // Diagnostics are best effort; the drill result must still be written.
    }
    writeFileSync(resolve(args.out), `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify({ status: report.status, out: resolve(args.out), runId: report.runId }));
  };

  try {
    const baselineHealth = await waitForHealthy(60_000);
    if (!baselineHealth.ok) throw new Error(`install is not healthy before the drill (${JSON.stringify(baselineHealth)})`);
    const token = await loginManager({ ...install, timeoutMs: 30_000, attempts: report.authAttempts });
    const tokenAfterRestart = { current: token };
    const baseline = await snapshotCounts({ apiRequire, ...install });

    const op1 = await createCustomer({
      ...install,
      token,
      scope,
      displayName: `Chaos drill ${report.runId} A`,
    });
    if (!(await customerExists({ ...install, token, scope, customerId: op1 }))) {
      throw new Error("the drill operation was not readable right after creation");
    }
    report.phases.push(phase("baseline", { customers: baseline["app.customers"] ?? 0, operation: op1 }));

    const backupRun = await runLocalHostCli({
      installDir,
      dataDir: install.dataDir,
      node: install.node,
      argv: ["backup"],
    });
    if (backupRun.exitCode !== 0) {
      throw new Error(`backup failed: ${backupRun.stderr.slice(0, 500)}`);
    }
    const backupLine = backupRun.stdout.trim().split(/\r?\n/u).filter(Boolean).at(-1) ?? "{}";
    const backup = JSON.parse(backupLine);
    report.backup = { filename: backup.filename, path: backup.path, sizeBytes: backup.sizeBytes };
    report.phases.push(phase("backup", report.backup));

    report.stage = "kill-postgres";
    const pgStart = Date.now();
    let processes = await listProcesses();
    let roles = classifyProcesses(processes, { installDir, dataDir: install.dataDir });
    if (roles.postgres.length === 0) throw new Error("no PostgreSQL process found for the install");
    await killPids(roles.postgres);
    const pgGone = await waitForNoProcesses(
      (items) => classifyProcesses(items, { installDir, dataDir: install.dataDir }).postgres,
      20_000,
    );
    const recoveredPg = await waitForHealthy(args.timeoutSeconds * 1_000);
    const apiUpAfterPg = await apiHealth(install);
    if (!pgGone || !recoveredPg.ok || !apiUpAfterPg) {
      throw new Error(`PostgreSQL did not recover automatically (${JSON.stringify(recoveredPg)})`);
    }
    // A fresh login proves GoTrue reconnected to the restarted database.
    await loginManager({ ...install, timeoutMs: 30_000, attempts: report.authAttempts });
    report.automaticRecovery.postgres = true;
    report.phases.push(
      phase("kill-postgres", { recoveredMs: Date.now() - pgStart, services: recoveredPg.up, automatic: true }),
    );

    report.stage = "kill-api";
    const apiStart = Date.now();
    processes = await listProcesses();
    roles = classifyProcesses(processes, { installDir, dataDir: install.dataDir });
    if (roles.api.length === 0) throw new Error("no API process found for the install");
    await killPids(roles.api);
    const recoveredApi = await waitForHealthy(args.timeoutSeconds * 1_000);
    if (!recoveredApi.ok) throw new Error(`the API did not recover automatically (${JSON.stringify(recoveredApi)})`);
    // And a real round trip against the API, not only the status page.
    if (!(await customerExists({ ...install, token, scope, customerId: op1 }))) {
      throw new Error("the API did not serve the drill operation after its automatic recovery");
    }
    report.automaticRecovery.api = true;
    report.phases.push(
      phase("kill-api", { recoveredMs: Date.now() - apiStart, services: recoveredApi.up, automatic: true }),
    );

    if (!(await customerExists({ ...install, token, scope, customerId: op1 }))) {
      throw new Error("the drill operation was lost after the service crash");
    }

    report.stage = "full-restart";
    const restartStart = Date.now();
    await stopProduct(installDir).catch(() => false);
    processes = await listProcesses();
    roles = classifyProcesses(processes, { installDir, dataDir: install.dataDir });
    await killPids([...roles.supervisor, ...roles.postgres, ...roles.api, ...roles.web, ...roles.kds, ...roles.gotrue, ...roles.caddy]);
    await waitForNoProcesses(
      (items) => {
        const current = classifyProcesses(items, { installDir, dataDir: install.dataDir });
        return [...current.supervisor, ...current.postgres, ...current.api];
      },
      30_000,
    );
    await startProduct(installDir);
    const restarted = await waitForHealthy(args.timeoutSeconds * 1_000);
    if (!restarted.ok) throw new Error(`product did not return after the full restart (${JSON.stringify(restarted)})`);
    tokenAfterRestart.current = await loginManager({
      ...install,
      timeoutMs: 90_000,
      attempts: report.authAttempts,
    });
    if (!(await customerExists({ ...install, token: tokenAfterRestart.current, scope, customerId: op1 }))) {
      throw new Error("the drill operation was lost after the full restart");
    }
    report.fullRestart = true;
    report.phases.push(phase("kill-supervisor-and-restart", { recoveredMs: Date.now() - restartStart, services: restarted.up }));

    const countsAfterCrash = await snapshotCounts({ apiRequire, ...install });
    const crashSummary = summarizeCounts(baseline, countsAfterCrash);
    const afterCrashLost = crashSummary.lost;

    await stopProduct(installDir).catch(() => false);
    await sleep(2_000);
    report.stage = "restore";
    const pgCtl = installBinary(installDir, "runtime", "pgsql", "bin", "pg_ctl.exe");
    const pgDataDir = join(install.dataDir, "pgdata");
    const pgStartRun = await runCommand(
      pgCtl,
      ["start", "-D", pgDataDir, "-l", join(install.dataDir, "logs", "postgres-restore.log"), "-w"],
      { timeoutMs: 90_000 },
    );
    if (pgStartRun.exitCode !== 0) {
      throw new Error(`PostgreSQL did not start for the restore: ${pgStartRun.stderr.slice(0, 500)}`);
    }
    const restoreRun = await runLocalHostCli({
      installDir,
      dataDir: install.dataDir,
      node: install.node,
      argv: ["restore", backup.path],
    });
    await runCommand(pgCtl, ["stop", "-D", pgDataDir, "-m", "fast", "-w"], { timeoutMs: 90_000 }).catch(
      () => undefined,
    );
    if (restoreRun.exitCode !== 0) {
      throw new Error(`restore failed: ${restoreRun.stderr.slice(0, 500)}`);
    }
    await startProduct(installDir);
    const restoredHealthy = await waitForHealthy(args.timeoutSeconds * 1_000);
    if (!restoredHealthy.ok) throw new Error(`product did not start after the restore (${JSON.stringify(restoredHealthy)})`);
    const restoredToken = await loginManager({ ...install, timeoutMs: 90_000, attempts: report.authAttempts });
    const restoredOperation = await customerExists({ ...install, token: restoredToken, scope, customerId: op1 });
    if (!restoredOperation) throw new Error("the backed-up operation is missing after the restore");
    report.restore = { filename: report.backup.filename, operationPresent: true, services: restoredHealthy.up };
    report.phases.push(phase("restore-backup", report.restore));

    report.stage = "verify";
    const countsAfterRestore = await snapshotCounts({ apiRequire, ...install });
    const restoreSummary = summarizeCounts(baseline, countsAfterRestore);
    report.operationsLost = afterCrashLost;
    report.restore.operationsLost = restoreSummary.lost;
    if (afterCrashLost !== 0 || restoreSummary.lost !== 0) {
      throw new Error(`lost operations: crash ${afterCrashLost}, restore ${restoreSummary.lost}`);
    }
    finish("passed");
  } catch (error) {
    report.errors.push(error instanceof Error ? error.message : String(error));
    finish("failed");
    process.exitCode = 1;
    return report;
  }
  return report;
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`CHAOS_DRILL_FAILED: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
