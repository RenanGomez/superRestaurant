import type { ReactNode } from "react";
import { formatMinorUnits } from "../../../lib/branch-order-work-tray";
import { useMenuImageBaseUrl } from "../../../lib/menu-image-url-context";
import type { PizzaSummaryItem } from "../../../lib/pizza-capture";
import { PizzaSliceIcon, RestoreIcon } from "./pizza-icons";
import { OptionThumb } from "./sheet-parts";

export interface PizzaSummaryChip {
  readonly key: string;
  readonly name: string;
  readonly kind: PizzaSummaryItem["kind"];
  readonly quantity: number;
  readonly chargeMinor: number;
  readonly chargedElsewhere?: boolean;
  readonly imagePath: string | null;
  /** Removes it or restores a removed recipe ingredient; `null` when it cannot be changed. */
  readonly onToggle: (() => void) | null;
}

export interface PizzaSummaryBlock {
  readonly key: "a" | "b";
  readonly title: string;
  /** `null` while the half has no flavor selected. */
  readonly productName: string | null;
  readonly active: boolean;
  /** Selects this half for editing; `null` on a whole pizza. */
  readonly onSelect: (() => void) | null;
  readonly chips: readonly PizzaSummaryChip[];
}

const emptyText = "Sin ingredientes aún";

function portionLabel({ name, quantity }: PizzaSummaryChip): string {
  return quantity > 1 ? `${name} ×${quantity}` : name;
}

function chipPrice(entry: PizzaSummaryChip, currency: string): string | null {
  return entry.chargeMinor > 0 ? `+${formatMinorUnits(entry.chargeMinor, currency)}`
    : entry.chargedElsewhere ? "Ya cobrado"
    : entry.kind === "recipe" || entry.kind === "removed" ? null : "Gratis";
}

/** A pizza ingredient chip; its optional toggle is the only interactive part. */
function SummaryChip({ entry, currency, from, disabled }: {
  readonly entry: PizzaSummaryChip;
  readonly currency: string;
  readonly from?: string | undefined;
  readonly disabled: boolean;
}) {
  const supabaseUrl = useMenuImageBaseUrl();
  const removed = entry.kind === "removed";
  const price = chipPrice(entry, currency);
  const readOnly = from === undefined;
  // Keep the chip narrow so two chips can fit side by side; the price sits below the name.
  return <span className={`pointer-events-none inline-flex min-h-10 min-w-0 items-center rounded-full border pl-0.5 text-left ${removed ? "border-dashed border-border bg-bg" : "border-accent bg-accent-soft"} ${readOnly || entry.onToggle === null ? "pr-2.5" : "pr-0"}`}>
    <OptionThumb imagePath={entry.imagePath} name={entry.name} supabaseUrl={supabaseUrl} variant="chip" />
    <span className="ml-1 grid min-w-0 py-0.5">
      <span className={`break-words text-[13px] font-bold leading-tight ${removed ? "text-text-muted line-through" : "text-text"}`}>{readOnly && removed ? `Sin ${entry.name}` : portionLabel(entry)}</span>
      {price !== null && <span className="text-xs leading-tight text-text-muted">{price}</span>}
    </span>
    {/* The 44px touch target overlaps the text margin and extends slightly beyond the 40px chip. */}
    {!readOnly && entry.onToggle !== null && <button type="button" disabled={disabled} onClick={entry.onToggle}
      aria-label={removed ? `Restaurar ${entry.name} en ${from}` : `Quitar ${entry.name} de ${from}`}
      className="group pointer-events-auto relative z-10 -my-[3px] -ml-3 -mr-1.5 inline-flex size-11 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-accent focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50">
      <span className="flex size-6 items-center justify-center rounded-full group-hover:bg-surface">
        {removed ? <RestoreIcon className="size-4" /> : <span aria-hidden="true">✕</span>}
      </span>
    </button>}
  </span>;
}

/** The ingredient chips for one half; without `from` they are read-only. */
export function PizzaChips({ chips, currency, from, disabled = false }: {
  readonly chips: readonly PizzaSummaryChip[];
  readonly currency: string;
  readonly from?: string | undefined;
  readonly disabled?: boolean;
}): ReactNode {
  return <ul className="flex flex-wrap items-center gap-1.5">
    {chips.map((entry) => <li key={entry.key} className="flex min-w-0">
      <SummaryChip entry={entry} currency={currency} from={from} disabled={disabled} />
    </li>)}
  </ul>;
}

const halfCard = (active: boolean) => `relative grid content-start gap-2 rounded-xl ${active ? "border-2 border-accent bg-accent-soft p-[9px]" : "border border-border bg-surface p-2.5"}`;

/** Shows the ingredients on each half; on a split pizza, the cards also select the half to edit. */
export function PizzaSummary({ blocks, currency, disabled, addedCount, included }: {
  readonly blocks: readonly PizzaSummaryBlock[];
  readonly currency: string;
  readonly disabled: boolean;
  /** Portions added by the operator, excluding the recipe; shown on a whole pizza. */
  readonly addedCount: number;
  /** The included portion count when the pizza has a free quota. */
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
