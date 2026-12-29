import assert from "node:assert/strict";
import test from "node:test";
import { formatPhoneForDisplay } from "./phone-format.js";

test("groups exactly ten national digits, with or without separators", () => {
  for (const value of ["6421574540", "642 157 4540", "642-157-4540", "(642) 157.4540", "  6421574540 "]) {
    assert.equal(formatPhoneForDisplay(value), "642 157 4540", value);
  }
});

test("returns any other value untouched", () => {
  for (const value of ["", "  ", "+52 642 157 4540", "+6421574540", "526421574540", "642157454", "64215745401",
    "6421574540 ext 2", "642157454O", "01 800 FLORES", "642/157/4540"]) {
    assert.equal(formatPhoneForDisplay(value), value, value);
  }
});
