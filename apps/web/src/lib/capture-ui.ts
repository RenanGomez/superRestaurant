/** Pure UI rules of the capture screen: ingredient search, sticky menu column and confirm auto-reveal. */

/** Lowercase, accent-free and trimmed text used to compare names. */
export function foldSearchText(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es-MX").trim();
}

/** Options whose name contains the query, ignoring case and accents; an empty query keeps them all. */
export function filterByName<T extends { readonly name: string }>(options: readonly T[], query: string): readonly T[] {
  const needle = foldSearchText(query);
  return needle === "" ? options : options.filter((option) => foldSearchText(option.name).includes(needle));
}

/**
 * Sticky `top` of the menu column: a column taller than the viewport scrolls until its end is visible
 * and stays there; a shorter one stays at the top.
 */
export function stickyColumnTop(columnHeight: number, viewportHeight: number, gap = 8): number {
  return Math.min(gap, viewportHeight - columnHeight - gap);
}

interface CaptureReadiness {
  readonly captureDraftId: string | undefined;
  /** Every existing confirm guard passes (shift, channel, address, quote, payment) and the draft is editable. */
  readonly canConfirm: boolean;
  readonly hasOrder: boolean;
  readonly paymentMethod: string | null;
  readonly tenderedAmountMinor: number | null;
  readonly orderTotalMinor: number | null;
}

/**
 * Signature of a capture that is ready to confirm, or `null` while something is missing. The confirm
 * section opens once per signature, so it is never reopened after the operator closes it.
 */
export function captureReadyKey(state: CaptureReadiness): string | null {
  if (state.captureDraftId === undefined || !state.canConfirm || !state.hasOrder || state.paymentMethod === null
    || (state.paymentMethod === "cash" && state.tenderedAmountMinor === null)) return null;
  return [state.captureDraftId, state.paymentMethod, state.tenderedAmountMinor ?? "", state.orderTotalMinor ?? ""].join("|");
}

/** Title of a recoverable draft row (customer name, else phone) and the phone still to show below it. */
export function draftRowHeading(name: string | undefined, phone: string | undefined): { readonly title: string; readonly phone: string | undefined } {
  const trimmed = name?.trim() ?? "";
  if (trimmed !== "") return { title: trimmed, phone };
  return { title: phone ?? "Sin cliente", phone: undefined };
}
