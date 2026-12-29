/** Frame pieces of the three-step pizza sheet: the progress indicator and the fixed action bar. */
import type { ReactNode } from "react";
import { formatMinorUnits } from "../../../lib/branch-order-work-tray";
import { QuantityControl } from "./sheet-parts";

export type PizzaStep = 1 | 2 | 3;

const stepNames = ["Armar pizza", "Adicionales", "Confirmar"] as const;

export function PizzaProgress({ step }: { readonly step: PizzaStep }): ReactNode {
  return <ol aria-label="Progreso" className="flex items-center gap-2">
    {stepNames.map((name, index) => {
      const number = index + 1;
      const state = number === step ? "active" : number < step ? "done" : "pending";
      return <li key={name} aria-current={state === "active" ? "step" : undefined} className="flex items-center gap-2">
        {index > 0 && <span aria-hidden="true" className="h-px w-5 bg-border sm:w-8" />}
        <span className={state === "active" ? "inline-flex min-h-9 items-center gap-2 rounded-full bg-accent py-1 pl-1.5 pr-4 text-sm font-semibold text-white"
          : state === "done" ? "inline-flex min-h-9 items-center gap-2 rounded-full bg-accent/80 py-1 pl-1.5 pr-1.5 text-sm font-semibold text-white sm:pr-4"
            : "inline-flex min-h-9 items-center gap-2 text-sm font-semibold text-text-muted"}>
          <span className={state === "pending" ? "flex size-6 items-center justify-center rounded-full bg-border text-xs font-bold text-text"
            : "flex size-6 items-center justify-center rounded-full bg-surface text-xs font-bold text-accent"}>{state === "done" ? "✓" : number}</span>
          <span className={state === "active" ? "whitespace-nowrap" : "whitespace-nowrap max-sm:sr-only"}>{name}</span>
        </span>
      </li>;
    })}
  </ol>;
}

const primary = "min-h-[52px] short-desk:min-h-11 short-desk:py-2 w-full rounded-xl bg-accent px-6 py-3 text-base font-semibold text-white transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:min-w-[18rem]";
const secondary = "min-h-[52px] short-desk:min-h-11 rounded-xl border border-border bg-surface px-4 py-2 text-base font-semibold text-text hover:bg-bg focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50";
const divider = <span aria-hidden="true" className="hidden h-10 w-px bg-border sm:block" />;

export function PizzaFooter({ step, quantity, locked, totalMinor, taxMinor, currency, catalogConflict, blockedReason, submitDisabled, submitLabel, onQuantity, onStep, onSubmit }: {
  readonly step: PizzaStep;
  readonly quantity: number;
  readonly locked: boolean;
  readonly totalMinor: number | null;
  readonly taxMinor: number | null;
  readonly currency: string;
  readonly catalogConflict: boolean;
  /** Why the main button is disabled, `null` when it is not (or while saving). */
  readonly blockedReason: string | null;
  readonly submitDisabled: boolean;
  readonly submitLabel: string;
  readonly onQuantity: (quantity: number) => void;
  readonly onStep: (step: PizzaStep) => void;
  /** Only the last step adds the pizza. */
  readonly onSubmit: () => void;
}): ReactNode {
  const arrow = <span aria-hidden="true">→</span>;
  return <footer className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border bg-surface px-4 py-2 sm:px-6 sm:py-2.5 short-desk:py-1.5">
    {step === 1 ? <QuantityControl quantity={quantity} disabled={locked} onQuantity={onQuantity} />
      : <button type="button" className={secondary} disabled={locked} onClick={() => onStep(step === 3 ? 2 : 1)}><span aria-hidden="true">← </span>Regresar</button>}
    {divider}
    <div className="min-w-0 flex-1">
      {step !== 3 && <div role="status">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <span className="text-sm font-semibold text-text">Total estimado</span>
          <span className="font-heading text-2xl font-bold text-accent">{totalMinor === null ? "Se confirma al agregar" : formatMinorUnits(totalMinor, currency)}</span>
        </div>
        {taxMinor !== null && taxMinor > 0 && <p className="text-xs text-text-muted">Incluye IVA {formatMinorUnits(taxMinor, currency)}</p>}
      </div>}
      {catalogConflict && <p className="text-xs text-error">El menú cambió, recarga.</p>}
      <p role="status" className="text-xs font-semibold text-error">{blockedReason}</p>
    </div>
    {/* A key per step keeps a button from turning into the next one; the second tap of a double tap is ignored too. */}
    {step === 3
      ? <button key="submit" type="button" className={primary} disabled={submitDisabled}
        onClick={(event) => { if (event.detail < 2) onSubmit(); }}><span aria-hidden="true">✓ </span>{submitLabel}</button>
      : <button key={`next-${step}`} type="button" className={primary} disabled={blockedReason !== null}
        onClick={(event) => { if (event.detail < 2) onStep(step === 1 ? 2 : 3); }}>
        {step === 1 ? "Continuar a adicionales" : "Continuar a confirmación"} {arrow}
      </button>}
  </footer>;
}
