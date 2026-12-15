import type {
  DiningLayoutV1,
  MenuCatalogV1,
  MenuCategoryV1,
  MenuProductV1,
  TableBoardV1,
} from "@super-restaurant/shared-types";

/**
 * Pure presentation helpers for the mobile POS UI.
 *
 * Zero React Native or browser-only dependencies so they run cleanly in Hermes
 * and in Node unit tests. None of these functions computes money or decides
 * permissions; they only format, filter, and summarize server-delivered data.
 */

export interface FilteredMenuSection {
  readonly category: MenuCategoryV1;
  readonly products: readonly MenuProductV1[];
}

export interface TableOccupancySummary {
  readonly free: number;
  readonly occupied: number;
  readonly total: number;
  readonly unknown: number;
}

const ROLE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  admin: "Admin",
  cashier: "Caja",
  courier: "Repartidor",
  kitchen: "Cocina",
  manager: "Encargado",
  owner: "Dueño",
  supervisor: "Supervisor",
  viewer: "Consulta",
  waiter: "Mesero",
});

/** Normalizes text for accent- and case-insensitive search (Hermes-safe). */
export function normalizeSearchText(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/gu, "");
}

/**
 * Filters published menu sections by optional category and text query.
 * When `query` is empty, keeps empty categories so operators see the full
 * published structure; when searching, hides categories without matches.
 */
export function filterMenuCatalog(
  catalog: MenuCatalogV1,
  options: {
    readonly categoryId?: string | undefined;
    readonly query?: string | undefined;
  } = {},
): readonly FilteredMenuSection[] {
  const needle = normalizeSearchText(options.query ?? "");
  const categories = options.categoryId === undefined
    ? catalog.categories
    : catalog.categories.filter((category) => category.categoryId === options.categoryId);

  const sections: FilteredMenuSection[] = [];
  for (const category of categories) {
    const inCategory = catalog.products.filter((product) => product.categoryId === category.categoryId);
    if (needle.length === 0) {
      sections.push(Object.freeze({ category, products: Object.freeze(inCategory) }));
      continue;
    }
    const categoryMatches = normalizeSearchText(category.name).includes(needle);
    const matchingProducts = categoryMatches
      ? inCategory
      : inCategory.filter((product) => (
        normalizeSearchText(product.name).includes(needle)
        || (product.sku !== null && normalizeSearchText(product.sku).includes(needle))
        || normalizeSearchText(product.unit).includes(needle)
      ));
    if (matchingProducts.length > 0) {
      sections.push(Object.freeze({ category, products: Object.freeze(matchingProducts) }));
    }
  }
  return Object.freeze(sections);
}

/** Summarizes server-reported table occupancy across all zones without guessing. */
export function summarizeTableOccupancy(
  layout: DiningLayoutV1,
  board: TableBoardV1 | undefined,
): TableOccupancySummary {
  let total = 0;
  let free = 0;
  let occupied = 0;
  let unknown = 0;

  const byTableId = new Map<string, "free" | "occupied">();
  if (board !== undefined) {
    for (const entry of board.tables) {
      byTableId.set(entry.tableId, entry.status);
    }
  }

  for (const zone of layout.zones) {
    for (const table of zone.tables) {
      total += 1;
      const status = byTableId.get(table.tableId);
      if (status === "free") free += 1;
      else if (status === "occupied") occupied += 1;
      else unknown += 1;
    }
  }

  return Object.freeze({ free, occupied, total, unknown });
}

/** Translates a membership role code to a concise Spanish operator label. */
export function formatRoleBadge(role: string): string {
  const trimmed = role.trim();
  if (trimmed.length === 0) return "Operador";
  return ROLE_LABELS[trimmed.toLowerCase()] ?? trimmed;
}

/** Returns 1–2 uppercase initials for typographic badges without relying on emojis. */
export function initialsForLabel(label: string): string {
  const words = label
    .trim()
    .split(/\s+/u)
    .filter((word) => word.length > 0);
  if (words.length === 0) return "SR";
  const first = words[0] ?? "";
  if (words.length === 1) return first.slice(0, 2).toUpperCase();
  const second = words[1] ?? "";
  return `${first.charAt(0)}${second.charAt(0)}`.toUpperCase();
}

/** Compacts an operator email for the top AppBar while keeping it recognizable. */
export function formatOperatorHandle(email: string | undefined): string {
  if (email === undefined) return "Sesión";
  const trimmed = email.trim();
  if (trimmed.length === 0) return "Sesión";
  const at = trimmed.indexOf("@");
  const handle = at > 0 ? trimmed.slice(0, at) : trimmed;
  return handle.length > 22 ? `${handle.slice(0, 21)}…` : handle;
}

/** Formats an ISO timestamp for shift cards; returns a safe fallback on bad input. */
export function formatShiftOpenedAt(iso: string, timeZone = "America/Hermosillo"): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "Hora no disponible";
  try {
    return date.toLocaleString("es-MX", {
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      month: "short",
      timeZone,
    });
  } catch {
    return `${String(date.getUTCHours()).padStart(2, "0")}:${String(date.getUTCMinutes()).padStart(2, "0")} UTC`;
  }
}

/** Computes WCAG 2.1 relative luminance for a 6-digit hex color (`#RRGGBB`). */
export function relativeLuminance(hex: string): number {
  const match = /^#([0-9a-f]{6})$/iu.exec(hex.trim());
  if (match === null) throw new Error(`Invalid hex color: ${hex}`);
  const value = match[1]!;
  const channels = [
    Number.parseInt(value.slice(0, 2), 16) / 255,
    Number.parseInt(value.slice(2, 4), 16) / 255,
    Number.parseInt(value.slice(4, 6), 16) / 255,
  ].map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

/** Computes WCAG 2.1 contrast ratio between two 6-digit hex colors. */
export function contrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = relativeLuminance(foregroundHex);
  const l2 = relativeLuminance(backgroundHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}
