import assert from "node:assert/strict";
import test from "node:test";

import type { BranchDeliveryItemV1 } from "@super-restaurant/shared-types";

import {
  DELIVERY_COLUMN_LABELS, DELIVERY_MOVE_TARGET_LABELS, canReassign, courierCollectionMessage, courierInitials, groupDeliveriesByState, mergeUnassignedDeliveryPages, moveTargetsForState, paymentMethodLabel, prefillTenderedMinor, prefillTipMinor, settlesInCaja, shouldContinueUnassignedDeliveryLoad,
} from "./delivery-board.js";

test("unassigned tray pages skip failed and duplicate order IDs", () => {
  const order = (orderId: string, deliveryState: null | "failed") => ({ orderId, deliveryState }) as never;
  const first = mergeUnassignedDeliveryPages([], [order("a", null), order("f", "failed")]);
  const second = mergeUnassignedDeliveryPages(first, [order("a", null), order("b", null), order("b", null)]);
  assert.deepEqual(second.map((entry) => entry.orderId), ["a", "b"]);
});

test("unassigned tray continues until 20 visible or exhausted and stops on repeated cursor", () => {
  const cursor = { orderId: "a", updatedAt: "2026-10-05T12:00:00Z" };
  const next = { orderId: "b", updatedAt: cursor.updatedAt };
  assert.equal(shouldContinueUnassignedDeliveryLoad(19, cursor, null), true);
  assert.equal(shouldContinueUnassignedDeliveryLoad(19, next, cursor), true);
  assert.equal(shouldContinueUnassignedDeliveryLoad(20, next, cursor), false);
  assert.equal(shouldContinueUnassignedDeliveryLoad(0, null, cursor), false);
  assert.equal(shouldContinueUnassignedDeliveryLoad(0, cursor, cursor), false);
});

function item(state: string, extra: Partial<BranchDeliveryItemV1> = {}, attemptCount = 0): BranchDeliveryItemV1 {
  return { delivery: { state, attemptCount }, orderStatus: "open", paymentIntent: null, ...extra } as unknown as BranchDeliveryItemV1;
}

test("groupDeliveriesByState maps delivered to the settlement column and drops pending and settled", () => {
  const grouped = groupDeliveriesByState([
    item("assigned"), item("en_route"), item("delivered"), item("failed"), item("settled"), item("pending"), item("delivered"),
  ]);
  assert.equal(grouped.assigned.length, 1);
  assert.equal(grouped.en_route.length, 1);
  assert.equal(grouped.to_settle.length, 2);
  assert.equal(grouped.failed.length, 1);
});

test("the pending and assigned work share the Por asignar label", () => {
  assert.equal(DELIVERY_COLUMN_LABELS.unassigned, "Por asignar");
  assert.equal(DELIVERY_COLUMN_LABELS.assigned, "Por asignar");
});

test("every board column moves in both directions and settled never moves", () => {
  assert.deepEqual(moveTargetsForState("pending"), ["en_route", "delivered", "failed"]);
  assert.deepEqual(moveTargetsForState("assigned"), ["en_route", "delivered", "failed"]);
  assert.deepEqual(moveTargetsForState("en_route"), ["assigned", "delivered", "failed"]);
  assert.deepEqual(moveTargetsForState("delivered"), ["assigned", "en_route", "failed"]);
  assert.deepEqual(moveTargetsForState("failed"), ["assigned", "en_route", "delivered"]);
  assert.deepEqual(moveTargetsForState("settled"), []);
  assert.equal(DELIVERY_MOVE_TARGET_LABELS.assigned, "Por asignar");
  assert.equal(DELIVERY_MOVE_TARGET_LABELS.delivered, "Entregada");
  assert.equal(DELIVERY_MOVE_TARGET_LABELS.en_route, "En ruta");
  assert.equal(DELIVERY_MOVE_TARGET_LABELS.failed, "Fallida");
});

test("paymentMethodLabel names every method", () => {
  assert.equal(paymentMethodLabel("cash"), "Efectivo");
  assert.equal(paymentMethodLabel("card_manual"), "Tarjeta");
  assert.equal(paymentMethodLabel("transfer"), "Transferencia");
});

test("courier collection message reserves cash collection for positive cash intent only", () => {
  assert.deepEqual(courierCollectionMessage("cash", 8_000), { kind: "cash", label: "Cobrar en efectivo" });
  assert.deepEqual(courierCollectionMessage("card_manual", 8_000), { kind: "caja", label: "Pago pendiente en Caja (tarjeta)" });
  assert.deepEqual(courierCollectionMessage("transfer", 8_000), { kind: "caja", label: "Pago pendiente en Caja (transferencia)" });
  assert.deepEqual(courierCollectionMessage("cash", 0), { kind: "paid", label: "Pagado" });
  assert.deepEqual(courierCollectionMessage("card_manual", 0), { kind: "paid", label: "Pagado" });
  assert.deepEqual(courierCollectionMessage(null, 8_000), { kind: "undefined", label: "Pago pendiente por definir" });
});

test("courierInitials uses up to two words and a placeholder without a name", () => {
  assert.equal(courierInitials("ana lópez ruiz"), "AL");
  assert.equal(courierInitials("  Luis "), "L");
  assert.equal(courierInitials(null), "?");
  assert.equal(courierInitials("   "), "?");
});

test("prefillTenderedMinor only pre-fills a positive cash tender", () => {
  assert.equal(prefillTenderedMinor(item("delivered", { paymentIntent: { method: "cash", tenderedAmountMinor: 50_000, tipMinor: 0 } })), 50_000);
  assert.equal(prefillTenderedMinor(item("delivered", { paymentIntent: { method: "cash", tenderedAmountMinor: 0, tipMinor: 0 } })), null);
  assert.equal(prefillTenderedMinor(item("delivered", { paymentIntent: { method: "cash", tenderedAmountMinor: null, tipMinor: 0 } })), null);
  assert.equal(prefillTenderedMinor(item("delivered", { paymentIntent: { method: "transfer", tenderedAmountMinor: 9_000, tipMinor: 0 } })), null);
  assert.equal(prefillTenderedMinor(item("delivered")), null);
});

test("prefillTipMinor follows only a cash intent", () => {
  assert.equal(prefillTipMinor(item("delivered", { paymentIntent: { method: "cash", tenderedAmountMinor: null, tipMinor: 2_000 } })), 2_000);
  assert.equal(prefillTipMinor(item("delivered", { paymentIntent: { method: "card_manual", tenderedAmountMinor: null, tipMinor: 2_000 } })), 0);
  assert.equal(prefillTipMinor(item("delivered")), 0);
});

test("settlesInCaja is true for card or transfer unless the order is already paid", () => {
  assert.equal(settlesInCaja(item("delivered", { paymentIntent: { method: "card_manual", tenderedAmountMinor: null, tipMinor: 0 } })), true);
  assert.equal(settlesInCaja(item("delivered", { orderStatus: "paid", paymentIntent: { method: "transfer", tenderedAmountMinor: null, tipMinor: 0 } })), false);
  assert.equal(settlesInCaja(item("delivered", { paymentIntent: { method: "cash", tenderedAmountMinor: null, tipMinor: 0 } })), false);
  assert.equal(settlesInCaja(item("delivered")), false);
});

test("canReassign requires a failed delivery with attempts left", () => {
  assert.equal(canReassign(item("failed", {}, 1), 2), true);
  assert.equal(canReassign(item("failed", {}, 2), 2), false);
  assert.equal(canReassign(item("assigned", {}, 0), 2), false);
});
