import assert from "node:assert/strict";
import test from "node:test";

import { classifyProcesses, countStatusPage, parseArgs, parseWindowsProcessList, summarizeCounts } from "./chaos.mjs";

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
