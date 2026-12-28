/** Step 3 of the pizza sheet: what will be added and where its price comes from. Nothing is edited here but the quantity and the note. */
import type { ReactNode } from "react";
import { formatMinorUnits } from "../../../lib/branch-order-work-tray";
import { pizzaBreakdownBasis, pizzaPriceBreakdown } from "../../../lib/pizza-capture";
import { ClipboardIcon, PencilIcon, PizzaSliceIcon, PriceTagIcon } from "./pizza-icons";
import { PizzaChips, type PizzaSummaryBlock } from "./pizza-summary";
import { GroupBowlIcon, OptionThumb, QuantityControl } from "./sheet-parts";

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
  readonly taxExcluded: boolean;
  /** Server quote of exactly this selection, `null` while there is none. */
  readonly quote: { readonly subtotalMinor: number; readonly taxMinor: number } | null;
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
  const { basisMinor, lineTaxMinor } = pizzaBreakdownBasis(price);
  const breakdown = pizzaPriceBreakdown({ totalMinor: basisMinor, quantity: price.quantity, additionals });
  const row = "flex items-baseline justify-between gap-3";
  const card = "grid content-start gap-1.5 rounded-2xl border border-border bg-surface p-2.5";
  const title = "flex items-center gap-2 font-heading text-base font-bold text-text";
  return <div className="grid gap-2">
    <h3 data-step-focus tabIndex={-1} className="flex items-center gap-2 rounded font-heading text-lg font-bold leading-tight text-text focus-visible:outline-2 focus-visible:outline-accent">
      <ClipboardIcon className="size-5 text-accent" />Revisar pizza
    </h3>
    <div className="grid gap-2 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] lg:items-start">
      <div className="grid content-start gap-2">
        <section aria-label="Ingredientes" className={card}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className={title}><PizzaSliceIcon side={split ? "left" : "whole"} className="size-5 text-accent" />{split ? "Mitad y mitad" : "Pizza entera"}</h4>
            <button type="button" className={editButton} disabled={disabled} onClick={() => onEdit(1)}><PencilIcon className="size-4" />Editar ingredientes</button>
          </div>
          <div className={split ? "grid gap-2 sm:grid-cols-2" : "grid gap-2"}>
            {blocks.map((block) => <div key={block.key} className="grid content-start gap-1 rounded-xl bg-bg p-2">
              <p className="break-words text-sm font-semibold text-text">{block.title} · {block.productName ?? "elegir sabor"}</p>
              {block.chips.length === 0 ? <p className="text-xs text-text-muted">Sin ingredientes añadidos</p>
                : <PizzaChips chips={block.chips} currency={currency} />}
            </div>)}
          </div>
        </section>
        <section aria-label="Adicionales" className={card}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className={title}><span className="text-accent"><GroupBowlIcon /></span>Adicionales</h4>
            <button type="button" className={editButton} disabled={disabled} onClick={() => onEdit(2)}><PencilIcon className="size-4" />Editar adicionales</button>
          </div>
          {additionals.length === 0 ? <p className="text-sm text-text-muted">Sin adicionales</p>
            : <ul className="grid gap-1.5 sm:grid-cols-2">{additionals.map((item) => <li key={item.key} className="flex min-w-0 items-center gap-2">
              <OptionThumb imagePath={item.imagePath} name={item.name} supabaseUrl={supabaseUrl} variant="media" className="h-12 w-[4.5rem] bg-bg/40 object-cover" />
              <span className="min-w-0 flex-1 break-words text-sm font-semibold leading-tight text-text">{item.name}{item.quantity > 1 && <span className="font-normal text-text-muted"> ×{item.quantity}</span>}</span>
              <span className="shrink-0 text-sm font-semibold text-text">{item.chargeMinor > 0 ? `+${money(item.chargeMinor)}` : "Sin cargo"}</span>
            </li>)}</ul>}
        </section>
        {note}
      </div>
      <section aria-label="Resumen de precio" className={card}>
        <h4 className={title}><PriceTagIcon className="size-5 text-accent" />Resumen de precio</h4>
        {breakdown !== null && <dl className="grid gap-1 text-sm text-text">
          <div className={row}><dt>Pizza configurada</dt><dd>{money(breakdown.pizzaMinor)}</dd></div>
          {additionals.filter((item) => item.chargeMinor > 0).map((item) => <div key={item.key} className={row}>
            <dt className="min-w-0 break-words">{item.quantity > 1 ? `${item.name} ×${item.quantity}` : item.name}</dt><dd>+{money(item.chargeMinor)}</dd>
          </div>)}
          <div className={`${row} border-t border-border pt-1 font-semibold`}><dt>{price.taxExcluded ? "Total unitario sin IVA" : "Total unitario"}</dt><dd>{money(breakdown.unitMinor)}</dd></div>
        </dl>}
        <QuantityControl quantity={price.quantity} disabled={disabled} onQuantity={price.onQuantity} />
        <div className="grid gap-1 border-t border-border pt-2" role="status">
          {lineTaxMinor !== null && <p className={`${row} text-sm text-text`}><span>IVA de toda la línea</span><span>{money(lineTaxMinor)}</span></p>}
          <p className={row}>
            <span className="text-sm font-semibold text-text">Total estimado</span>
            <span className="text-right font-heading text-2xl font-bold text-accent">{price.totalMinor === null ? "Se confirma al agregar" : money(price.totalMinor)}</span>
          </p>
          {lineTaxMinor === null && price.taxMinor !== null && price.taxMinor > 0 && <p className="text-right text-xs text-text-muted">Incluye IVA {money(price.taxMinor)}</p>}
        </div>
      </section>
    </div>
  </div>;
}
