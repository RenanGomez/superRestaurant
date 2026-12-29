import assert from "node:assert/strict";
import test from "node:test";
import {
  customerAddressLabel,
  customerInitials,
  customerSearchPlaceholder,
  highlightCustomerMatch,
} from "./customer-search-ui.js";

test("customer search placeholders describe the active mode", () => {
  assert.equal(customerSearchPlaceholder("phone"), "Buscar por teléfono...");
  assert.equal(customerSearchPlaceholder("name"), "Buscar por nombre o alias...");
  assert.equal(customerSearchPlaceholder("address"), "Buscar por dirección o referencia...");
});

test("customer initials use the first letters and skip phone-like names", () => {
  assert.equal(customerInitials("Emmanuel Gomez"), "EG");
  assert.equal(customerInitials("Carolina"), "C");
  assert.equal(customerInitials("  maría   lópez  garcía "), "ML");
  assert.equal(customerInitials("Emmanuel Gomez", 1), "E");
  assert.equal(customerInitials("3216549879"), "");
  assert.equal(customerInitials("   "), "");
});

test("highlights phone digits inside formatted numbers", () => {
  assert.deepEqual(highlightCustomerMatch("(662) 275-1352", "662275", "phone"), [
    { match: false, text: "(" },
    { match: true, text: "662) 275" },
    { match: false, text: "-1352" },
  ]);
  assert.deepEqual(highlightCustomerMatch("6622751352", "662275", "phone").filter((part) => part.match).map((part) => part.text), ["662275"]);
  assert.deepEqual(highlightCustomerMatch("Sin número", "662", "phone"), [{ match: false, text: "Sin número" }]);
});

test("highlights accented names case-insensitively and supports multiple matches", () => {
  assert.deepEqual(highlightCustomerMatch("José José", "jose", "name"), [
    { match: true, text: "José" },
    { match: false, text: " " },
    { match: true, text: "José" },
  ]);
  assert.deepEqual(highlightCustomerMatch("Casa · Leonardo Magaña 703", "maga", "address"), [
    { match: false, text: "Casa · Leonardo " },
    { match: true, text: "Maga" },
    { match: false, text: "ña 703" },
  ]);
  assert.deepEqual(highlightCustomerMatch("Casa", "", "name"), [{ match: false, text: "Casa" }]);
});

test("address label joins label, street and locality without dangling separators", () => {
  assert.equal(customerAddressLabel({ label: "Casa", streetLine: "Leonardo Magaña 703", locality: "Navojoa" }), "Casa · Leonardo Magaña 703, Navojoa");
  assert.equal(customerAddressLabel({ label: "Trabajo", streetLine: null, locality: "Navojoa" }), "Trabajo · Navojoa");
  assert.equal(customerAddressLabel({ label: "", streetLine: null, locality: null }), "");
});
