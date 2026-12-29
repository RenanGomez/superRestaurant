import assert from "node:assert/strict";
import test from "node:test";

import type { CustomerOpenCaptureAddressV1, CustomerRecentOrderV1 } from "@super-restaurant/shared-types";

import {
  ACTIVITY_PERIOD_LABELS,
  activityPeriodRange,
  buildActivityOrderRows,
  defaultActivityState,
  filterOrdersByPeriod,
  formatActivityDateTime,
  formatOpenCaptureAddress,
  formatOpenCapturePhone,
  formatOpenCapturesRange,
  paginateOpenCaptures,
  parseActivityPersistedState,
} from "./customer-activity.js";

const address: CustomerOpenCaptureAddressV1 = {
  label: "Casa",
  locality: "Navojoa",
  neighborhood: "Centro",
  postalCode: "85800",
  region: "Sonora",
  streetLine: "Calle 5 123",
  unit: "B",
};

const captures = [
  { captureDraftId: "a", createdAt: "2026-12-18T10:00:00.000Z" },
  { captureDraftId: "b", createdAt: "2026-12-19T10:00:00.000Z" },
  { captureDraftId: "c", createdAt: "2026-12-17T10:00:00.000Z" },
  { captureDraftId: "d", createdAt: "2026-12-16T10:00:00.000Z" },
  { captureDraftId: "e", createdAt: "2026-12-15T10:00:00.000Z" },
  { captureDraftId: "f", createdAt: "2026-12-14T10:00:00.000Z" },
];

test("activity periods use branch calendar dates and all is unbounded", () => {
  const now = new Date("2026-12-19T20:00:00.000Z");
  assert.deepEqual(activityPeriodRange("7d", now, "America/Hermosillo"), { from: "2026-12-13", to: "2026-12-19" });
  assert.deepEqual(activityPeriodRange("30d", now, "America/Hermosillo"), { from: "2026-11-20", to: "2026-12-19" });
  assert.equal(activityPeriodRange("all", now, "America/Hermosillo"), undefined);
  assert.equal(ACTIVITY_PERIOD_LABELS.all, "Ver todo el historial");
});

test("open captures paginate newest first with configurable sizes and visible range", () => {
  const first = paginateOpenCaptures(captures, 1, 5);
  assert.deepEqual(first.items.map((item) => item.captureDraftId), ["b", "a", "c", "d", "e"]);
  assert.equal(first.total, 6);
  assert.equal(first.totalPages, 2);
  assert.equal(first.hasPrevious, false);
  assert.equal(first.hasNext, true);
  assert.equal(formatOpenCapturesRange(first), "1–5 de 6");

  const second = paginateOpenCaptures(captures, 2, 5);
  assert.deepEqual(second.items.map((item) => item.captureDraftId), ["f"]);
  assert.equal(second.hasPrevious, true);
  assert.equal(second.hasNext, false);
  assert.equal(formatOpenCapturesRange(second), "6–6 de 6");

  const allTen = paginateOpenCaptures(captures, 1, 10);
  assert.equal(allTen.totalPages, 1);
  assert.equal(allTen.items.length, 6);
  assert.equal(formatOpenCapturesRange(paginateOpenCaptures([], 1, 5)), "0 de 0");
});

test("open capture phone and address never show placeholders or invented values", () => {
  assert.equal(formatOpenCapturePhone("644 123 4567"), "644 123 4567");
  assert.equal(formatOpenCapturePhone("6622751352"), "662 275 1352");
  assert.equal(formatOpenCapturePhone("+52 662 275 1352"), "+52 662 275 1352");
  assert.equal(formatOpenCapturePhone(null), "Sin teléfono capturado");
  assert.equal(formatOpenCapturePhone("  "), "Sin teléfono capturado");
  assert.equal(formatOpenCaptureAddress(address), "Calle 5 123 B, Centro, Navojoa");
  assert.equal(formatOpenCaptureAddress(null), "Sin dirección capturada");
});

test("history rows filter by the same selected calendar range and keep real item data", () => {
  const order = (orderId: string, confirmedAt: string, productName: string): CustomerRecentOrderV1 => ({
    confirmedAt,
    currency: "MXN",
    fulfillmentChannel: "delivery",
    items: [{ modifiers: [], orderItemId: `item-${orderId}`, productId: `product-${orderId}`, productName,
      quantity: 2, status: "delivered", unit: "pieza", unitPriceMinor: 1000 }],
    orderId,
    status: "closed",
  });
  const orders = [
    order("1", "2026-12-19T18:00:00.000Z", "Tacos"),
    order("2", "2026-11-01T18:00:00.000Z", "Pizza"),
  ];
  const filtered = filterOrdersByPeriod(orders, { from: "2026-12-13", to: "2026-12-19" }, "America/Hermosillo");
  assert.deepEqual(filtered.map((entry) => entry.orderId), ["1"]);
  assert.deepEqual(filterOrdersByPeriod(orders, undefined, "America/Hermosillo").map((entry) => entry.orderId), ["1", "2"]);
  const rows = buildActivityOrderRows(filtered, "America/Hermosillo");
  assert.equal(rows[0]?.itemsSummary, "2× Tacos");
  assert.equal(rows[0]?.articles, 2);
  assert.equal(rows[0]?.channel, "Domicilio");
  assert.match(formatActivityDateTime("2026-12-19T18:00:00.000Z", "America/Hermosillo"), /2026/u);
});

test("persisted activity state restores tab and page and rejects invalid values", () => {
  assert.deepEqual(defaultActivityState(), { page: 1, pageSize: 5, period: "30d", tab: "captures" });
  assert.deepEqual(parseActivityPersistedState(JSON.stringify({ page: 3, pageSize: 10, period: "90d", tab: "history" })),
    { page: 3, pageSize: 10, period: "90d", tab: "history" });
  assert.equal(parseActivityPersistedState("not-json"), undefined);
  assert.equal(parseActivityPersistedState(JSON.stringify({ page: 0, pageSize: 10, period: "30d", tab: "history" })), undefined);
  assert.equal(parseActivityPersistedState(JSON.stringify({ page: 1, pageSize: 7, period: "30d", tab: "history" })), undefined);
});
