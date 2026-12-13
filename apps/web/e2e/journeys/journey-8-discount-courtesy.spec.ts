import { beforeJourney, test } from "../fixtures/journey-test.ts";

test("journey 8: aplicar descuento/cortesía con autorización", async ({}, testInfo) => {
  beforeJourney(testInfo);
  // Deferred, never a silent pass or a guessed interaction: the authorized discount/courtesy
  // command (`orders.discount.apply` in the RBAC policy, its API/SQL flow and the order control)
  // does not exist. On 2026-12-12 the MVP 1.0 close (M-12) recorded J8 as explicit debt
  // (docs/agentic/debt.md, PLAN_CIERRE_MVP_1.0.md §1) instead of inventing a financial command.
  // This spec owns journey 8 and turns on when `m1-cov-discounts-courtesies` delivers it.
  test.skip(true, "Journey 8 diferido (deuda explícita M-12, 2026-12-12): falta m1-cov-discounts-courtesies (permiso orders.discount.apply y su control en la orden)");
});
