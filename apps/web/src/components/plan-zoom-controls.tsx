"use client";

import type { ReactNode } from "react";

const ZOOM_LEVELS = [50, 75, 100, 125, 150, 200] as const;

function nearestZoomIndex(zoom: number): number {
  let best = 0;
  let distance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < ZOOM_LEVELS.length; index += 1) {
    const current = Math.abs((ZOOM_LEVELS[index] ?? 100) - zoom);
    if (current < distance) { best = index; distance = current; }
  }
  return best;
}

export function nextPlanZoom(zoom: number, direction: -1 | 1): number {
  const index = nearestZoomIndex(zoom);
  const next = ZOOM_LEVELS[Math.max(0, Math.min(ZOOM_LEVELS.length - 1, index + direction))];
  return next ?? 100;
}

function MinusIcon(): ReactNode {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M5 12h14" /></svg>;
}

function PlusIcon(): ReactNode {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>;
}

function FitIcon(): ReactNode {
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3M8 8h8v8H8z" /></svg>;
}

export function PlanZoomControls({ zoom, onZoomChange, onFit, disabled = false }: {
  readonly zoom: number;
  readonly onZoomChange: (zoom: number) => void;
  readonly onFit: () => void;
  readonly disabled?: boolean;
}): ReactNode {
  const canDecrease = zoom > (ZOOM_LEVELS[0] ?? 50);
  const canIncrease = zoom < (ZOOM_LEVELS[ZOOM_LEVELS.length - 1] ?? 200);
  const controlClass = "inline-flex h-11 w-9 items-center justify-center text-text transition-colors hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-45";
  return <div className="flex flex-wrap items-center gap-2">
    <div className="inline-flex items-stretch overflow-hidden rounded-xl border border-border bg-surface shadow-sm" role="group" aria-label="Zoom del plano">
      <button type="button" className={controlClass} aria-label="Reducir zoom" disabled={disabled || !canDecrease}
        onClick={() => onZoomChange(nextPlanZoom(zoom, -1))}><MinusIcon /></button>
      <span aria-live="polite" className="inline-flex h-11 min-w-12 items-center justify-center border-x border-border px-2 text-sm font-semibold tabular-nums text-text">{zoom}%</span>
      <button type="button" className={controlClass} aria-label="Aumentar zoom" disabled={disabled || !canIncrease}
        onClick={() => onZoomChange(nextPlanZoom(zoom, 1))}><PlusIcon /></button>
    </div>
    <button type="button" className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-text shadow-sm transition-colors hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
      disabled={disabled} onClick={() => { onZoomChange(100); onFit(); }}><FitIcon />Ajustar al plano</button>
  </div>;
}
