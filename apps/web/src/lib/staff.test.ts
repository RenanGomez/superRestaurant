import assert from "node:assert/strict";
import test from "node:test";

import {
  canManageStaff,
  canViewStaff,
  parseStaffCreateDraft,
  parseStaffPassword,
  parseStaffReason,
  staffRoleLabel,
} from "./staff.js";

test("Personal is only visible to owner/manager and only owner/admin manage", () => {
  assert.equal(canViewStaff(["owner"]), true);
  assert.equal(canViewStaff(["manager"]), true);
  assert.equal(canViewStaff(["supervisor", "manager"]), true);
  assert.equal(canViewStaff(["waiter"]), false);
  assert.equal(canViewStaff(["cashier"]), false);
  assert.equal(canViewStaff(["supervisor"]), false);
  assert.equal(canViewStaff(undefined), false);

  assert.equal(canManageStaff(["owner"]), true);
  assert.equal(canManageStaff(["admin"]), true);
  assert.equal(canManageStaff(["manager"]), false);
  assert.equal(canManageStaff(["waiter"]), false);
});

test("create draft trims labels, keeps the password verbatim and rejects hostile shapes", () => {
  const draft = parseStaffCreateDraft({
    displayName: "  Ana Pérez  ",
    email: "  ana@example.test ",
    initialPassword: "  doce-caracteres-segura  ",
    role: "waiter",
  });
  assert.deepEqual(draft, {
    displayName: "Ana Pérez",
    email: "ana@example.test",
    initialPassword: "  doce-caracteres-segura  ",
    role: "waiter",
  });
  assert.equal(Object.isFrozen(draft), true);

  assert.equal(parseStaffCreateDraft({ displayName: "", email: "a@b.c", initialPassword: "123456789012", role: "waiter" })?.displayName, null);
  assert.equal(parseStaffCreateDraft({ email: "a@b.c", initialPassword: "123456789012", role: "waiter" })?.displayName, null);
  assert.equal(parseStaffCreateDraft({ displayName: "Ana", email: "no-email", initialPassword: "123456789012", role: "waiter" }), undefined);
  assert.equal(parseStaffCreateDraft({ displayName: "Ana", email: "a@b.c", initialPassword: "corta", role: "waiter" }), undefined);
  assert.equal(parseStaffCreateDraft({ displayName: "Ana", email: "a@b.c", initialPassword: "123456789012", role: "pirate" }), undefined);
  assert.equal(parseStaffCreateDraft({ displayName: "Ana", email: "a@b.c", initialPassword: "123456789012", role: "waiter", extra: true }), undefined);
  assert.equal(parseStaffCreateDraft(null), undefined);
});

test("passwords must be at least 12 non-blank characters but are never trimmed", () => {
  assert.equal(parseStaffPassword("123456789012"), "123456789012");
  assert.equal(parseStaffPassword("           "), undefined);
  assert.equal(parseStaffPassword("  abcdefghij  "), undefined);
  assert.equal(parseStaffPassword("  abcdefghijkl  "), "  abcdefghijkl  ");
  assert.equal(parseStaffPassword(123456789012), undefined);
  assert.equal(parseStaffPassword(`${"a".repeat(1025)}`), undefined);
});

test("deactivation reason is optional, bounded and control-character free", () => {
  assert.equal(parseStaffReason(undefined), null);
  assert.equal(parseStaffReason(""), null);
  assert.equal(parseStaffReason("  Baja voluntaria  "), "Baja voluntaria");
  assert.equal(parseStaffReason("a".repeat(201)), undefined);
  assert.equal(parseStaffReason("baja\u0000"), undefined);
  assert.equal(parseStaffReason(42), undefined);
});

test("role labels are Spanish and unknown roles fall back safely", () => {
  assert.equal(staffRoleLabel("owner"), "Dueño");
  assert.equal(staffRoleLabel("waiter"), "Mesero");
  assert.equal(staffRoleLabel("pirate"), "pirate");
  assert.equal(staffRoleLabel(null), "Sin rol");
});
