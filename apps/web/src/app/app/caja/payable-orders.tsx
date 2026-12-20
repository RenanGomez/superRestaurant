"use client";

import { Fragment, useRef, useState } from "react";
import { unstable_rethrow } from "next/navigation";
import type {
  BranchOrderWorkItemV1,
  BranchOrderWorkStatusV1,
  BranchOrderWorkTrayV1,
  BranchScope,
  OrderDetailV1,
} from "@super-restaurant/shared-types";
import {
  channelLabel, formatMinorUnits, formatOrderWorkTime, isPayableBranchOrderWorkStatus,
  type BranchOrderTrayRequestResult,
} from "../../../lib/branch-order-work-tray";
import { tableLabel } from "../../../lib/orders-view";
import { branchOrderWorkTrayAction, orderDetailAction } from "../orders/actions";

interface Props {
  readonly initial: BranchOrderTrayRequestResult | undefined;
  readonly scope: BranchScope;
  readonly selectedOrderId: string | undefined;
  readonly tableNames?: Readonly<Record<string, string>> | undefined;
}

const PAGE_SIZE = 10;
const compactBase = "inline-flex h-11 min-h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-70 lg:h-8 lg:min-h-8";
const compactPrimary = compactBase + " border-accent bg-accent text-white hover:border-accent-hover hover:bg-accent-hover";
const compactSecondary = compactBase + " border-border bg-surface text-text hover:bg-bg";
const iconButton = "inline-flex h-11 w-11 min-h-11 min-w-11 items-center justify-center rounded-lg border border-border bg-surface text-text transition-colors hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-70 lg:h-8 lg:w-8 lg:min-h-8 lg:min-w-8";
const tableHeaderClass = "bg-accent-soft/50 px-3 py-2 text-xs font-semibold text-text";

function ChevronLeftIcon({ size = 16 }: { readonly size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6" /></svg>;
}

function ChevronRightIcon({ size = 16 }: { readonly size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6" /></svg>;
}

function statusLabel(status: BranchOrderWorkStatusV1): string {
  return status === "partially_paid" ? "Pago parcial" : status === "open" ? "Abierta" : status === "paid" ? "Pagada" : "Borrador";
}

function statusTone(status: BranchOrderWorkStatusV1): string {
  return status === "partially_paid" ? "bg-accent-soft text-accent" : "bg-success-bg text-text";
}

export function PayableOrders({ initial, scope, selectedOrderId, tableNames }: Props) {
  const [items, setItems] = useState<readonly BranchOrderWorkItemV1[]>(initial?.ok ? initial.value.items : []);
  const [cursor, setCursor] = useState<BranchOrderWorkTrayV1["nextCursor"]>(initial?.ok ? initial.value.nextCursor : null);
  const [error, setError] = useState(initial === undefined || !initial.ok);
  const [busy, setBusy] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, OrderDetailV1>>({});
  const [detailErrors, setDetailErrors] = useState<ReadonlySet<string>>(() => new Set());
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const latestRequest = useRef(0);
  const payable = items.filter((item) => isPayableBranchOrderWorkStatus(item.status));
  const namesMap = new Map(Object.entries(tableNames ?? {}));
  const totalPages = Math.max(1, Math.ceil(payable.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * PAGE_SIZE;
  const visible = payable.slice(start, start + PAGE_SIZE);

  async function load(replace: boolean) {
    if (busy) return;
    const request = ++latestRequest.current;
    setBusy(true);
    try {
      const result = await branchOrderWorkTrayAction({ channel: null, cursor: replace ? null : cursor, limit: 25, schemaVersion: 1, scope });
      if (request !== latestRequest.current) return;
      if (result.ok) {
        setItems((current) => replace ? result.value.items : [...current, ...result.value.items]);
        setCursor(result.value.nextCursor);
        setError(false);
        if (replace) setPage(1);
      } else setError(true);
    } catch { if (request === latestRequest.current) setError(true); }
    finally { if (request === latestRequest.current) setBusy(false); }
  }

  async function toggleExpand(orderId: string) {
    if (expandedId === orderId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(orderId);
    if (details[orderId] === undefined) {
      setLoadingId(orderId);
      setDetailErrors((current) => {
        const next = new Set(current);
        next.delete(orderId);
        return next;
      });
      try {
        const result = await orderDetailAction(orderId);
        if (result.ok) {
          setDetails((prev) => ({ ...prev, [orderId]: result.value }));
        } else {
          setDetailErrors((current) => new Set(current).add(orderId));
        }
      } catch (error) {
        unstable_rethrow(error);
        setDetailErrors((current) => new Set(current).add(orderId));
      } finally {
        setLoadingId((current) => (current === orderId ? null : current));
      }
    }
  }

  function getTitle(item: BranchOrderWorkItemV1): string {
    if (item.channel === "table") {
      return tableLabel(item.tableId ?? null, namesMap, item.accountLabel);
    }
    const trimmed = item.accountLabel?.trim();
    if (trimmed !== undefined && trimmed.length > 0) {
      return `${channelLabel(item.channel)} · ${trimmed}`;
    }
    return item.customerLabel ?? channelLabel(item.channel);
  }

  return (
    <div className="mt-3 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-text-muted">Órdenes de esta sucursal listas para cobrar</p>
        <button type="button" onClick={() => void load(true)} disabled={busy} className={compactSecondary}>
          Actualizar lista
        </button>
      </div>
      {error && <p role="alert" className="mt-2 rounded-lg bg-error-bg px-3 py-2 text-[13px] text-error">No se pudo cargar la lista. Intenta actualizar.</p>}
      {!error && payable.length === 0 && <p role="status" className="mt-2 rounded-lg bg-bg px-3 py-3 text-[13px] text-text-muted">No hay órdenes cobrables en esta página.</p>}
      {payable.length > 0 && (
        <div className="mt-2 min-w-0 overflow-hidden rounded-lg border border-border">
          <table className="block w-full border-collapse text-left text-[13px] sm:table">
            <caption className="sr-only">Órdenes por cobrar</caption>
            <thead className="hidden sm:table-header-group">
              <tr>
                <th scope="col" className={`${tableHeaderClass} w-[84px] rounded-l-lg`}>Hora</th>
                <th scope="col" className={`${tableHeaderClass} w-full`}>Mesa / canal</th>
                <th scope="col" className={`${tableHeaderClass} w-[128px] text-right`}>Total</th>
                <th scope="col" className={`${tableHeaderClass} w-[128px]`}>Estado</th>
                <th scope="col" className={`${tableHeaderClass} w-[200px] rounded-r-lg text-right`}>Acción</th>
              </tr>
            </thead>
            <tbody className="block sm:table-row-group">
              {visible.map((item) => {
                const isExpanded = expandedId === item.orderId;
                const detail = details[item.orderId];
                const isLoading = loadingId === item.orderId;
                const detailFailed = detailErrors.has(item.orderId);
                const title = getTitle(item);

                return (
                  <Fragment key={item.orderId}>
                    <tr className={`grid grid-cols-1 gap-2 border-b border-border/70 py-3 last:border-b-0 sm:table-row sm:h-11 sm:py-0 ${item.orderId === selectedOrderId ? "bg-accent-soft/40" : ""}`}>
                      <td className="flex min-w-0 items-center justify-between gap-2 sm:table-cell sm:px-3 sm:py-2">
                        <span className="text-xs text-text-muted sm:hidden">Hora</span>
                        <span className="whitespace-nowrap tabular-nums text-text">{formatOrderWorkTime(item.createdAt, item.timeZone)}</span>
                      </td>
                      <td className="flex min-w-0 items-center justify-between gap-2 sm:table-cell sm:px-3 sm:py-2">
                        <span className="shrink-0 text-xs text-text-muted sm:hidden">Mesa / canal</span>
                        <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 sm:justify-start">
                          <span className="break-words font-medium text-text">{title}</span>
                          <span className="whitespace-nowrap text-xs text-text-muted">{item.lineCount} {item.lineCount === 1 ? "producto" : "productos"}</span>
                        </span>
                      </td>
                      <td className="flex min-w-0 items-center justify-between gap-2 sm:table-cell sm:px-3 sm:py-2 sm:text-right">
                        <span className="text-xs text-text-muted sm:hidden">Total</span>
                        <span className="whitespace-nowrap font-semibold tabular-nums text-text">{formatMinorUnits(item.totals.totalMinor, item.totals.currency)}</span>
                      </td>
                      <td className="flex min-w-0 items-center justify-between gap-2 sm:table-cell sm:px-3 sm:py-2">
                        <span className="text-xs text-text-muted sm:hidden">Estado</span>
                        <span className={`inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-semibold ${statusTone(item.status)}`}>{statusLabel(item.status)}</span>
                      </td>
                      <td className="min-w-0 sm:table-cell sm:w-[200px] sm:whitespace-nowrap sm:px-3 sm:py-1.5 sm:text-right">
                        <div className="flex flex-nowrap items-center justify-between gap-2 sm:justify-end">
                          <span className="text-xs text-text-muted sm:hidden">Acción</span>
                          <div className="flex flex-nowrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void toggleExpand(item.orderId)}
                              aria-expanded={isExpanded}
                              className={compactSecondary}
                            >
                              {isExpanded ? "Ocultar" : "Ver líneas"}
                            </button>
                            <a
                              href={`/app/caja?orderId=${encodeURIComponent(item.orderId)}#cobrar`}
                              className={compactPrimary}
                            >
                              Cobrar
                            </a>
                          </div>
                        </div>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="grid grid-cols-1 border-b border-border/70 last:border-b-0 sm:table-row">
                        <td colSpan={5} className="block min-w-0 bg-bg px-3 py-2.5 sm:table-cell">
                          {isLoading && detail === undefined ? (
                            <p role="status" className="text-xs text-text-muted">Cargando productos…</p>
                          ) : detail !== undefined ? (
                            <ul className="grid gap-1.5">
                              {detail.items.filter((line) => line.status !== "cancelled").map((line) => (
                                <li key={line.orderItemId} className="flex min-w-0 items-start justify-between gap-3 text-xs">
                                  <div className="min-w-0">
                                    <p className="break-words font-semibold text-text">
                                      {line.quantity} × {line.name}{line.variantName ? ` · ${line.variantName}` : ""}
                                    </p>
                                    {line.note !== null && <p className="break-words text-[11px] text-text-muted">{line.note}</p>}
                                  </div>
                                  <span className="shrink-0 font-semibold tabular-nums text-text">
                                    {formatMinorUnits(line.lineTotalMinor, detail.currency)}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          ) : detailFailed ? (
                            <p role="alert" className="text-xs text-error">No se pudo cargar el detalle de la orden.</p>
                          ) : null}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {payable.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
          <p aria-live="polite">Mostrando {start + 1}–{Math.min(start + PAGE_SIZE, payable.length)} de {payable.length}</p>
          {totalPages > 1 && (
            <div className="flex items-center gap-1.5">
              <button type="button" aria-label="Página anterior" className={iconButton} disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>
                <ChevronLeftIcon />
              </button>
              <span className="min-w-[5.5rem] text-center text-xs font-medium text-text">Página {safePage} de {totalPages}</span>
              <button type="button" aria-label="Página siguiente" className={iconButton} disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)}>
                <ChevronRightIcon />
              </button>
            </div>
          )}
        </div>
      )}
      {cursor !== null && (
        <button type="button" onClick={() => void load(false)} disabled={busy} className={`mt-2 ${compactSecondary}`}>
          {busy ? "Cargando…" : "Cargar más"}
        </button>
      )}
    </div>
  );
}
