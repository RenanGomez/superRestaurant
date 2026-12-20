"use client";

import { useEffect, type ReactNode, type RefObject } from "react";
import type { CaptureSourceChannelV1 } from "@super-restaurant/shared-types";
import { CaptureOriginIcon } from "./capture-origin";

export function CaptureOriginChooser({ busy, customerName, disabled, focusRef, onChoose }: {
  readonly busy: boolean;
  readonly customerName?: string | undefined;
  readonly disabled: boolean;
  readonly focusRef: RefObject<HTMLButtonElement | null>;
  readonly onChoose: (origin: CaptureSourceChannelV1 | null) => void;
}): ReactNode {
  useEffect(() => { if (!disabled) focusRef.current?.focus(); }, [disabled, focusRef]);
  const optionClass = "flex min-h-36 w-full flex-col items-center justify-center gap-3 rounded-3xl border-2 border-border bg-bg p-4 text-center font-heading text-lg font-semibold transition-colors hover:border-accent hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-wait disabled:opacity-60 sm:min-h-44 sm:text-xl";
  return <section aria-busy={busy} aria-labelledby="capture-origin-title" data-testid="capture-origin-chooser"
    className="flex min-h-0 flex-1 items-center justify-center">
    <div className="w-full rounded-xl border border-border bg-surface p-4 sm:p-5">
      <h2 id="capture-origin-title" className="break-words font-heading text-lg font-semibold text-text sm:text-xl">
        {customerName === undefined ? "Inicia una nueva captura" : `Inicia una nueva captura para ${customerName}`}
      </h2>
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
        <button ref={focusRef} type="button" className={optionClass} disabled={disabled} onClick={() => onChoose("phone")} data-testid="capture-origin-phone">
          <CaptureOriginIcon channel="phone" size={56} />
          <span>Telefónica</span>
        </button>
        <button type="button" className={optionClass} disabled={disabled} onClick={() => onChoose("counter")} data-testid="capture-origin-counter">
          <CaptureOriginIcon channel="counter" size={56} />
          <span>Mostrador</span>
        </button>
        <button type="button" className={optionClass} disabled={disabled} onClick={() => onChoose("table")} data-testid="capture-origin-table">
          <CaptureOriginIcon channel="table" size={56} />
          <span>Mesa</span>
        </button>
        <button type="button" className={optionClass} disabled={disabled} onClick={() => onChoose(null)} data-testid="capture-origin-skip">
          <svg aria-hidden="true" width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12h15M13 6l6 6-6 6" /></svg>
          <span>Saltar</span>
        </button>
      </div>
    </div>
  </section>;
}
