"use client";

import { useState, type ReactNode } from "react";
import { formatMinorUnits } from "../../../lib/branch-order-work-tray";
import type { PizzaSummaryItem } from "../../../lib/pizza-capture";

export interface PizzaSummaryChip {
  readonly key: string;
  readonly name: string;
  readonly kind: PizzaSummaryItem["kind"];
  readonly quantity: number;
  readonly chargeMinor: number;
  readonly chargedElsewhere?: boolean;
  /** `null` for what is not taken off from here (the flavor's recipe). */
  readonly onRemove: (() => void) | null;
}

export interface PizzaSummaryBlock {
  readonly key: string;
  readonly title: string;
  /** Opens the half's tab; `null` on a whole pizza. */
  readonly onSelect: (() => void) | null;
  readonly chips: readonly PizzaSummaryChip[];
}

const emptyText = "Sin ingredientes aún";

function chipLabel({ kind, name, quantity }: PizzaSummaryChip): string {
  if (kind === "removed") return `Sin ${name}`;
  return quantity > 1 ? `${name} ×${quantity}` : name;
}

/**
 * «Tu pizza»: what each half carries, always at hand. It sticks to the top of the sheet; on narrow screens it
 * starts folded to one line per half.
 */
export function PizzaSummary({ blocks, wholeChips, currency, disabled }: {
  readonly blocks: readonly PizzaSummaryBlock[];
  readonly wholeChips: readonly PizzaSummaryChip[];
  readonly currency: string;
  readonly disabled: boolean;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const chip = (entry: PizzaSummaryChip, from: string) => {
    const price = entry.chargeMinor > 0 ? `+${formatMinorUnits(entry.chargeMinor, currency)}`
      : entry.chargedElsewhere ? `Ya cobrado · ${formatMinorUnits(0, currency)}`
      : entry.kind === "recipe" || entry.kind === "removed" ? null : "Gratis";
    const body = <>
      <span className={entry.kind === "removed" ? "text-text-muted line-through" : "font-semibold text-text"}>{chipLabel(entry)}</span>
      {price !== null && <span className="text-text-muted">{price}</span>}
    </>;
    return <li key={entry.key} className="flex min-w-0">
      {entry.onRemove === null
        ? <span className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${entry.kind === "removed" ? "border-dashed border-border bg-bg" : "border-border bg-surface"}`}>{body}</span>
        : <button type="button" disabled={disabled} aria-label={`Quitar ${entry.name} de ${from}`} onClick={entry.onRemove}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-accent bg-accent-soft px-3 py-1 text-left text-xs transition-colors hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50">
          {body}<span aria-hidden="true" className="text-sm font-semibold text-accent">✕</span>
        </button>}
    </li>;
  };
  const chipList = (chips: readonly PizzaSummaryChip[], from: string) =>
    <ul className="flex flex-wrap items-center gap-1.5">{chips.map((entry) => chip(entry, from))}</ul>;
  const fold = open ? "" : "max-lg:hidden";

  return <section aria-label="Tu pizza" data-testid="pizza-summary"
    className="sticky -top-2 z-10 order-first grid max-h-[45dvh] content-start gap-2 overflow-y-auto rounded-2xl border border-accent bg-surface p-2.5 shadow-md sm:-top-3 lg:order-none">
    <div className="flex items-center justify-between gap-2">
      <h3 className="font-heading text-base font-bold leading-tight text-text">Tu pizza</h3>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="-my-1 min-h-11 rounded-lg px-3 text-sm font-semibold text-accent focus-visible:outline-2 focus-visible:outline-accent lg:hidden">
        {open ? "Ocultar" : "Ver detalle"}
      </button>
    </div>
    {!open && <ul className="grid gap-0.5 text-xs text-text-muted lg:hidden">
      {[...blocks, ...(wholeChips.length === 0 ? [] : [{ key: "whole", title: "Toda la pizza", chips: wholeChips }])]
        .map((block) => <li key={block.key} className="truncate">
          <span className="font-semibold text-text">{block.title}:</span> {block.chips.length === 0 ? emptyText : block.chips.map(chipLabel).join(", ")}
        </li>)}
    </ul>}
    {blocks.map((block) => <div key={block.key} className={`grid gap-1 ${fold}`}>
      {block.onSelect === null
        ? <p className="break-words text-sm font-semibold text-text">{block.title}</p>
        : <button type="button" onClick={block.onSelect}
          className="min-h-11 w-full break-words rounded-lg bg-bg px-2 text-left text-sm font-semibold text-text hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-accent">{block.title}</button>}
      {block.chips.length === 0 ? <p className="text-xs text-text-muted">{emptyText}</p>
        : chipList(block.chips, block.onSelect === null ? "la pizza" : block.title.split(" · ")[0] ?? block.title)}
    </div>)}
    {wholeChips.length > 0 && <div className={`grid gap-1 border-t border-border pt-2 ${fold}`}>
      <p className="text-xs font-semibold text-text-muted">Toda la pizza</p>
      {chipList(wholeChips, "toda la pizza")}
    </div>}
  </section>;
}
