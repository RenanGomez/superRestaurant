import assert from "node:assert/strict";
import test from "node:test";
import { splitCustomerContact } from "./delivery-display.js";

test("customer phone remains complete", () => {
  assert.deepEqual(splitCustomerContact("Nombre \u00b7 6421234567"), { name: "Nombre", phone: "6421234567" });
  assert.deepEqual(splitCustomerContact("Nombre"), { name: "Nombre", phone: null });
});
