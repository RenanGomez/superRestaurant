"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { unstable_rethrow } from "next/navigation";
import type {
  BranchOrderWorkItemV1,
  BranchOrderWorkStatusV1,
  BranchOrderWorkTrayV1,
  BranchScope,
  OrderDetailV1,
} from "@super-restaurant/shared-types";
import { OrderItemExtras } from "../../../components/order-item-extras";
import {
  channelLabel, formatMinorUnits, formatOrderWorkTime, isPayableBranchOrderWorkStatus,
  type BranchOrderTrayRequestResult,
} from "../../../lib/branch-order-work-tray";
import { tableLabel } from "../../../lib/orders-view";
import { branchOrderWorkTrayAction, orderDetailAction } from "../orders/actions";
import { cobrarHref } from "./caja-view";

interface Props {
  readonly initial: BranchOrderTrayRequestResult | undefined;
  readonly scope: BranchScope;
  readonly selectedOrderId: string | undefined;
  readonly tableNames?: Readonly<Record<string, string>> | undefined;
}

const PAGE_SIZE = 10;
const panel = "min-w-0 rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-5";
const compactBase = "inline-flex min-h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60";
const compactSecondary = `${compactBase} border-border bg-surface text-text hover:bg-bg`;
const iconButton = "inline-flex h-11 w-11 min-h-11 min-w-11 items-center justify-center rounded-xl border border-border bg-surface text-text transition-colors hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60";
const tableHeaderClass = "bg-[oklch(96%_0.008_240)] px-3 py-2.5 text-xs font-semibold text-text";

function ListIcon(): ReactNode {
  return <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" /></svg>;
}

function RefreshIcon(): ReactNode {
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-2.6-6.4" /><path d="M21 3v6h-6" /></svg>;
}

function ReceiptIcon(): ReactNode {
  return <svg aria-hidden="true" width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 2h12v20l-3-2-3 2-3-2-3 2V2Z" /><path d="M9 7h6M9 11h6M9 15h4" /></svg>;
}

function CheckCircleIcon(): ReactNode {
  return <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm4.7 7.7-5.4 5.4a1 1 0 0 1-1.4 0L7.3 12.5a1 1 0 0 1 1.4-1.4l1.9 1.9 4.7-4.7a1 1 0 0 1 1.4 1.4Z" /></svg>;
}

function ChevronLeftIcon({ size = 16 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6" /></svg>;
}

function ChevronRightIcon({ size = 16 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6" /></svg>;
}

function CashIcon(): ReactNode {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /><path d="M6 10v4M18 10v4" /></svg>;
}

function ChannelIcon({ channel }: { readonly channel: BranchOrderWorkItemV1["channel"] }): ReactNode {
  const path = channel === "counter"
    ? "M3 10h18M5 10v10h14V10M3 10l2-6h14l2 6M9 20v-6h6v6"
    : channel === "takeout"
      ? "M5 8h14l1 13H4L5 8ZM9 8V6a3 3 0 0 1 6 0v2"
      : channel === "delivery"
        ? "M3 5h11v12H3zM14 9h4l3 3v5h-7zM7 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM18 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z"
        : "M4 3v7m-2-7v4c0 2 1 3 2 3s2-1 2-3V3M4 10v11M15 3c-3 3-3 8 1 8h2M18 3v18";
  return <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="mt-0.5 shrink-0 text-[oklch(38%_0.08_205)]"><path d={path} /></svg>;
}

function statusLabel(status: BranchOrderWorkStatusV1): string {
  return status === "partially_paid" ? "Pago parcial" : status === "open" ? "Abierta" : status === "paid" ? "Pagada" : "Borrador";
}

function statusTone(status: BranchOrderWorkStatusV1): string {
  if (status === "partially_paid") return "bg-[oklch(94%_0.06_85)] text-[oklch(42%_0.11_70)]";
  if (status === "open" || status === "paid") return "bg-success-bg text-success";
  return "bg-bg text-text-muted";
}

export function PayableOrders({ initial, scope, selectedOrderId, tableNames }: Props) {
  const initialItems = initial?.ok ? initial.value.items : [];
  const initialSelectedId = selectedOrderId ?? initialItems.find((item) => isPayableBranchOrderWorkStatus(item.status))?.orderId;
  const [items, setItems] = useState<readonly BranchOrderWorkItemV1[]>(initialItems);
  const [cursor, setCursor] = useState<BranchOrderWorkTrayV1["nextCursor"]>(initial?.ok ? initial.value.nextCursor : null);
  const [error, setError] = useState(initial === undefined || !initial.ok);
  const [busy, setBusy] = useState(false);
  const [selectedId, setSelectedId] = useState<string | undefined>(initialSelectedId);
  const [notice, setNotice] = useState<string | null>(null);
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
  const activeId = selectedId !== undefined && payable.some((item) => item.orderId === selectedId) ? selectedId : payable[0]?.orderId;
  const activeItem = payable.find((item) => item.orderId === activeId);
  const activeDetail = activeId === undefined ? undefined : details[activeId];
  const activeLoading = activeId !== undefined && loadingId === activeId;
  const activeDetailFailed = activeId !== undefined && detailErrors.has(activeId);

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

  useEffect(() => { setNotice(null); }, [activeId]);

  useEffect(() => {
    if (activeId === undefined || details[activeId] !== undefined) return;
    setLoadingId(activeId);
    setDetailErrors((current) => {
      if (!current.has(activeId)) return current;
      const next = new Set(current);
      next.delete(activeId);
      return next;
    });
    void orderDetailAction(activeId).then((result) => {
      if (result.ok) setDetails((previous) => ({ ...previous, [activeId]: result.value }));
      else setDetailErrors((current) => new Set(current).add(activeId));
    }).catch((caught) => {
      unstable_rethrow(caught);
      setDetailErrors((current) => new Set(current).add(activeId));
    }).finally(() => setLoadingId((current) => (current === activeId ? null : current)));
  }, [activeId]);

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

  function selectOrder(orderId: string): void {
    setSelectedId(orderId);
    setNotice(null);
  }

  const activeLines = activeDetail === undefined ? [] : activeDetail.items.filter((line) => line.status !== "cancelled");

  return (
    <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(320px,0.9fr)]">
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="inline-flex min-w-0 items-center gap-2 font-heading text-lg font-bold text-text sm:text-xl">
            <span aria-hidden="true" className="text-[oklch(38%_0.08_205)]"><ListIcon /></span>
            <span className="break-words">Órdenes por cobrar ({payable.length})</span>
          </h2>
          <button type="button" onClick={() => void load(true)} disabled={busy} className={compactSecondary}>
            <RefreshIcon />{busy ? "Actualizando…" : "Actualizar"}
          </button>
        </div>
        {error && <p role="alert" className="mt-3 rounded-xl bg-error-bg px-3 py-2 text-sm text-error">No se pudo cargar la lista. Intenta actualizar.</p>}
        {!error && payable.length === 0 && <p role="status" className="mt-4 rounded-xl bg-bg px-4 py-5 text-sm text-text-muted">No hay órdenes cobrables en esta página.</p>}
        {payable.length > 0 && (
          <div className="mt-4 min-w-0 overflow-x-auto">
            <table className="block w-full border-collapse text-left text-sm sm:table">
              <caption className="sr-only">Órdenes por cobrar</caption>
              <thead className="hidden sm:table-header-group">
                <tr>
                  <th scope="col" className={`${tableHeaderClass} w-[104px] rounded-l-lg`}>Hora</th>
                  <th scope="col" className={`${tableHeaderClass} w-full`}>Mesa / canal</th>
                  <th scope="col" className={`${tableHeaderClass} w-[124px] text-right`}>Total</th>
                  <th scope="col" className={`${tableHeaderClass} w-[132px]`}>Estado</th>
                  <th scope="col" className={`${tableHeaderClass} w-[56px] rounded-r-lg`}><span className="sr-only">Selección</span></th>
                </tr>
              </thead>
              <tbody className="block sm:table-row-group">
                {visible.map((item) => {
                  const isSelected = item.orderId === activeId;
                  const title = getTitle(item);
                  return <tr key={item.orderId} tabIndex={0}
                    onClick={() => selectOrder(item.orderId)}
                    onKeyDown={(event) => {
                      if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
                      event.preventDefault();
                      selectOrder(item.orderId);
                    }}
                    aria-current={isSelected ? "true" : undefined}
                    className={`grid cursor-pointer grid-cols-1 gap-2 border-b border-border/70 py-3 last:border-b-0 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent sm:table-row sm:h-14 sm:py-0 ${isSelected ? "bg-[oklch(96%_0.018_220)]" : "hover:bg-bg"}`}>
                    <td className={`flex min-w-0 items-center justify-between gap-2 sm:table-cell sm:px-3 sm:py-2 ${isSelected ? "border-l-4 border-l-accent sm:pl-2.5" : ""}`}>
                      <span className="text-xs text-text-muted sm:hidden">Hora</span>
                      <span className="whitespace-nowrap font-medium tabular-nums text-text">{formatOrderWorkTime(item.createdAt, item.timeZone)}</span>
                    </td>
                    <td className="flex min-w-0 items-center justify-between gap-2 sm:table-cell sm:px-3 sm:py-2">
                      <span className="shrink-0 text-xs text-text-muted sm:hidden">Mesa / canal</span>
                      <span className="flex min-w-0 items-start gap-2">
                        <ChannelIcon channel={item.channel} />
                        <span className="min-w-0">
                          <strong className="block break-words font-semibold text-text">{title}</strong>
                          <span className="block text-xs text-text-muted">{item.lineCount} {item.lineCount === 1 ? "producto" : "productos"}</span>
                        </span>
                      </span>
                    </td>
                    <td className="flex min-w-0 items-center justify-between gap-2 sm:table-cell sm:px-3 sm:py-2 sm:text-right">
                      <span className="text-xs text-text-muted sm:hidden">Total</span>
                      <strong className="whitespace-nowrap font-semibold tabular-nums text-text">{formatMinorUnits(item.totals.totalMinor, item.totals.currency)}</strong>
                    </td>
                    <td className="flex min-w-0 items-center justify-between gap-2 sm:table-cell sm:px-3 sm:py-2">
                      <span className="text-xs text-text-muted sm:hidden">Estado</span>
                      <span className={`inline-flex h-7 items-center whitespace-nowrap rounded-full px-2.5 text-xs font-semibold ${statusTone(item.status)}`}>{statusLabel(item.status)}</span>
                    </td>
                    <td className="min-w-0 sm:table-cell sm:w-[56px] sm:px-3 sm:py-2 sm:text-right">
                      <div className="flex w-full justify-end">
                        {isSelected ? <span className="inline-flex text-[oklch(40%_0.09_205)]"><CheckCircleIcon /></span> : <span className="inline-flex text-text-muted"><ChevronRightIcon size={20} /></span>}
                      </div>
                    </td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div>
        )}
        {payable.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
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
          <button type="button" onClick={() => void load(false)} disabled={busy} className={`mt-3 ${compactSecondary}`}>
            {busy ? "Cargando…" : "Cargar más"}
          </button>
        )}
      </section>
      <section className={`self-start ${panel}`}>
        <div className="flex flex-wrap items-center gap-2">
          <span aria-hidden="true" className="text-[oklch(38%_0.08_205)]"><ReceiptIcon /></span>
          <h2 className="font-heading text-lg font-bold text-text sm:text-xl">Cuenta a cobrar</h2>
          {activeItem !== undefined && <span className={`inline-flex h-7 items-center whitespace-nowrap rounded-full px-2.5 text-xs font-semibold ${statusTone(activeItem.status)}`}>{statusLabel(activeItem.status)}</span>}
        </div>
        {activeItem === undefined ? (
          <p className="mt-4 rounded-xl bg-bg px-4 py-5 text-sm text-text-muted">Elige una orden de la lista para ver su cuenta y cobrarla.</p>
        ) : <>
          <div className="mt-4 flex items-baseline justify-between gap-3 rounded-xl bg-[oklch(96%_0.008_240)] px-4 py-3">
            <h3 className="min-w-0 break-words font-heading text-lg font-bold text-text">{getTitle(activeItem)}</h3>
            <span className="shrink-0 text-sm tabular-nums text-text-muted">{formatOrderWorkTime(activeItem.createdAt, activeItem.timeZone)}</span>
          </div>
          <div className="mt-2 min-h-10">
            {activeLoading && activeDetail === undefined ? <p role="status" className="px-1 py-3 text-sm text-text-muted">Cargando productos…</p>
              : activeDetail !== undefined
                ? activeLines.length > 0
                  ? <ul className="divide-y divide-border/60">{activeLines.map((line) => <li key={line.orderItemId} className="flex min-w-0 items-start justify-between gap-3 py-2 text-sm">
                    <div className="min-w-0">
                      <p className="break-words text-text">{line.quantity} × {line.name}{line.variantName === null || line.variantName === undefined ? "" : ` · ${line.variantName}`}</p>
                      <OrderItemExtras item={line} />
                    </div>
                    <span className="shrink-0 font-semibold tabular-nums text-text">{formatMinorUnits(line.lineTotalMinor, activeDetail.currency)}</span>
                  </li>)}</ul>
                  : <p className="px-1 py-3 text-sm text-text-muted">Esta cuenta aún no tiene productos.</p>
                : activeDetailFailed ? <p role="alert" className="px-1 py-3 text-sm text-error">No se pudo cargar el detalle de la orden.</p>
                  : activeItem.lineCount === 0 ? <p className="px-1 py-3 text-sm text-text-muted">Esta cuenta aún no tiene productos.</p> : null}
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-3 border-t border-border pt-3">
            <span className="font-heading text-base font-bold text-text">Total de la orden</span>
            <span className="font-heading text-lg font-bold tabular-nums text-text">{formatMinorUnits(activeItem.totals.totalMinor, activeItem.totals.currency)}</span>
          </div>
          <div className="mt-3 rounded-xl bg-[oklch(95%_0.015_230)] px-4 py-3">
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-heading text-base font-bold text-text">Saldo pendiente</span>
              <span className="font-heading text-lg font-bold text-text">—</span>
            </div>
            <p className="mt-1 text-xs text-text-muted">Consultar saldo antes de cobrar.</p>
          </div>
          {activeItem.totals.totalMinor > 0
            ? <Link href={cobrarHref(activeItem.orderId)} className="link-white mt-4 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-[oklch(36%_0.075_205)] bg-[oklch(38%_0.08_205)] px-4 text-sm font-semibold text-white transition-colors hover:bg-[oklch(33%_0.08_205)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
              <CashIcon />Continuar al cobro
            </Link>
            : <button type="button" onClick={() => setNotice("Esta cuenta no tiene total. Agrega productos o envía la cuenta antes de cobrar.")} className="mt-4 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-border bg-bg px-4 text-sm font-semibold text-text-muted transition-colors hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
              <CashIcon />Continuar al cobro
            </button>}
          {notice !== null && <p role="alert" className="mt-3 rounded-xl bg-error-bg px-3 py-2 text-sm text-error">{notice}</p>}
        </>}
      </section>
    </div>
  );
}
