import assert from "node:assert/strict";
import test from "node:test";
import { captureReadyKey, draftRowHeading, filterByName, stickyColumnTop } from "./capture-ui.js";

test("filterByName ignores case and accents and keeps everything for an empty query", () => {
  const options = [{ name: "Champiñón" }, { name: "Jalapeño" }, { name: "Jamón" }];
  assert.deepEqual(filterByName(options, "  "), options);
  assert.deepEqual(filterByName(options, "CHAMPINON"), [options[0]]);
  assert.deepEqual(filterByName(options, "ja"), [options[1], options[2]]);
  assert.deepEqual(filterByName(options, "piña"), []);
});

test("stickyColumnTop pins a tall column by its end and a short one at the top", () => {
  assert.equal(stickyColumnTop(1500, 900), -608);
  assert.equal(stickyColumnTop(500, 900), 8);
});

test("captureReadyKey needs order, guards, method and, for cash, an amount", () => {
  const ready = { captureDraftId: "d1", canConfirm: true, hasOrder: true, paymentMethod: "cash",
    tenderedAmountMinor: 20000, orderTotalMinor: 15000 };
  assert.equal(captureReadyKey(ready), "d1|cash|20000|15000");
  assert.equal(captureReadyKey({ ...ready, paymentMethod: "transfer", tenderedAmountMinor: null }), "d1|transfer||15000");
  assert.equal(captureReadyKey({ ...ready, tenderedAmountMinor: null }), null);
  assert.equal(captureReadyKey({ ...ready, paymentMethod: null }), null);
  assert.equal(captureReadyKey({ ...ready, hasOrder: false }), null);
  assert.equal(captureReadyKey({ ...ready, canConfirm: false }), null);
  assert.equal(captureReadyKey({ ...ready, captureDraftId: undefined }), null);
});

test("draftRowHeading titles a draft by full name, then phone, then as without customer", () => {
  assert.deepEqual(draftRowHeading("Carolina Morales", "662 123 4567"), { title: "Carolina Morales", phone: "662 123 4567" });
  assert.deepEqual(draftRowHeading(" ", "662 123 4567"), { title: "662 123 4567", phone: undefined });
  assert.deepEqual(draftRowHeading(undefined, undefined), { title: "Sin cliente", phone: undefined });
});
