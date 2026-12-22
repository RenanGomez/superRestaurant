"use client";

import { useEffect, useRef, useState } from "react";
import type { BranchScope, CancelledWorkCursorV1, CancelledWorkItemV1 } from "@super-restaurant/shared-types";
import { uiButton } from "../../../lib/ui-classes";
import {
  CANCELLED_TRAY_LIMIT,
  cancelledItemKey,
  cancelledItemActorLabel,
  cancelledItemRefundLabel,
  cancelledItemTime,
  cancelledItemTitle,
  cancelledItemTotalLabel,
  mergeCancelledItems,
  type CancelledTrayRequestResult,
} from "../../../lib/order-cancellation";

const button = uiButton();
const errors = {
  denied: "Tu sesión o rol ya no permite ver las canceladas de esta sucursal.",
  invalid: "No se pudo leer la sucursal seleccionada.",
  unavailable: "No se pudo confirmar el resultado. Intenta actualizar.",
} as const;

interface Props {
  readonly scope: BranchScope;
  readonly action: (input: unknown) => Promise<CancelledTrayRequestResult>;
  readonly onOpenDetail: (orderId: string) => void;
  /** Single narrow column while an order detail is open beside the list. */
  readonly compact?: boolean;
  readonly selectedOrderId?: string | undefined;
}

/** "Canceladas": cancelled orders and closed captures, newest first, paged by the server's cursor. */
export function CancelledTray({ scope, action, onOpenDetail, selectedOrderId }: Props) {
  const [items, setItems] = useState<readonly CancelledWorkItemV1[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(items.length / pageSize)));
  const [nextCursor, setNextCursor] = useState<CancelledWorkCursorV1 | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<keyof typeof errors>();
  const seqRef = useRef(0);
  const [timeZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);

  async function load(cursor: CancelledWorkCursorV1 | null, replace: boolean): Promise<void> {
    const seq = ++seqRef.current;
    if (replace) { setItems([]); setNextCursor(null); setLoaded(false); }
    setBusy(true); setError(undefined);
    let result: CancelledTrayRequestResult;
    try { result = await action({ cursor, limit: CANCELLED_TRAY_LIMIT, schemaVersion: 1, scope }); }
    catch { result = { error: "unavailable", ok: false }; }
    if (seq !== seqRef.current) return;
    if (!result.ok) { setError(result.error); if (replace) setLoaded(true); }
    else {
      setItems((current) => replace ? result.value.items : mergeCancelledItems(current, result.value.items));
      setNextCursor(result.value.nextCursor);
      setLoaded(true);
    }
    setBusy(false);
  }

  useEffect(() => { void load(null, true); }, []);

  return <div>
    <div className="flex justify-end">
      <button type="button" className={button} disabled={busy} onClick={() => void load(null, true)}>Actualizar</button>
    </div>
    {error && <p role="alert" className="mt-3 rounded-lg bg-error-bg p-3 text-sm">{errors[error]}</p>}
    {!loaded ? <p role="status" className="mt-4 text-[13px] text-text-muted">Cargando canceladas…</p>
      : items.length === 0
        ? error !== undefined
          ? <div className="mt-4 flex flex-wrap items-center gap-3">
            <p className="text-sm text-text-muted">No se pudieron cargar las canceladas.</p>
            <button type="button" className={button} onClick={() => void load(null, true)}>Reintentar</button>
          </div>
          : <p role="status" className="mt-4 text-[13px] text-text-muted">No hay órdenes ni capturas canceladas.</p>
        : <div className="mt-4 min-w-0 overflow-hidden rounded-lg border border-border"><table className="block w-full border-collapse text-left text-[13px] sm:table">
          <thead className="hidden sm:table-header-group"><tr>{["Folio / hora", "Estado y motivo", "Artículos", "Total"].map((heading) => <th key={heading} className="bg-accent-soft/50 px-3 py-2 text-xs font-semibold text-text">{heading}</th>)}</tr></thead>
          <tbody className="block sm:table-row-group">{items.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((item) => <CancelledCard key={cancelledItemKey(item)}
          item={item} timeZone={timeZone} onOpenDetail={onOpenDetail} selected={item.kind === "order" && item.orderId === selectedOrderId} />)}</tbody></table></div>}
    {items.length > 10 && <div className="mt-3 flex flex-wrap items-center gap-2 text-xs" aria-live="polite">
      <span>Mostrando {(currentPage - 1) * pageSize + 1}-{Math.min(currentPage * pageSize, items.length)} de {items.length}</span>
      <label>Filas por página <select className="min-h-11 rounded-lg border border-border bg-surface px-2 text-xs text-text lg:min-h-9" value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}>{[10, 20, 50].map((size) => <option key={size} value={size}>{size}</option>)}</select></label>
      <button type="button" className={button} disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Anterior</button>
      <span>Página {currentPage} de {Math.ceil(items.length / pageSize)}</span>
      <button type="button" className={button} disabled={currentPage * pageSize >= items.length} onClick={() => setPage(currentPage + 1)}>Siguiente</button>
    </div>}
    {nextCursor !== null && <div className="mt-4">
      <button type="button" className={button} disabled={busy} onClick={() => void load(nextCursor, false)}>Cargar más</button>
    </div>}
  </div>;
}

function CancelledCard({ item, timeZone, onOpenDetail, selected }: {
  readonly selected: boolean;
  readonly item: CancelledWorkItemV1;
  readonly timeZone: string;
  readonly onOpenDetail: (orderId: string) => void;
}) {
  const refund = cancelledItemRefundLabel(item);
  const total = cancelledItemTotalLabel(item);
  const cell = "flex min-w-0 items-center justify-between gap-2 px-3 sm:table-cell sm:py-2";
  const openDetail = item.kind === "order" ? () => onOpenDetail(item.orderId) : undefined;
  return <tr tabIndex={openDetail === undefined ? undefined : 0}
    onClick={openDetail}
    onKeyDown={(event) => {
      if (openDetail === undefined || event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      openDetail();
    }}
    className={`grid grid-cols-1 gap-2 border-b border-border/70 py-3 last:border-b-0 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent sm:table-row sm:h-11 sm:py-0 ${selected ? "bg-selected" : ""} ${openDetail === undefined ? "" : "cursor-pointer hover:bg-bg"}`} aria-current={selected ? "true" : undefined}>
    <td className={cell}><span className="text-xs text-text-muted sm:hidden">Folio / hora</span><div><strong>{item.kind === "capture" ? cancelledItemTitle(item).replace(/^Captura .*? · /u, "Captura · ") : cancelledItemTitle(item)}</strong><p className="text-xs text-text-muted">{cancelledItemTime(item, timeZone)}</p>{item.kind === "order" && item.customerLabel !== null && <p>{item.customerLabel}</p>}</div></td>
    <td className={cell}><span className="text-xs text-text-muted sm:hidden">Estado y motivo</span><div><span className="inline-flex h-7 items-center rounded-full bg-error-bg px-2.5 text-xs font-semibold">Cancelada</span><p>Motivo: {item.reason}</p><p className="text-xs text-text-muted">{cancelledItemActorLabel(item)}</p>{refund !== undefined && <p role="status">{refund}</p>}</div></td>
    <td className={cell}><span className="text-xs text-text-muted sm:hidden">Artículos</span><span>{item.kind === "order" ? `${item.lineCount} ${item.lineCount === 1 ? "línea" : "líneas"}` : "—"}</span></td>
    <td className={cell}><span className="text-xs text-text-muted sm:hidden">Total</span><span className="font-semibold tabular-nums">{total ?? "—"}</span></td>
  </tr>;
}
