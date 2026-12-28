import type { ReactNode } from "react";
import { formatMinorUnits } from "../../../lib/branch-order-work-tray";
import type { PizzaSummaryItem } from "../../../lib/pizza-capture";
import { PizzaSliceIcon } from "./pizza-icons";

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
  readonly key: "a" | "b";
  readonly title: string;
  /** `null` while the half has no flavor yet. */
  readonly productName: string | null;
  readonly active: boolean;
  /** Makes this the half being edited; `null` on a whole pizza. */
  readonly onSelect: (() => void) | null;
  readonly chips: readonly PizzaSummaryChip[];
}

const emptyText = "Sin ingredientes aún";

function chipLabel({ kind, name, quantity }: PizzaSummaryChip): string {
  if (kind === "removed") return `Sin ${name}`;
  return quantity > 1 ? `${name} ×${quantity}` : name;
}

function ChipBody({ entry, currency }: { readonly entry: PizzaSummaryChip; readonly currency: string }) {
  const price = entry.chargeMinor > 0 ? `+${formatMinorUnits(entry.chargeMinor, currency)}`
    : entry.chargedElsewhere ? `Ya cobrado · ${formatMinorUnits(0, currency)}`
    : entry.kind === "recipe" || entry.kind === "removed" ? null : "Gratis";
  return <>
    <span className={entry.kind === "removed" ? "text-text-muted line-through" : "font-semibold text-text"}>{chipLabel(entry)}</span>
    {price !== null && <span className="text-text-muted">{price}</span>}
  </>;
}

/** The capsules of one half. Without `from` they are read-only. */
export function PizzaChips({ chips, currency, from, disabled = false }: {
  readonly chips: readonly PizzaSummaryChip[];
  readonly currency: string;
  readonly from?: string | undefined;
  readonly disabled?: boolean;
}): ReactNode {
  return <ul className="flex flex-wrap items-center gap-1.5">
    {chips.map((entry) => <li key={entry.key} className="flex min-w-0">
      {from === undefined || entry.onRemove === null
        ? <span className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${entry.kind === "removed" ? "border-dashed border-border bg-bg" : "border-border bg-surface"}`}>
          <ChipBody entry={entry} currency={currency} />
        </span>
        // Only the ✕ removes: a tap on the rest of the capsule reaches the card and picks that half.
        : <span className="pointer-events-none inline-flex min-h-11 items-center gap-1.5 rounded-full border border-accent bg-surface pl-3 text-left text-xs">
          <ChipBody entry={entry} currency={currency} />
          <button type="button" disabled={disabled} aria-label={`Quitar ${entry.name} de ${from}`} onClick={entry.onRemove}
            className="pointer-events-auto relative z-10 inline-flex size-11 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-accent hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50">
            <span aria-hidden="true">✕</span>
          </button>
        </span>}
    </li>)}
  </ul>;
}

const halfCard = (active: boolean) => `relative grid content-start gap-2 rounded-xl ${active ? "border-2 border-accent bg-accent-soft p-[9px]" : "border border-border bg-surface p-2.5"}`;

/** «Tu pizza»: what each half carries. On a split pizza the cards are also how the half to edit is chosen. */
export function PizzaSummary({ blocks, currency, disabled, addedCount, included }: {
  readonly blocks: readonly PizzaSummaryBlock[];
  readonly currency: string;
  readonly disabled: boolean;
  /** Portions added by the operator (the recipe does not count); shown on a whole pizza. */
  readonly addedCount: number;
  /** «X de N incluidos», when the pizza has a free quota. */
  readonly included: string | null;
}): ReactNode {
  const split = blocks.length > 1;
  return <section aria-label="Tu pizza" data-testid="pizza-summary" className="grid content-start gap-2">
    <div>
      <h3 className="font-heading text-lg font-bold leading-tight text-text">Tu pizza</h3>
      <p className="text-xs text-text-muted">{split ? "Selecciona la mitad que quieres editar" : "Tu selección de ingredientes"}</p>
    </div>
    {blocks.map((block) => block.onSelect === null
      ? <div key={block.key} className="grid content-start gap-2 rounded-xl border border-border bg-surface p-2.5">
        <div className="flex items-center gap-2">
          <PizzaSliceIcon side="whole" className="size-8 shrink-0 text-accent" />
          <h4 className="min-w-0 break-words text-sm font-bold text-text">{block.title} · {block.productName}</h4>
        </div>
        <p className="flex flex-wrap items-center gap-2 text-xs empty:hidden">
          {addedCount > 0 && <span className="rounded-full bg-accent-soft px-2.5 py-1 font-semibold text-accent">{addedCount === 1 ? "1 ingrediente seleccionado" : `${addedCount} ingredientes seleccionados`}</span>}
          {included !== null && <span className="text-text-muted">{included}</span>}
        </p>
        {block.chips.length === 0 ? <p className="text-xs text-text-muted">{emptyText}</p>
          : <PizzaChips chips={block.chips} currency={currency} from="la pizza" disabled={disabled} />}
      </div>
      : <div key={block.key} className={halfCard(block.active)}>
        <div className="flex items-center gap-2">
          <PizzaSliceIcon side={block.key === "a" ? "left" : "right"} className="size-8 shrink-0 text-accent" />
          <h4 className="min-w-0 flex-1 text-sm font-bold text-text">
            <button type="button" aria-pressed={block.active} onClick={block.onSelect}
              className="min-h-11 w-full break-words text-left after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-accent">
              {block.title} · {block.productName ?? "elegir sabor"}
            </button>
          </h4>
          {block.active && <span className="shrink-0 rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-white">Editando</span>}
        </div>
        {block.productName === null ? <p className="text-xs text-text-muted">elegir sabor</p>
          : block.chips.length === 0 ? <p className="text-xs text-text-muted">{emptyText}</p>
          : <PizzaChips chips={block.chips} currency={currency} from={block.title} disabled={disabled} />}
      </div>)}
  </section>;
}
