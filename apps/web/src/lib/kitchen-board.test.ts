import assert from "node:assert/strict";
import test from "node:test";
import type { BranchOrderWorkItemV1, OrderDetailItemV1, OrderDetailV1 } from "@super-restaurant/shared-types";
import type { BranchOrderTrayRequestResult } from "./branch-order-work-tray.js";
import {
  buildKitchenOrders,
  kitchenElapsed,
  kitchenUrgency,
  loadKitchenBoard,
  markKitchenOrderReady,
  type KitchenLine,
  type KitchenOrder,
} from "./kitchen-board.js";
import type { OrderMutationRequestResult } from "./order-detail.js";

const FIRST_ORDER_ID = "11111111-1111-4111-8111-111111111111";
const SECOND_ORDER_ID = "22222222-2222-4222-8222-222222222222";
const FIRST_ITEM_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SECOND_ITEM_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function tray(orderId: string, createdAt: string): BranchOrderWorkItemV1 {
  return { createdAt, orderId, preparation: "queued" } as BranchOrderWorkItemV1;
}

function item(orderItemId: string, status: OrderDetailItemV1["status"]): OrderDetailItemV1 {
  return {
    availableActions: status === "ready" ? [] : ["markReady"],
    fractionBreakdown: [],
    modifiers: [],
    name: "Pizza",
    note: null,
    orderItemId,
    quantity: 1,
    status,
    variantName: "Grande",
  } as unknown as OrderDetailItemV1;
}

function detail(orderId: string, items: readonly OrderDetailItemV1[], shortFolio: string | null = null): OrderDetailV1 {
  return {
    accountLabel: null,
    channel: "counter",
    items,
    orderId,
    shortFolio,
    status: "open",
    tableId: null,
    version: 3,
  } as unknown as OrderDetailV1;
}

test("builds oldest orders first and removes orders with no unfinished kitchen lines", () => {
  const entries = [
    { detail: detail(FIRST_ORDER_ID, [item(FIRST_ITEM_ID, "sent")]), tray: tray(FIRST_ORDER_ID, "2026-12-22T10:05:00.000Z") },
    { detail: detail(SECOND_ORDER_ID, [item(SECOND_ITEM_ID, "preparing")], "ABCD1234"), tray: tray(SECOND_ORDER_ID, "2026-12-22T10:00:00.000Z") },
  ];
  const orders = buildKitchenOrders(entries, new Map([[FIRST_ITEM_ID, "2026-12-22T09:59:00.000Z"]]));
  assert.deepEqual(orders.map((order) => order.orderId), [FIRST_ORDER_ID, SECOND_ORDER_ID]);
  assert.equal(orders[0]?.folio, "11111111");
  assert.equal(orders[0]?.queuedSource, "kitchen");
  assert.equal(orders[1]?.folio, "ABCD1234");
  assert.equal(orders[1]?.queuedSource, "created");

  const completed = buildKitchenOrders([
    { detail: detail(FIRST_ORDER_ID, [item(FIRST_ITEM_ID, "ready")]), tray: tray(FIRST_ORDER_ID, "2026-12-22T10:05:00.000Z") },
  ], new Map());
  assert.deepEqual(completed, []);
});

test("groups package component modifiers under their parent while preserving order", () => {
  const packageItem = {
    ...item(FIRST_ITEM_ID, "sent"),
    modifiers: [
      { modifierId: "parent-1", name: "Hamburguesa", quantity: 1, unitPriceMinor: 0 },
      { modifierId: "child-1", name: "Sin cebolla", parentModifierId: "parent-1", quantity: 1, unitPriceMinor: 0 },
      { modifierId: "parent-2", name: "Papas", quantity: 1, unitPriceMinor: 0 },
      { modifierId: "child-2", name: "Con queso", parentModifierId: "parent-2", quantity: 2, unitPriceMinor: 0 },
      { modifierId: "orphan", name: "Extra salsa", parentModifierId: "missing", quantity: 1, unitPriceMinor: 0 },
    ],
  } as OrderDetailItemV1;

  const [order] = buildKitchenOrders([
    { detail: detail(FIRST_ORDER_ID, [packageItem]), tray: tray(FIRST_ORDER_ID, "2026-12-22T10:05:00.000Z") },
  ], new Map());

  assert.deepEqual(order?.lines[0]?.modifiers, [
    { children: [{ name: "Sin cebolla", quantity: 1 }], name: "Hamburguesa", quantity: 1 },
    { children: [{ name: "Con queso", quantity: 2 }], name: "Papas", quantity: 1 },
    { children: [], name: "Extra salsa", quantity: 1 },
  ]);
});

test("the board lists a whole pizza once and a split one by halves", () => {
  const half = (fraction: "half-a" | "half-b", extras: readonly string[]) => ({ amountMinor: 0, exclusions: [], extras, flavorName: "Pizza", fraction });
  const lineOf = (a: readonly string[], b: readonly string[]) => buildKitchenOrders([
    { detail: detail(FIRST_ORDER_ID, [{ ...item(FIRST_ITEM_ID, "sent"), name: "Pizza",
      fractionBreakdown: [half("half-a", a), half("half-b", b)] } as OrderDetailItemV1]),
      tray: tray(FIRST_ORDER_ID, "2026-12-22T10:05:00.000Z") },
  ], new Map())[0]?.lines[0]?.halves;

  assert.deepEqual(lineOf(["Jamón"], ["Jamón"]), [{ details: ["+ Jamón"], title: null }]);
  assert.deepEqual(lineOf(["Jamón"], []), [{ details: ["+ Jamón"], title: "Mitad A: Pizza" }, { details: [], title: "Mitad B: Pizza" }]);
});

test("applies urgency thresholds and formats elapsed kitchen time", () => {
  const queuedAt = "2026-12-22T10:00:00.000Z";
  assert.equal(kitchenUrgency(queuedAt, Date.parse("2026-12-22T10:09:59.999Z")), "normal");
  assert.equal(kitchenUrgency(queuedAt, Date.parse("2026-12-22T10:10:00.000Z")), "warn");
  assert.equal(kitchenUrgency(queuedAt, Date.parse("2026-12-22T10:20:00.000Z")), "late");
  assert.equal(kitchenElapsed(queuedAt, Date.parse("2026-12-22T10:04:05.000Z")), "4:05");
  assert.equal(kitchenElapsed(queuedAt, Date.parse("2026-12-22T11:05:00.000Z")), "1 h 05 min");
  assert.equal(kitchenElapsed(queuedAt, Date.parse("2026-12-24T11:00:00.000Z")), "2 d 1 h");
  assert.equal(kitchenElapsed(queuedAt, Date.parse("2027-02-11T01:00:00.000Z")), "50 d 15 h");
  assert.equal(kitchenElapsed(queuedAt, Date.parse("2026-12-22T09:59:00.000Z")), "0:00");
});

test("fails the complete board load when an order detail read fails", async () => {
  const trayResult = {
    ok: true,
    value: { items: [tray(FIRST_ORDER_ID, "2026-12-22T10:00:00.000Z")], nextCursor: null },
  } as unknown as BranchOrderTrayRequestResult;
  const result = await loadKitchenBoard({
    detail: async () => ({ error: "unavailable", ok: false }),
    tickets: async () => undefined,
    tray: async () => trayResult,
  });
  assert.deepEqual(result, { error: "unavailable", ok: false });
});

function kitchenLine(orderItemId: string, status: KitchenLine["status"]): KitchenLine {
  return {
    canMarkReady: status !== "ready",
    halves: [],
    modifiers: [],
    name: "Pizza",
    note: null,
    orderItemId,
    quantity: 1,
    status,
    variantName: null,
  };
}

function kitchenOrder(): KitchenOrder {
  return {
    accountLabel: null,
    channel: "counter",
    folio: "11111111",
    lines: [kitchenLine(FIRST_ITEM_ID, "sent"), kitchenLine(SECOND_ITEM_ID, "preparing")],
    orderId: FIRST_ORDER_ID,
    queuedAt: "2026-12-22T10:00:00.000Z",
    queuedSource: "kitchen",
    tableId: null,
    version: 3,
  };
}

test("marks ready through valid transitions and chains every returned version", async () => {
  const calls: [string, number, "preparing" | "ready"][] = [];
  const result = await markKitchenOrderReady(kitchenOrder(), async (orderItemId, version, to) => {
    calls.push([orderItemId, version, to]);
    return { ok: true, version: version + 1 };
  });
  assert.deepEqual(calls, [
    [FIRST_ITEM_ID, 3, "preparing"],
    [FIRST_ITEM_ID, 4, "ready"],
    [SECOND_ITEM_ID, 5, "ready"],
  ]);
  assert.deepEqual(result, { ok: true, version: 6 });
});

test("stops the ready batch at its first failed transition", async () => {
  const calls: [string, number, "preparing" | "ready"][] = [];
  const failure: OrderMutationRequestResult = { error: "conflict", ok: false };
  const result = await markKitchenOrderReady(kitchenOrder(), async (orderItemId, version, to) => {
    calls.push([orderItemId, version, to]);
    return calls.length === 1 ? { ok: true, version: 4 } : failure;
  });
  assert.deepEqual(result, failure);
  assert.deepEqual(calls, [
    [FIRST_ITEM_ID, 3, "preparing"],
    [FIRST_ITEM_ID, 4, "ready"],
  ]);
});
