import type { CustomerSearchModeV1 } from "@super-restaurant/shared-types";

export interface CustomerHighlightPart {
  readonly text: string;
  readonly match: boolean;
}

/** Placeholder shown inside the customers search input for each search mode. */
export function customerSearchPlaceholder(mode: CustomerSearchModeV1): string {
  if (mode === "phone") return "Buscar por teléfono...";
  if (mode === "name") return "Buscar por nombre o alias...";
  return "Buscar por dirección o referencia...";
}

/** Up to `max` initials for an avatar; phone-like names get an empty string so the UI shows a person icon. */
export function customerInitials(name: string, max = 2): string {
  const trimmed = name.trim();
  if (trimmed === "" || /^[\d\s()+.-]+$/u.test(trimmed)) return "";
  const words = trimmed.split(/\s+/u).map((word) => word.replace(/^[^\p{L}\p{N}]+/u, "")).filter((word) => word !== "");
  const limit = Math.max(1, Math.min(2, Math.trunc(max)));
  return words.slice(0, limit).map((word) => Array.from(word)[0] ?? "").join("").toLocaleUpperCase("es-MX");
}

interface FoldedText {
  readonly normalized: string;
  readonly map: readonly number[];
}

/** Lowercase, accent-free text plus a map from every normalized character back to the original index. */
function foldWithMap(text: string): FoldedText {
  let normalized = "";
  const map: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const folded = (text[index] ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es-MX");
    for (const piece of folded) {
      normalized += piece;
      map.push(index);
    }
  }
  return { normalized, map };
}

function splitByRanges(text: string, ranges: readonly (readonly [number, number])[]): readonly CustomerHighlightPart[] {
  if (ranges.length === 0) return [{ match: false, text }];
  const parts: CustomerHighlightPart[] = [];
  let cursor = 0;
  for (const [start, end] of ranges) {
    if (start > cursor) parts.push({ match: false, text: text.slice(cursor, start) });
    parts.push({ match: true, text: text.slice(start, end) });
    cursor = end;
  }
  if (cursor < text.length) parts.push({ match: false, text: text.slice(cursor) });
  return parts;
}

function rangesForFoldedMatch(text: string, query: string): readonly (readonly [number, number])[] {
  const foldedQuery = foldWithMap(query).normalized;
  if (foldedQuery === "") return [];
  const target = foldWithMap(text);
  const ranges: (readonly [number, number])[] = [];
  let from = 0;
  while (from <= target.normalized.length - foldedQuery.length) {
    const found = target.normalized.indexOf(foldedQuery, from);
    if (found < 0) break;
    const start = target.map[found] ?? 0;
    const end = (target.map[found + foldedQuery.length - 1] ?? start) + 1;
    ranges.push([start, end]);
    from = found + foldedQuery.length;
  }
  return ranges;
}

function rangesForPhoneMatch(text: string, query: string): readonly (readonly [number, number])[] {
  const queryDigits = query.replace(/\D/gu, "");
  if (queryDigits === "") return [];
  let textDigits = "";
  const map: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? "";
    if (char >= "0" && char <= "9") {
      textDigits += char;
      map.push(index);
    }
  }
  const ranges: (readonly [number, number])[] = [];
  let from = 0;
  while (from <= textDigits.length - queryDigits.length) {
    const found = textDigits.indexOf(queryDigits, from);
    if (found < 0) break;
    const start = map[found] ?? 0;
    const end = (map[found + queryDigits.length - 1] ?? start) + 1;
    ranges.push([start, end]);
    from = found + queryDigits.length;
  }
  return ranges;
}

/**
 * Splits `text` into highlighted and plain parts for the active search. Phone mode compares digits
 * only (so "662 275" highlights inside "(662) 275-1352"); name/address compare accent-free text.
 */
export function highlightCustomerMatch(
  text: string,
  query: string,
  mode: CustomerSearchModeV1,
): readonly CustomerHighlightPart[] {
  const cleanQuery = query.trim();
  if (text === "" || cleanQuery === "") return [{ match: false, text }];
  const ranges = mode === "phone" ? rangesForPhoneMatch(text, cleanQuery) : rangesForFoldedMatch(text, cleanQuery);
  return splitByRanges(text, ranges);
}

/** One-line address label used in search results, e.g. `Casa · Leonardo Magaña 703, Navojoa`. */
export function customerAddressLabel(address: {
  readonly label: string;
  readonly streetLine: string | null;
  readonly locality: string | null;
}): string {
  const detail = [address.streetLine, address.locality].filter((part): part is string => part !== null && part.trim() !== "").join(", ");
  const label = address.label.trim();
  if (label === "") return detail;
  if (detail === "") return label;
  return `${label} · ${detail}`;
}
