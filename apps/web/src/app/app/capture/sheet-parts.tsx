"use client";

/** Visual pieces shared by the package and pizza sheets, so both keep the same appearance. */
import { useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { CAPTURE_SELECTION_LINE_MAX_QUANTITY, type MenuModifierGroupV1 } from "@super-restaurant/shared-types";
import { formatMinorUnits } from "../../../lib/branch-order-work-tray";
import { menuImagePublicUrl } from "../../../lib/menu-images";

export const sheetIconButton = "inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-lg font-semibold text-text transition-colors hover:bg-bg focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50";
export const sheetAddButton = "inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-accent bg-surface text-xl font-semibold text-accent transition-colors hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50";
export const quotaCard = (selected: boolean, inactive: boolean) => `relative flex min-h-[132px] flex-col justify-between gap-1.5 rounded-xl text-left text-text transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${selected ? "border-[3px] border-accent bg-accent-soft p-1.5" : "border border-border bg-surface p-2"}${inactive ? " opacity-50" : ""}`;
export const packageTile = (selected: boolean, inactive: boolean) => `flex min-h-[72px] w-full items-center gap-2.5 rounded-xl text-left text-text transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${selected ? "border-[3px] border-success bg-success-bg px-2 py-1.5" : "border border-border bg-surface px-2.5 py-2 hover:border-success"}${inactive ? " opacity-50" : ""}`;


export function selectionHint(group: MenuModifierGroupV1): string {
  if (group.minimumQuantity === 0 && group.maximumQuantity === 0) return "Opcional";
  if (group.minimumQuantity > 0 && group.minimumQuantity === group.maximumQuantity) return `Elige ${group.minimumQuantity}`;
  if (group.maximumQuantity === 1) return group.minimumQuantity > 0 ? "Elige 1" : "Opcional";
  if (group.maximumQuantity === 0) return group.minimumQuantity > 0 ? `Elige al menos ${group.minimumQuantity}` : "Sin máximo";
  return group.minimumQuantity > 0 ? `Elige ${group.minimumQuantity} a ${group.maximumQuantity}` : `Hasta ${group.maximumQuantity}`;
}

const sheetBody = "grid min-h-0 flex-1 content-start gap-3 overflow-y-auto overscroll-contain p-2 sm:p-3";

/** Full-screen sheet: photo header, scrollable body and a fixed footer. */
export function SheetFrame({ name, photoUrl, dialogRef, closeRef, closeDisabled, onClose, children, footer, steps,
  roundPhoto = false, compactOnShortDesktop = false, widthClass = "max-w-[88rem]", bodyClassName = sheetBody, bodyRef }: {
  readonly name: string;
  readonly photoUrl: string | null;
  readonly dialogRef: RefObject<HTMLDivElement | null>;
  readonly closeRef: RefObject<HTMLButtonElement | null>;
  readonly closeDisabled: boolean;
  readonly onClose: () => void;
  readonly children: ReactNode;
  /** Alerts and the action bar, always visible under the body. */
  readonly footer: ReactNode;
  /** Progress of a guided sheet: its own row, or the title row on short landscape screens. */
  readonly steps?: ReactNode;
  readonly roundPhoto?: boolean;
  /** Draws the whole panel smaller on short mouse-driven screens (`short-desk`); small text is raised so it stays ~11px. */
  readonly compactOnShortDesktop?: boolean;
  readonly widthClass?: string;
  readonly bodyClassName?: string;
  readonly bodyRef?: RefObject<HTMLDivElement | null>;
}) {
  const [failedPhotoUrl, setFailedPhotoUrl] = useState<string | null>(null);
  return createPortal(<div ref={dialogRef} className="fixed inset-0 z-50 flex items-end justify-center bg-[oklch(10%_0.02_250_/_.45)] sm:items-center"
    role="dialog" aria-modal="true" aria-labelledby="product-sheet-title"
    onClick={(event) => {
      // A guided sheet may shrink between steps: the second tap of a double tap must not land on the backdrop and close it.
      if (event.target === event.currentTarget && !closeDisabled && (steps === undefined || event.detail < 2)) onClose();
    }}>
    <div className={`flex max-h-[94dvh] w-full ${widthClass} flex-col overflow-hidden rounded-t-2xl bg-surface shadow-2xl sm:rounded-3xl ${compactOnShortDesktop ? "short-desk:max-h-[calc(94dvh/0.85)] short-desk:[zoom:0.85] short-desk:[--text-xs:0.8125rem]" : ""}`}>
      <header className={`flex items-center gap-3 px-4 py-2 sm:gap-4 sm:px-6 ${compactOnShortDesktop ? "short-desk:py-1" : ""} ${steps === undefined ? "" : "flex-wrap gap-y-1"}`}>
        {photoUrl !== null && failedPhotoUrl !== photoUrl
          ? <img src={photoUrl} alt="" loading="lazy" onError={() => setFailedPhotoUrl(photoUrl)}
            className={roundPhoto ? "size-12 shrink-0 rounded-full bg-bg/40 object-cover sm:size-14 short-desk:size-11" : "size-16 shrink-0 rounded-xl bg-bg/40 object-contain"} />
          : <span aria-hidden="true" className={roundPhoto ? "flex size-12 shrink-0 items-center justify-center rounded-full bg-accent-soft text-2xl font-bold text-accent sm:size-14" : "flex size-16 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-2xl font-bold text-accent"}>{name.trim().charAt(0).toLocaleUpperCase("es-MX")}</span>}
        <h2 id="product-sheet-title" className="min-w-0 flex-1 break-words font-heading text-xl font-bold leading-tight text-text sm:text-3xl">{name}</h2>
        {steps !== undefined && <div className="order-last flex w-full justify-center [@media(min-width:1024px)_and_(max-height:760px)]:order-none [@media(min-width:1024px)_and_(max-height:760px)]:w-auto">{steps}</div>}
        <button ref={closeRef} type="button" aria-label="Cerrar (Esc)" disabled={closeDisabled} onClick={onClose}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl border border-border bg-surface text-xl font-semibold text-text transition-colors hover:bg-bg focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50">✕</button>
      </header>
      <div ref={bodyRef} className={bodyClassName}>{children}</div>
      {footer}
    </div>
  </div>, document.body);
}

export function SheetFooter({ quantity, quantityDisabled, onQuantity, totalMinor, taxMinor, currency, catalogConflict, submitDisabled, submitLabel, onSubmit }: {
  readonly quantity: number;
  readonly quantityDisabled: boolean;
  readonly onQuantity: (quantity: number) => void;
  readonly totalMinor: number | null;
  readonly taxMinor: number | null;
  readonly currency: string;
  readonly catalogConflict: boolean;
  readonly submitDisabled: boolean;
  readonly submitLabel: string;
  readonly onSubmit: () => void;
}) {
  return <footer className="flex flex-col gap-3 border-t border-border bg-surface px-4 py-2 sm:flex-row sm:items-center sm:gap-4 sm:px-6 sm:py-2.5">
    <QuantityControl quantity={quantity} disabled={quantityDisabled} onQuantity={onQuantity} />
    <span aria-hidden="true" className="hidden h-10 w-px bg-border sm:block" />
    <div className="min-w-0 flex-1" role="status">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-sm font-semibold text-text">Total estimado</span>
        <span className="font-heading text-2xl font-bold text-accent sm:text-3xl">{totalMinor === null ? "Se confirma al agregar" : formatMinorUnits(totalMinor, currency)}</span>
      </div>
      {taxMinor !== null && taxMinor > 0 && <p className="text-xs text-text-muted">Incluye IVA {formatMinorUnits(taxMinor, currency)}</p>}
      {catalogConflict && <p className="text-xs text-error">El menú cambió, recarga.</p>}
    </div>
    <button type="button" disabled={submitDisabled} onClick={onSubmit}
      className="min-h-[52px] w-full rounded-xl bg-accent px-6 py-3 text-base font-semibold text-white transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:min-w-[24rem]">
      {submitLabel}
    </button>
  </footer>;
}

export function QuantityControl({ quantity, disabled, onQuantity }: {
  readonly quantity: number;
  readonly disabled: boolean;
  readonly onQuantity: (quantity: number) => void;
}) {
  return <div className="flex items-center gap-3">
    <span className="text-sm font-semibold text-text">Cantidad</span>
    <div className="flex items-center gap-2">
      <button type="button" className={sheetIconButton} aria-label="Menos" disabled={disabled || quantity <= 1}
        onClick={() => onQuantity(Math.max(1, quantity - 1))}>−</button>
      <span className="min-w-8 text-center text-xl font-bold text-text">{quantity}</span>
      <button type="button" className={sheetIconButton} aria-label="Más" disabled={disabled || quantity >= CAPTURE_SELECTION_LINE_MAX_QUANTITY}
        onClick={() => onQuantity(Math.min(CAPTURE_SELECTION_LINE_MAX_QUANTITY, quantity + 1))}>+</button>
    </div>
  </div>;
}

export function NoteField({ value, maxLength, disabled, onChange, bordered = true }: {
  readonly bordered?: boolean;
  readonly value: string;
  readonly maxLength: number;
  readonly disabled: boolean;
  readonly onChange: (value: string) => void;
}) {
  return <div className={bordered ? "grid gap-2 border-t border-border pt-4" : "grid gap-1"}>
    <label htmlFor="product-sheet-note" className="flex items-center gap-2 text-sm font-semibold text-text">
      <NoteIcon className="size-4 text-accent" />
      <span>Nota para cocina</span><span className="font-normal text-text-muted">(opcional)</span>
    </label>
    <textarea id="product-sheet-note" rows={2} maxLength={maxLength} disabled={disabled}
      placeholder="Ej. sin cebolla, bien cocida" value={value}
      onChange={(event) => onChange(event.target.value.slice(0, maxLength))}
      className={bordered ? "min-h-20 w-full resize-y rounded-xl border border-border bg-surface px-3 py-2 text-sm font-normal text-text focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
        : "min-h-14 w-full resize-y rounded-xl border border-border bg-surface px-3 py-2 text-sm font-normal text-text focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"} />
  </div>;
}

export function OptionThumb({ imagePath, name, supabaseUrl, variant, className = "" }: {
  readonly imagePath: string | null;
  readonly name: string;
  readonly supabaseUrl: string;
  readonly variant: "card" | "tile" | "chip" | "media";
  /** Size, shape and fit of the `media` variant; no color utilities. */
  readonly className?: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const url = menuImagePublicUrl(supabaseUrl, imagePath);
  const initial = name.trim().charAt(0).toLocaleUpperCase("es-MX") || "?";
  if (variant === "media") {
    return url !== null && failedUrl !== url
      ? <img src={url} alt="" loading="lazy" onError={() => setFailedUrl(url)} className={`shrink-0 rounded-lg ${className}`} />
      : <span aria-hidden="true" className={`flex shrink-0 items-center justify-center rounded-lg bg-accent-soft text-2xl font-bold text-accent ${className}`}>{initial}</span>;
  }
  if (variant === "chip") {
    return url !== null && failedUrl !== url
      ? <img src={url} alt="" loading="lazy" onError={() => setFailedUrl(url)} className="size-7 shrink-0 rounded-full bg-bg/40 object-contain" />
      : <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-surface text-sm font-bold text-accent">{initial}</span>;
  }
  if (url !== null && failedUrl !== url) {
    return variant === "tile"
      ? <img src={url} alt="" loading="lazy" onError={() => setFailedUrl(url)} className="size-12 shrink-0 rounded-lg bg-bg/40 object-contain sm:size-16" />
      : <img src={url} alt="" loading="lazy" onError={() => setFailedUrl(url)} className="size-16 shrink-0 rounded-lg bg-bg/40 object-contain 2xl:size-20" />;
  }
  return variant === "tile"
    ? <span aria-hidden="true" className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-accent text-base font-bold text-white sm:size-16">{initial}</span>
    : <span aria-hidden="true" className="flex size-16 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-2xl font-bold text-accent 2xl:size-20">{initial}</span>;
}

export function GroupBowlIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" className="size-5" aria-hidden="true">
    <path d="M4 11h16a8 8 0 0 1-16 0Z" strokeLinejoin="round" />
    <path d="M8 8c0-1.4.9-2.7 2.2-3.2M12.5 8c0-1.8 1.1-3.1 2.7-3.4M5.5 19h13" strokeLinecap="round" />
  </svg>;
}

export function LayersIcon({ className = "size-5" }: { readonly className?: string }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" className={className} aria-hidden="true">
    <path d="m12 3 9 5-9 5-9-5 9-5Z" strokeLinejoin="round" />
    <path d="m3 12 9 5 9-5M3 16l9 5 9-5" strokeLinejoin="round" strokeLinecap="round" />
  </svg>;
}

function NoteIcon({ className = "size-4" }: { readonly className?: string }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" className={className} aria-hidden="true">
    <path d="M5 4h14v16H5z" strokeLinejoin="round" />
    <path d="M8 8h8M8 12h8M8 16h5" strokeLinecap="round" />
  </svg>;
}

/* Selectable cards of the pizza steps. The card is a plain box: its main button stretches over it (`pickStretch`)
   and the quantity buttons sit above as siblings, so there are never nested buttons. */
export const pickCard = (selected: boolean, inactive: boolean) => `relative flex min-w-0 rounded-xl text-left text-text transition-colors ${selected ? "border-2 border-accent bg-accent-soft p-[7px]" : "border border-border bg-surface p-2 hover:border-accent"}${inactive ? " opacity-50" : ""}`;
export const pickStretch = "after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-accent disabled:cursor-default";
const roundMark = "flex size-8 items-center justify-center rounded-full border border-accent bg-surface text-lg font-semibold text-accent";

export interface PickStepper {
  readonly count: number;
  readonly addDisabled: boolean;
  readonly removeDisabled: boolean;
  readonly onStep: (delta: -1 | 1) => void;
}

/** Corner mark of a selected card: a check, or the portions when there are several. */
export function PickBadge({ name, stepper }: { readonly name: string; readonly stepper?: PickStepper | undefined }) {
  const mark = stepper !== undefined && stepper.count > 1 ? `×${stepper.count}` : "✓";
  const style = "pointer-events-none absolute right-1 top-1 z-10 flex size-6 items-center justify-center rounded-full bg-accent text-xs font-bold text-white";
  return stepper === undefined
    ? <span aria-hidden="true" className={style}>{mark}</span>
    : <span aria-label={`${stepper.count} unidades de ${name}`} className={style}>{mark}</span>;
}

/** Bottom-right controls of a card: − + for a repeatable pick, a decorative + while not chosen. */
export function PickControls({ name, selected, stepper }: {
  readonly name: string;
  readonly selected: boolean;
  readonly stepper?: PickStepper | undefined;
}) {
  if (stepper === undefined) {
    return <span aria-hidden="true" className="ml-auto flex size-11 items-center justify-center">
      {!selected && <span className={roundMark}>+</span>}
    </span>;
  }
  const button = "inline-flex size-11 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50";
  return <span className="relative z-10 ml-auto flex items-center">
    <button type="button" className={button} aria-label={`Quitar una unidad de ${name}`} disabled={stepper.removeDisabled}
      onClick={() => stepper.onStep(-1)}><span aria-hidden="true" className={roundMark}>−</span></button>
    <button type="button" className={button} aria-label={`Agregar una unidad de ${name}`} disabled={stepper.addDisabled}
      onClick={() => stepper.onStep(1)}><span aria-hidden="true" className={roundMark}>+</span></button>
  </span>;
}
