import assert from "node:assert/strict";
import test from "node:test";

import { ReportsError } from "../reports.js";
import {
  DASHBOARD_READ_FIELDS,
  buildDashboardReadLog,
  dashboardOutcome,
  type DashboardReadOutcome,
} from "./dashboard-observability.js";

const OUTCOMES: readonly DashboardReadOutcome[] = ["ok", "forbidden", "rejected", "unavailable"];

test("dashboard read log exposes exactly the six whitelisted fields and nothing else", () => {
  const log = buildDashboardReadLog({
    correlationId: "8f2f1b0e-1c1f-4c1f-9c1f-1c1f4c1f9c1f",
    restaurantId: "1e37ae13-8507-484c-969f-2176f77b7000",
    branchId: "23723e10-c0bf-49fd-9363-4f0e2c60e955",
    durationMs: 12.4,
    outcome: "ok",
  });
  assert.deepEqual(Object.keys(log).sort(), [...DASHBOARD_READ_FIELDS].sort());
  assert.deepEqual(Object.keys(log).sort(), [
    "branchId",
    "correlationId",
    "durationMs",
    "event",
    "outcome",
    "restaurantId",
  ]);
  assert.equal(Object.keys(log).length, DASHBOARD_READ_FIELDS.length);
  assert.equal(log.event, "dashboard.read");
});

test("dashboard read log keeps a round non-negative integer duration and a valid outcome", () => {
  for (const [input, expected] of [[12.4, 12], [12.5, 13], [-5, 0], [0, 0]] as const) {
    const log = buildDashboardReadLog({
      correlationId: "c",
      restaurantId: "r",
      branchId: "b",
      durationMs: input,
      outcome: "unavailable",
    });
    assert.equal(log.durationMs, expected);
    assert.ok(Number.isInteger(log.durationMs) && log.durationMs >= 0);
    assert.ok(OUTCOMES.includes(log.outcome as DashboardReadOutcome));
  }
});

test("dashboardOutcome maps reports errors to the outcome enum", () => {
  assert.equal(dashboardOutcome(new ReportsError("authorization")), "forbidden");
  assert.equal(dashboardOutcome(new ReportsError("request")), "rejected");
  assert.equal(dashboardOutcome(new ReportsError("range")), "unavailable");
  assert.equal(dashboardOutcome(new Error("boom")), "unavailable");
  assert.equal(dashboardOutcome("not-an-error"), "unavailable");
});
