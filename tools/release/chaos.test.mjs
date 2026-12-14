import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  classifyProcesses,
  collectLogTails,
  countStatusPage,
  isRetryableLoginStatus,
  parseArgs,
  parseWindowsProcessList,
  summarizeCounts,
} from "./chaos.mjs";

const installDir = "C:\\superRestaurant";
const dataDir = "C:\\superRestaurant\\data";

test("parseWindowsProcessList accepts a single object and an array", () => {
  const single = parseWindowsProcessList(
    JSON.stringify({ ProcessId: 7, Name: "postgres.exe", CommandLine: "postgres -D ..." }),
  );
  assert.deepEqual(single, [{ pid: 7, name: "postgres.exe", commandLine: "postgres -D ..." }]);
  const list = parseWindowsProcessList(
    JSON.stringify([
      { ProcessId: 1, Name: "node.exe", CommandLine: "api\\dist\\main.js" },
      { ProcessId: 2, Name: "node.exe", CommandLine: "local-host\\dist\\index.js start" },
    ]),
  );
  assert.equal(list.length, 2);
  assert.deepEqual(parseWindowsProcessList(""), []);
});

test("classifyProcesses maps the install processes to the drill roles", () => {
  const processes = [
    { pid: 10, name: "postgres.exe", commandLine: `"${installDir}\\runtime\\pgsql\\bin\\postgres.exe" -D "${dataDir}\\pgdata"` },
    { pid: 20, name: "node.exe", commandLine: `"${installDir}\\runtime\\node\\node.exe" "${installDir}\\app\\current\\api\\dist\\main.js"` },
    { pid: 21, name: "node.exe", commandLine: `node "${installDir}\\app\\current\\web\\server.js"` },
    { pid: 22, name: "node.exe", commandLine: `node "${installDir}\\app\\current\\kds\\server.js"` },
    { pid: 30, name: "node.exe", commandLine: `node "${installDir}\\app\\current\\local-host\\dist\\index.js" start --data-dir "${dataDir}"` },
    { pid: 40, name: "gotrue.exe", commandLine: `"${installDir}\\runtime\\gotrue\\gotrue.exe" serve` },
    { pid: 50, name: "caddy.exe", commandLine: `"${installDir}\\runtime\\caddy\\caddy.exe" run --config "${dataDir}\\config\\Caddyfile"` },
    { pid: 60, name: "node.exe", commandLine: "C:\\other\\app.js" },
  ];
  const roles = classifyProcesses(processes, { installDir, dataDir });
  assert.deepEqual(roles.postgres, [10]);
  assert.deepEqual(roles.api, [20]);
  assert.deepEqual(roles.web, [21]);
  assert.deepEqual(roles.kds, [22]);
  assert.deepEqual(roles.supervisor, [30]);
  assert.deepEqual(roles.gotrue, [40]);
  assert.deepEqual(roles.caddy, [50]);
});

test("countStatusPage counts the healthy and broken markers of /estado", () => {
  const html = [
    'title="postgreSQL: En marcha"',
    'title="API: En marcha"',
    'title="web: En marcha"',
    'title="KDS: En marcha"',
    'title="autorizaciA3n: En marcha"',
    'title="gateway: En marcha"',
  ].join("\n");
  assert.deepEqual(countStatusPage(html), { up: 6, broken: 0 });
  assert.deepEqual(countStatusPage('title="API: Con problemas" title="web: Detenido"'), { up: 0, broken: 2 });
});

test("summarizeCounts reports lost operations per critical table", () => {
  const baseline = { "app.orders": 3, "app.customers": 2, "app.payments": 1 };
  const current = { "app.orders": 3, "app.customers": 1, "app.payments": 1 };
  const summary = summarizeCounts(baseline, current);
  assert.equal(summary.lost, 1);
  assert.deepEqual(summary.tables["app.customers"], { before: 2, after: 1 });
  assert.deepEqual(summary.tables["app.orders"], { before: 3, after: 3 });
  const restored = summarizeCounts(baseline, baseline);
  assert.equal(restored.lost, 0);
});

test("isRetryableLoginStatus only retries warm-up and throttling responses", () => {
  assert.equal(isRetryableLoginStatus(0), true);
  assert.equal(isRetryableLoginStatus(429), true);
  assert.equal(isRetryableLoginStatus(500), true);
  assert.equal(isRetryableLoginStatus(503), true);
  assert.equal(isRetryableLoginStatus(401), false);
  assert.equal(isRetryableLoginStatus(400), false);
  assert.equal(isRetryableLoginStatus(200), false);
});

test("collectLogTails keeps the tail of each installed service log", () => {
  const installDir = mkdtempSync(join(tmpdir(), "chaos-logs-"));
  try {
    const logsDir = join(installDir, "data", "logs");
    mkdirSync(logsDir, { recursive: true });
    writeFileSync(join(logsDir, "gotrue.log"), Array.from({ length: 70 }, (_, i) => `line ${i + 1}`).join("\n"));
    writeFileSync(join(logsDir, "ignored.txt"), "not a log");
    const tails = collectLogTails(installDir, { maxLines: 3 });
    assert.deepEqual(Object.keys(tails), ["gotrue.log"]);
    assert.deepEqual(tails["gotrue.log"], ["line 68", "line 69", "line 70"]);
    assert.deepEqual(collectLogTails(join(installDir, "missing")), {});
  } finally {
    rmSync(installDir, { recursive: true, force: true });
  }
});

test("parseArgs keeps the documented defaults and reads flags", () => {
  assert.deepEqual(parseArgs([]), {
    installDir: "C:\\superRestaurant",
    state: "operable-local-state.json",
    out: "chaos-report.json",
    timeoutSeconds: 240,
  });
  assert.deepEqual(
    parseArgs(["--install-dir", "D:\\sr", "--state", "s.json", "--out", "r.json", "--timeout-seconds", "90"]),
    { installDir: "D:\\sr", state: "s.json", out: "r.json", timeoutSeconds: 90 },
  );
  assert.throws(() => parseArgs(["--nope"]), /unknown argument/u);
});
