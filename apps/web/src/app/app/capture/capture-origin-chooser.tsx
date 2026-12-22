"use client";

import { useEffect, type ReactNode, type RefObject } from "react";
import type { CaptureSourceChannelV1 } from "@super-restaurant/shared-types";
import { CaptureOriginIcon } from "./capture-origin";

const cardBase = "relative flex min-h-48 w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 px-4 py-6 text-center text-text transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-wait disabled:opacity-60 sm:min-h-[250px]";
const phoneCard = `${cardBase} border-accent bg-[oklch(97%_0.025_220)] hover:bg-[oklch(95%_0.04_215)]`;
const counterCard = `${cardBase} border-[oklch(88%_0.035_155)] bg-[oklch(97.5%_0.025_150)] hover:border-accent hover:bg-[oklch(95%_0.04_150)]`;
const tableCard = `${cardBase} border-[oklch(89%_0.045_90)] bg-[oklch(97.5%_0.045_90)] hover:border-accent hover:bg-[oklch(95%_0.06_90)]`;
const badgeBase = "absolute right-4 top-4 inline-flex h-7 min-w-7 items-center justify-center rounded-md px-2 text-xs font-semibold";
const optionTitle = "font-heading text-xl font-bold text-text sm:text-2xl";
const optionSubtitle = "text-sm text-text-muted sm:text-base";

function RightArrowIcon(): ReactNode {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>;
}

export function CaptureOriginChooser({ busy, disabled, focusRef, onChoose }: {
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly focusRef: RefObject<HTMLButtonElement | null>;
  readonly onChoose: (origin: CaptureSourceChannelV1 | null) => void;
}): ReactNode {
  useEffect(() => { if (!disabled) focusRef.current?.focus(); }, [disabled, focusRef]);
  return <div role="dialog" aria-modal="true" aria-busy={busy} aria-labelledby="capture-origin-title" data-testid="capture-origin-chooser"
    className="fixed inset-0 z-50 flex items-center justify-center bg-[oklch(10%_0.02_250_/_0.45)] p-4 sm:p-6">
    <div className="max-h-full w-full max-w-4xl overflow-y-auto rounded-2xl border border-border bg-surface p-4 shadow-2xl sm:p-8">
      <h2 id="capture-origin-title" className="break-words text-center font-heading text-2xl font-bold text-text sm:text-3xl">Nueva captura</h2>
      <p className="mt-2 text-center text-base text-text-muted sm:text-lg">Selecciona el origen del pedido.</p>
      <div className="mt-6 grid grid-cols-1 gap-3 sm:mt-8 sm:grid-cols-3 sm:gap-5">
        <button ref={focusRef} type="button" className={phoneCard} disabled={disabled} onClick={() => onChoose("phone")} data-testid="capture-origin-phone">
          <span aria-hidden="true" className={`${badgeBase} bg-accent-soft text-accent`}>1</span>
          <CaptureOriginIcon channel="phone" size={64} />
          <span className={optionTitle}>Telefónica</span>
          <span className={optionSubtitle}>Pedido por llamada o WhatsApp</span>
        </button>
        <button type="button" className={counterCard} disabled={disabled} onClick={() => onChoose("counter")} data-testid="capture-origin-counter">
          <span aria-hidden="true" className={`${badgeBase} bg-[oklch(92%_0.025_155)] text-text`}>2</span>
          <CaptureOriginIcon channel="counter" size={64} />
          <span className={optionTitle}>Mostrador</span>
          <span className={optionSubtitle}>Atención en mostrador</span>
        </button>
        <button type="button" className={tableCard} disabled={disabled} onClick={() => onChoose("table")} data-testid="capture-origin-table">
          <span aria-hidden="true" className={`${badgeBase} bg-[oklch(92%_0.045_90)] text-text-muted`}>3</span>
          <CaptureOriginIcon channel="table" size={64} />
          <span className={optionTitle}>Mesa</span>
          <span className={optionSubtitle}>Servicio en mesa</span>
        </button>
      </div>
      <div className="mt-6 flex justify-end border-t border-border pt-4 sm:mt-8 sm:pt-5">
        <button type="button" data-testid="capture-origin-skip" disabled={disabled} onClick={() => onChoose(null)}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-surface px-4 py-2 text-sm font-semibold text-text hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-wait disabled:opacity-60">
          Saltar por ahora
          <RightArrowIcon />
        </button>
      </div>
    </div>
  </div>;
}
