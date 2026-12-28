/** Step 3 of the pizza sheet: what will be added and where its price comes from. Nothing is edited here but the quantity and the note. */
import type { ReactNode } from "react";
import { formatMinorUnits } from "../../../lib/branch-order-work-tray";
import { pizzaPriceBreakdown } from "../../../lib/pizza-capture";
import { ClipboardIcon, PencilIcon } from "./pizza-icons";
import { PizzaChips, type PizzaSummaryBlock } from "./pizza-summary";
import { OptionThumb, QuantityControl } from "./sheet-parts";

export interface PizzaReviewItem {
  readonly key: string;
  readonly name: string;
  readonly imagePath: string | null;
  readonly quantity: number;
  /** Per pizza, in minor units. */
  readonly chargeMinor: number;
}

export interface PizzaPriceView {
  readonly quantity: number;
  readonly onQuantity: (quantity: number) => void;
  /** Total of the line (server quote or estimate), `null` when unknown. */
  readonly totalMinor: number | null;
  readonly taxMinor: number | null;
}

const editButton = "inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-accent hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50";

export function PizzaReview({ blocks, additionals, note, price, currency, supabaseUrl, disabled, onEdit }: {
  readonly blocks: readonly PizzaSummaryBlock[];
  readonly additionals: readonly PizzaReviewItem[];
  readonly note: ReactNode;
  readonly price: PizzaPriceView;
  readonly currency: string;
  readonly supabaseUrl: string;
  readonly disabled: boolean;
  readonly onEdit: (step: 1 | 2) => void;
}): ReactNode {
  const split = blocks.length > 1;
  const money = (minor: number): string => formatMinorUnits(minor, currency);
  const breakdown = pizzaPriceBreakdown({ totalMinor: price.totalMinor, quantity: price.quantity, additionals });
  const row = "flex items-baseline justify-between gap-3";
  return <div className="grid gap-3">
    <h3 data-step-title tabIndex={-1} className="flex items-center gap-2 font-heading text-xl font-bold leading-tight text-text outline-none">
      <ClipboardIcon className="size-6 text-accent" />Revisar pizza
    </h3>
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] lg:items-start">
      <div className="grid content-start gap-3">
        <section aria-label="Ingredientes" className="grid gap-2 rounded-2xl border border-border bg-surface p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-heading text-base font-bold text-text">{split ? "Mitad y mitad" : "Pizza entera"}</h4>
            <button type="button" className={editButton} disabled={disabled} onClick={() => onEdit(1)}><PencilIcon className="size-4" />Editar ingredientes</button>
          </div>
          <div className={split ? "grid gap-2 sm:grid-cols-2" : "grid gap-2"}>
            {blocks.map((block) => <div key={block.key} className="grid content-start gap-1.5 rounded-xl bg-bg p-2.5">
              <p className="break-words text-sm font-semibold text-text">{block.title} · {block.productName ?? "elegir sabor"}</p>
              {block.chips.length === 0 ? <p className="text-xs text-text-muted">Sin ingredientes añadidos</p>
                : <PizzaChips chips={block.chips} currency={currency} />}
            </div>)}
          </div>
        </section>
        <section aria-label="Adicionales" className="grid gap-2 rounded-2xl border border-border bg-surface p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-heading text-base font-bold text-text">Adicionales</h4>
            <button type="button" className={editButton} disabled={disabled} onClick={() => onEdit(2)}><PencilIcon className="size-4" />Editar adicionales</button>
          </div>
          {additionals.length === 0 ? <p className="text-sm text-text-muted">Sin adicionales</p>
            : <ul className="grid gap-2">{additionals.map((item) => <li key={item.key} className="flex items-center gap-3">
              <OptionThumb imagePath={item.imagePath} name={item.name} supabaseUrl={supabaseUrl} variant="media" className="size-12 object-contain" />
              <span className="min-w-0 flex-1 break-words text-sm font-semibold text-text">{item.name}</span>
              <span className="text-sm text-text-muted">×{item.quantity}</span>
              <span className="text-sm font-semibold text-text">{item.chargeMinor > 0 ? `+${money(item.chargeMinor)}` : "Sin cargo"}</span>
            </li>)}</ul>}
        </section>
        {note}
      </div>
      <section aria-label="Resumen de precio" className="grid content-start gap-2 rounded-2xl border border-border bg-surface p-3">
        <h4 className="font-heading text-base font-bold text-text">Resumen de precio</h4>
        {breakdown !== null && <dl className="grid gap-1 text-sm text-text">
          <div className={row}><dt>Pizza configurada</dt><dd>{money(breakdown.pizzaMinor)}</dd></div>
          {additionals.filter((item) => item.chargeMinor > 0).map((item) => <div key={item.key} className={row}>
            <dt className="min-w-0 break-words">{item.quantity > 1 ? `${item.name} ×${item.quantity}` : item.name}</dt><dd>+{money(item.chargeMinor)}</dd>
          </div>)}
          <div className={`${row} border-t border-border pt-1 font-semibold`}><dt>Total unitario</dt><dd>{money(breakdown.unitMinor)}</dd></div>
        </dl>}
        <QuantityControl quantity={price.quantity} disabled={disabled} onQuantity={price.onQuantity} />
        <div className="border-t border-border pt-2" role="status">
          <p className="text-sm font-semibold text-text">Total estimado</p>
          <p className="font-heading text-3xl font-bold text-accent">{price.totalMinor === null ? "Se confirma al agregar" : money(price.totalMinor)}</p>
          {price.taxMinor !== null && price.taxMinor > 0 && <p className="text-xs text-text-muted">Incluye IVA {money(price.taxMinor)}</p>}
        </div>
      </section>
    </div>
  </div>;
}
