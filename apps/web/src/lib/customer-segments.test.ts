import assert from "node:assert/strict";
import test from "node:test";

import {
  CUSTOMER_SEGMENTS_LIMIT_DEFAULT,
  type BranchScope,
  type CustomerSegmentsV1,
} from "@super-restaurant/shared-types";

import {
  CUSTOMER_SEGMENT_SUMMARY_MAX_PAGES,
  SEGMENT_LABELS,
  buildSegmentsView,
  findCustomerSegmentSummary,
  lastDaysRange,
  loadCustomerSegmentSummary,
  readCustomerSegments,
  segmentsQuery,
} from "./customer-segments";

const RESTAURANT_ID = "11111111-1111-4111-8111-111111111111";
const BRANCH_ID = "22222222-2222-4222-8222-222222222222";
const CUST_1 = "33333333-3333-4333-8333-333333333333";
const CUST_2 = "44444444-4444-4444-8444-444444444444";
const CUST_3 = "55555555-5555-4555-8555-555555555555";
const SCOPE = Object.freeze({ branchId: BRANCH_ID, restaurantId: RESTAURANT_ID }) as unknown as BranchScope;

function makePage(overrides?: Partial<CustomerSegmentsV1>): CustomerSegmentsV1 {
  return Object.freeze({
    branchId: BRANCH_ID,
    currency: "MXN",
    from: "2026-09-07",
    items: Object.freeze([
      Object.freeze({
        averageMinor: 25000,
        customerId: CUST_1,
        displayName: "Ana López",
        dominantChannel: "table",
        lastPurchaseAt: "2026-10-06T18:15:00.000Z",
        ordersCount: 4,
        phone: "+526621112233",
        segment: "recurring",
        spentMinor: 100000,
      }),
      Object.freeze({
        averageMinor: 18000,
        customerId: CUST_2,
        displayName: "Luis Ruiz",
        dominantChannel: "delivery",
        lastPurchaseAt: "2026-10-05T20:00:00.000Z",
        ordersCount: 1,
        segment: "new",
        spentMinor: 18000,
      }),
      Object.freeze({
        averageMinor: null,
        customerId: CUST_3,
        displayName: "Sofía Pérez",
        dominantChannel: null,
        lastPurchaseAt: null,
        ordersCount: 0,
        segment: "inactive",
        spentMinor: 0,
      }),
    ]),
    nextCursor: "cur_page_2_opaque",
    restaurantId: RESTAURANT_ID,
    schemaVersion: 1,
    timeZone: "America/Hermosillo",
    to: "2026-10-06",
    totalsBySegment: Object.freeze([
      Object.freeze({ customers: 2, segment: "new" }),
      Object.freeze({ customers: 5, segment: "recurring" }),
      Object.freeze({ customers: 3, segment: "inactive" }),
    ]),
    ...overrides,
  });
}

test("buildSegmentsView uses Spanish labels, omits phone, and renders null lastPurchaseAt as —", () => {
  assert.deepEqual(SEGMENT_LABELS, {
    inactive: "Inactivo",
    new: "Nuevo",
    recurring: "Recurrente",
  });

  const page = makePage();
  const view = buildSegmentsView(page);
  assert.equal(Object.isFrozen(view), true);
  assert.equal(view.empty, false);
  assert.deepEqual(
    view.totals.map((entry) => [entry.segment, entry.label, entry.customers]),
    [
      ["new", "Nuevos", 2],
      ["recurring", "Recurrentes", 5],
      ["inactive", "Inactivos", 3],
    ],
  );

  assert.equal(view.rows.length, 3);
  assert.equal(view.rows[0]?.segment, "Recurrente");
  assert.equal(view.rows[0]?.spent, "$1,000.00");
  assert.equal(view.rows[0]?.average, "$250.00");
  assert.equal(view.rows[0]?.channel, "Mesa");
  assert.notEqual(view.rows[0]?.lastPurchase, "—");

  assert.equal(view.rows[1]?.segment, "Nuevo");
  assert.equal(view.rows[1]?.channel, "Domicilio");

  assert.equal(view.rows[2]?.segment, "Inactivo");
  assert.equal(view.rows[2]?.average, "—");
  assert.equal(view.rows[2]?.channel, "—");
  assert.equal(view.rows[2]?.lastPurchase, "—");

  // Phone never appears as a key or value in the view, and nextCursor on the page stays intact.
  const serialized = JSON.stringify(view);
  assert.doesNotMatch(serialized, /6621112233/u);
  assert.doesNotMatch(serialized, /"phone"/u);
  const visibleTexts = [
    ...view.totals.map((entry) => entry.label),
    ...view.rows.flatMap((row) => [row.name, row.segment, row.spent, row.average, row.lastPurchase, row.channel]),
  ];
  for (const text of visibleTexts) {
    assert.doesNotMatch(text, /\bnull\b|\bundefined\b|\brecurring\b/iu);
  }
  for (const row of view.rows) {
    assert.equal(Object.hasOwn(row, "phone"), false);
  }
  assert.equal(page.nextCursor, "cur_page_2_opaque");
});

test("buildSegmentsView marks empty pages while preserving Spanish totals", () => {
  const emptyPage = makePage({
    items: Object.freeze([]),
    nextCursor: null,
    totalsBySegment: Object.freeze([
      Object.freeze({ customers: 0, segment: "new" }),
      Object.freeze({ customers: 0, segment: "recurring" }),
      Object.freeze({ customers: 0, segment: "inactive" }),
    ]),
  });

  const view = buildSegmentsView(emptyPage);
  assert.equal(view.empty, true);
  assert.deepEqual(view.rows, []);
  assert.deepEqual(
    view.totals.map((entry) => [entry.label, entry.customers]),
    [
      ["Nuevos", 0],
      ["Recurrentes", 0],
      ["Inactivos", 0],
    ],
  );
  assert.equal(emptyPage.nextCursor, null);
});

test("segmentsQuery builds params with and without segment and cursor", () => {
  const range = Object.freeze({ from: "2026-09-07", to: "2026-10-06" });

  const base = segmentsQuery(SCOPE, range, null, null);
  assert.equal(base.get("restaurantId"), RESTAURANT_ID);
  assert.equal(base.get("branchId"), BRANCH_ID);
  assert.equal(base.get("from"), "2026-09-07");
  assert.equal(base.get("to"), "2026-10-06");
  assert.equal(base.get("limit"), String(CUSTOMER_SEGMENTS_LIMIT_DEFAULT));
  assert.equal(base.has("segment"), false);
  assert.equal(base.has("cursor"), false);

  const emptyCursor = segmentsQuery(SCOPE, range, "new", "");
  assert.equal(emptyCursor.get("segment"), "new");
  assert.equal(emptyCursor.has("cursor"), false);

  const filtered = segmentsQuery(SCOPE, range, "recurring", "cur_next_42");
  assert.equal(filtered.get("segment"), "recurring");
  assert.equal(filtered.get("cursor"), "cur_next_42");

  const limited = segmentsQuery(SCOPE, range, null, null, 200);
  assert.equal(limited.get("limit"), "200");
});

test("lastDaysRange includes today and respects the branch time zone", () => {
  const instant = new Date("2026-10-07T03:30:00.000Z");

  const hermosillo = lastDaysRange(instant, "America/Hermosillo", 30);
  assert.equal(Object.isFrozen(hermosillo), true);
  assert.deepEqual(hermosillo, { from: "2026-09-07", to: "2026-10-06" });

  const tokyo = lastDaysRange(instant, "Asia/Tokyo", 30);
  assert.deepEqual(tokyo, { from: "2026-09-08", to: "2026-10-07" });

  const singleDay = lastDaysRange(instant, "America/Hermosillo", 1);
  assert.deepEqual(singleDay, { from: "2026-10-06", to: "2026-10-06" });

  const clamped = lastDaysRange(instant, "America/Hermosillo", 0);
  assert.deepEqual(clamped, { from: "2026-10-06", to: "2026-10-06" });
});

test("readCustomerSegments strips phone and preserves nextCursor intact", async () => {
  const originalFetch = globalThis.fetch;
  const rawPayload = {
    branchId: BRANCH_ID,
    currency: "MXN",
    from: "2026-09-07",
    items: [
      {
        averageMinor: 25000,
        customerId: CUST_1,
        displayName: "Ana López",
        dominantChannel: "table",
        lastPurchaseAt: "2026-10-06T18:15:00.000Z",
        ordersCount: 4,
        phone: "+526621112233",
        segment: "recurring",
        spentMinor: 100000,
      },
    ],
    nextCursor: "opaque_cursor_v1_XYZ",
    restaurantId: RESTAURANT_ID,
    schemaVersion: 1,
    timeZone: "America/Hermosillo",
    to: "2026-10-06",
    totalsBySegment: [
      { customers: 0, segment: "new" },
      { customers: 2, segment: "recurring" },
      { customers: 0, segment: "inactive" },
    ],
  };

  globalThis.fetch = async () =>
    new Response(JSON.stringify(rawPayload), {
      headers: { "content-type": "application/json" },
      status: 200,
    });

  try {
    const query = segmentsQuery(SCOPE, { from: "2026-09-07", to: "2026-10-06" }, null, null);
    const result = await readCustomerSegments("tok", "http://127.0.0.1:4000", SCOPE, query);
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.value.nextCursor, "opaque_cursor_v1_XYZ");
      assert.equal(result.value.items.length, 1);
      assert.equal(Object.hasOwn(result.value.items[0] as object, "phone"), false);
      assert.doesNotMatch(JSON.stringify(result.value), /6621112233/u);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("buildSegmentsView displays hidden amounts as dashes", () => {
  const page = makePage();
  const view = buildSegmentsView(makePage({ moneyVisible: false, items: page.items.map((item) => ({ ...item, spentMinor: null, averageMinor: null })) }));
  assert.ok(view.rows.every((row) => row.spent === "—" && row.average === "—"));
});

test("findCustomerSegmentSummary formats only the selected customer's row", () => {
  const summary = findCustomerSegmentSummary(makePage(), CUST_1);
  assert.equal(summary?.segment, "Recurrente");
  assert.equal(summary?.orders, 4);
  assert.equal(summary?.spent, "$1,000.00");
  assert.equal(summary?.moneyVisible, true);
  assert.notEqual(summary?.lastPurchase, "—");
  assert.equal(findCustomerSegmentSummary(makePage(), "99999999-9999-4999-8999-999999999999"), undefined);
});

test("findCustomerSegmentSummary hides money when the role cannot see amounts", () => {
  const page = makePage();
  const hidden = findCustomerSegmentSummary(
    makePage({ moneyVisible: false, items: page.items.map((item) => ({ ...item, spentMinor: null, averageMinor: null })) }),
    CUST_1,
  );
  assert.equal(hidden?.spent, "—");
  assert.equal(hidden?.moneyVisible, false);
  assert.equal(hidden?.segment, "Recurrente");
});

test("loadCustomerSegmentSummary finds a customer on the first page with one call", async () => {
  const cursors: Array<string | null> = [];
  const lookup = await loadCustomerSegmentSummary(CUST_1, async (cursor) => {
    cursors.push(cursor);
    return { ok: true, value: makePage() };
  });
  assert.equal(lookup.status, "found");
  assert.deepEqual(cursors, [null]);
  if (lookup.status === "found") assert.equal(lookup.summary.orders, 4);
});

test("loadCustomerSegmentSummary walks cursors in order until it finds the customer", async () => {
  const cursors: Array<string | null> = [];
  const pages = [
    makePage({ items: Object.freeze([]), nextCursor: "c1" }),
    makePage({ items: Object.freeze([]), nextCursor: "c2" }),
    makePage({ nextCursor: null }),
  ];
  let index = 0;
  const lookup = await loadCustomerSegmentSummary(CUST_1, async (cursor) => {
    cursors.push(cursor);
    return { ok: true, value: pages[index++]! };
  });
  assert.equal(lookup.status, "found");
  assert.deepEqual(cursors, [null, "c1", "c2"]);
});

test("loadCustomerSegmentSummary returns empty after a single page with no next cursor", async () => {
  let calls = 0;
  const lookup = await loadCustomerSegmentSummary(CUST_1, async () => {
    calls += 1;
    return { ok: true, value: makePage({ items: Object.freeze([]), nextCursor: null }) };
  });
  assert.equal(lookup.status, "empty");
  assert.equal(calls, 1);
});

test("loadCustomerSegmentSummary returns undetermined after the page cap", async () => {
  let calls = 0;
  const lookup = await loadCustomerSegmentSummary(CUST_1, async () => {
    calls += 1;
    return { ok: true, value: makePage({ items: Object.freeze([]), nextCursor: `c${calls}` }) };
  });
  assert.equal(lookup.status, "undetermined");
  assert.equal(calls, CUSTOMER_SEGMENT_SUMMARY_MAX_PAGES);
  assert.equal(calls, 5);
});

test("loadCustomerSegmentSummary returns error when a page fails midway", async () => {
  let calls = 0;
  const lookup = await loadCustomerSegmentSummary(CUST_1, async () => {
    calls += 1;
    return calls === 1
      ? { ok: true, value: makePage({ items: Object.freeze([]), nextCursor: "c1" }) }
      : { error: "unavailable", ok: false };
  });
  assert.equal(lookup.status, "error");
  assert.equal(calls, 2);
});

test("loadCustomerSegmentSummary returns error when fetchPage throws", async () => {
  const lookup = await loadCustomerSegmentSummary(CUST_1, async () => {
    throw new Error("boom");
  });
  assert.equal(lookup.status, "error");
});
