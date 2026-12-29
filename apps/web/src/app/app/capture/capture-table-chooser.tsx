"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { trapFocusIndex } from "../../../lib/focus-trap";
import type { CaptureConfirmationContext } from "../../../lib/capture-confirmation-context";

export function CaptureTableChooser({ context, onClose, onChoose }: {
  readonly context: CaptureConfirmationContext | undefined;
  readonly onClose: () => void;
  readonly onChoose: (tableId: string) => void;
}): ReactNode {
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); }
      if (event.key === "Tab") {
        const buttons = Array.from(dialogRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
        const target = trapFocusIndex(buttons.length, buttons.indexOf(document.activeElement as HTMLButtonElement), event.shiftKey);
        if (target !== null) { event.preventDefault(); buttons[target]?.focus(); }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);
  const tables = context?.tables;
  const groups = context?.zones?.map(zone => ({ ...zone, tables: tables?.filter(table => table.zoneId === zone.zoneId) ?? [] })) ?? [];
  const ungrouped = tables?.filter(table => !groups.some(group => group.zoneId === table.zoneId)) ?? [];
  return <div role="dialog" aria-modal="true" aria-labelledby="capture-table-title"
    className="fixed inset-0 z-50 flex items-center justify-center bg-[oklch(10%_0.02_250_/_0.45)] p-4">
    <div ref={dialogRef} className="max-h-full w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-surface p-5 shadow-2xl">
      <div className="flex items-center justify-between gap-3">
        <h2 id="capture-table-title" className="font-heading text-xl font-bold">Selecciona una mesa</h2>
        <button ref={closeRef} type="button" className="min-h-11 min-w-11 rounded-lg px-3 focus-visible:outline-2 focus-visible:outline-accent" onClick={onClose}>Cerrar</button>
      </div>
      {tables == null ? <p role="alert" className="mt-4">No fue posible leer el plano de mesas. Recarga e int?ntalo de nuevo.</p>
        : tables.length === 0 ? <p role="status" className="mt-4">No hay mesas en el plano de esta sucursal.</p>
        : [...groups, { zoneId: "", name: "Mesas", tables: ungrouped }].filter(group => group.tables.length > 0).map(group =>
          <section key={group.zoneId} className="mt-4">
            <h3 className="font-semibold">{group.name}</h3>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">{group.tables.map(table =>
              <button key={table.tableId} type="button" onClick={() => onChoose(table.tableId)}
                className="min-h-11 rounded-xl border border-border px-3 py-2 text-left hover:bg-bg focus-visible:outline-2 focus-visible:outline-accent">
                <span className="block font-semibold">{table.name}</span><span className="text-sm text-text-muted">{table.capacity} personas</span>
              </button>)}</div>
          </section>)}
    </div>
  </div>;
}
