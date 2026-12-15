import assert from "node:assert/strict";
import test from "node:test";
import { parseDiningLayoutV1, parseMenuCatalogStateV1, parseTableBoardV1 } from "@super-restaurant/shared-types";

import {
  FIXTURE_CATEGORY_DRINKS,
  FIXTURE_ORDER,
  FIXTURE_TABLE,
  FIXTURE_TABLE_BAR,
  orderEntryCatalogStateBody,
  orderEntryLayoutBody,
  scopeA,
} from "../test-fixtures.js";
import { colors, touchTarget } from "./theme.js";
import {
  contrastRatio,
  filterMenuCatalog,
  formatOperatorHandle,
  formatRoleBadge,
  formatShiftOpenedAt,
  initialsForLabel,
  normalizeSearchText,
  summarizeTableOccupancy,
} from "./ui-helpers.js";

test("all primary semantic color pairs in theme.ts meet WCAG AA contrast (>= 4.5:1)", () => {
  const textPairs: readonly (readonly [string, string, string])[] = [
    ["text on surface", colors.text, colors.surface],
    ["text on background", colors.text, colors.background],
    ["text on surfaceMuted", colors.text, colors.surfaceMuted],
    ["textMuted on surface", colors.textMuted, colors.surface],
    ["textMuted on background", colors.textMuted, colors.background],
    ["textMuted on surfaceMuted", colors.textMuted, colors.surfaceMuted],
    ["textSubtle on surface", colors.textSubtle, colors.surface],
    ["brandText on brand", colors.brandText, colors.brand],
    ["brandText on brandPressed", colors.brandText, colors.brandPressed],
    ["brandDark on brandSurface", colors.brandDark, colors.brandSurface],
    ["accentText on accent", colors.accentText, colors.accent],
    ["accent on surface", colors.accent, colors.surface],
    ["accent on accentSurface", colors.accent, colors.accentSurface],
    ["headerText on headerBg", colors.headerText, colors.headerBg],
    ["headerTextMuted on headerBg", colors.headerTextMuted, colors.headerBg],
    ["headerText on headerSurface", colors.headerText, colors.headerSurface],
    ["success on successSurface", colors.success, colors.successSurface],
    ["warning on warningSurface", colors.warning, colors.warningSurface],
    ["danger on dangerSurface", colors.danger, colors.dangerSurface],
    ["dangerText on danger", colors.dangerText, colors.danger],
    ["info on infoSurface", colors.info, colors.infoSurface],
  ];

  for (const [name, fg, bg] of textPairs) {
    const ratio = contrastRatio(fg, bg);
    assert.ok(ratio >= 4.5, `Expected ${name} (${fg} on ${bg}) >= 4.5:1, got ${ratio.toFixed(2)}:1`);
  }

  // Non-text UI boundary contrast (WCAG 1.4.11 >= 3:1)
  assert.ok(contrastRatio(colors.borderStrong, colors.surface) >= 3.0);
  assert.ok(contrastRatio(colors.focus, colors.surface) >= 3.0);
  assert.ok(contrastRatio(colors.focusOnDark, colors.headerBg) >= 3.0);
});

test("touch targets stay at or above 44px minimum and 48px primary", () => {
  assert.ok(touchTarget.minimum >= 44);
  assert.ok(touchTarget.primary >= 48);
  assert.ok(touchTarget.large >= touchTarget.primary);
});

test("normalizeSearchText folds accents, casing and surrounding whitespace", () => {
  assert.equal(normalizeSearchText("  Término Medio  "), "termino medio");
  assert.equal(normalizeSearchText("Café Americano"), "cafe americano");
});

test("filterMenuCatalog filters by category and accent-insensitive query", () => {
  const parsed = parseMenuCatalogStateV1(orderEntryCatalogStateBody(scopeA));
  assert.ok(parsed !== undefined && parsed.catalog !== null);
  const catalog = parsed.catalog;

  const all = filterMenuCatalog(catalog);
  assert.equal(all.length, catalog.categories.length);

  const drinksOnly = filterMenuCatalog(catalog, { categoryId: FIXTURE_CATEGORY_DRINKS });
  assert.equal(drinksOnly.length, 1);
  assert.equal(drinksOnly[0]?.category.name, "Bebidas");

  const searchProduct = filterMenuCatalog(catalog, { query: "arrachera" });
  assert.equal(searchProduct.length, 1);
  assert.equal(searchProduct[0]?.products.length, 1);

  const searchCategory = filterMenuCatalog(catalog, { query: "bebidas" });
  assert.equal(searchCategory.length, 1);
  assert.equal(searchCategory[0]?.category.categoryId, FIXTURE_CATEGORY_DRINKS);

  const noMatch = filterMenuCatalog(catalog, { query: "inexistente-xyz" });
  assert.equal(noMatch.length, 0);
});

test("summarizeTableOccupancy counts free, occupied and unknown tables from server data", () => {
  const layout = parseDiningLayoutV1(orderEntryLayoutBody(scopeA));
  assert.ok(layout !== undefined);

  const withoutBoard = summarizeTableOccupancy(layout, undefined);
  assert.equal(withoutBoard.total, 3);
  assert.equal(withoutBoard.unknown, 3);
  assert.equal(withoutBoard.free, 0);
  assert.equal(withoutBoard.occupied, 0);

  const board = parseTableBoardV1({
    schemaVersion: 1,
    scope: { branchId: scopeA.branchId, restaurantId: scopeA.restaurantId },
    tables: [
      {
        activeOrders: [{
          openedAt: "2026-09-04T12:00:00.000Z",
          orderId: FIXTURE_ORDER,
          status: "open",
          version: 1,
          waiterUserId: null,
        }],
        status: "occupied",
        tableId: FIXTURE_TABLE,
      },
      {
        activeOrders: [],
        status: "free",
        tableId: FIXTURE_TABLE_BAR,
      },
    ],
    unassignedOrders: [],
  });
  assert.ok(board !== undefined);
  const withBoard = summarizeTableOccupancy(layout, board);
  assert.equal(withBoard.total, 3);
  assert.equal(withBoard.occupied, 1);
  assert.equal(withBoard.free, 1);
  assert.equal(withBoard.unknown, 1);
});

test("formatRoleBadge, initialsForLabel, formatOperatorHandle and formatShiftOpenedAt produce readable labels", () => {
  assert.equal(formatRoleBadge("waiter"), "Mesero");
  assert.equal(formatRoleBadge("MANAGER"), "Encargado");
  assert.equal(formatRoleBadge("barista"), "barista");
  assert.equal(formatRoleBadge(""), "Operador");

  assert.equal(initialsForLabel("Restaurante 1"), "R1");
  assert.equal(initialsForLabel("Terraza"), "TE");
  assert.equal(initialsForLabel("   "), "SR");

  assert.equal(formatOperatorHandle("operador.a@example.invalid"), "operador.a");
  assert.equal(formatOperatorHandle(undefined), "Sesión");
  assert.equal(formatOperatorHandle("muy.largo.nombre.de.operador@example.invalid").endsWith("…"), true);

  assert.notEqual(formatShiftOpenedAt("2026-09-04T12:00:00.000Z"), "Hora no disponible");
  assert.equal(formatShiftOpenedAt("not-a-date"), "Hora no disponible");
});
