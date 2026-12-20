"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  kitchenReadyMatchesSubscription,
  parseKitchenReadyNotificationV1,
  type BranchOrderWorkChannelV1,
  type BranchOrderWorkItemV1,
  type BranchOrderWorkTrayV1,
  type BranchScope,
  type KitchenReadyNotificationV1,
} from "@super-restaurant/shared-types";
import {
  channelLabel,
  formatOrderWorkTime,
  formatMinorUnits,
  isPayableBranchOrderWorkStatus,
  preparationLabel,
  shouldApplyBranchOrderWorkTrayResponse,
  type BranchOrderTrayRequestResult,
  type BranchOrderWorkFilter,
} from "../../../lib/branch-order-work-tray";
import { CancelledTray } from "./cancelled-tray";
import { OrderDetailPanel, type OrderDetailActions } from "./order-detail-panel";
import type { CancelledTrayRequestResult } from "../../../lib/order-cancellation";
import type { PrintHeader } from "../../../lib/print-documents";
import { ordersHref, ordersOrderId, ordersView, tableLabel } from "../../../lib/orders-view";
import { uiButton, uiChip } from "../../../lib/ui-classes";

const panel = "rounded-xl border border-border bg-surface p-4 sm:p-5";
const button = uiButton();
const errors = { denied: "Tu sesión o rol ya no permite ver las órdenes de esta sucursal.",
  invalid: "No se pudo leer la sucursal seleccionada.", unavailable: "No se pudo confirmar el resultado. Intenta actualizar." } as const;

const filters: readonly { readonly value: BranchOrderWorkFilter; readonly label: string }[] = [
  { label: "Todas", value: "all" }, { label: "Mesa", value: "table" }, { label: "Mostrador", value: "counter" },
  { label: "Para llevar", value: "takeout" }, { label: "Domicilio", value: "delivery" },
];

const LIMIT = 25;

interface Props {
  readonly scope: BranchScope;
  readonly action: (input: unknown) => Promise<BranchOrderTrayRequestResult>;
  /** Server-computed from the actor's own membership roles; the client never decides this. */
  readonly canCheckout: boolean;
  readonly printHeader: PrintHeader;
  readonly detailActions: OrderDetailActions;
  readonly cancelledAction: (input: unknown) => Promise<CancelledTrayRequestResult>;
  /** Read once per page load to name table orders; any failure keeps the generic «Mesa». */
  readonly tableNamesAction: () => Promise<readonly { readonly tableId: string; readonly name: string }[] | undefined>;
}

export function OrdersTray({ scope, action, cancelledAction, tableNamesAction, canCheckout, detailActions, printHeader }: Props) {
  const [items, setItems] = useState<readonly BranchOrderWorkItemV1[]>([]);
  const [nextCursor, setNextCursor] = useState<BranchOrderWorkTrayV1["nextCursor"]>(null);
  const [filter, setFilter] = useState<BranchOrderWorkFilter>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [view, setView] = useState<"active" | "cancelled">("active");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<keyof typeof errors>();
  // The view lives in the URL (?orderId=…&addItem=1). Changes use history.replaceState, which Next
  // syncs into useSearchParams without a server round trip and without growing the history, so
  // Back still leaves Órdenes.
  const searchParams = useSearchParams();
  const openOrderId = ordersOrderId(searchParams);
  const currentView = ordersView(searchParams);
  const [menuSlot, setMenuSlot] = useState<HTMLElement | null>(null);
  const [tableNames, setTableNames] = useState<ReadonlyMap<string, string>>();
  const [readyNotices, setReadyNotices] = useState<readonly KitchenReadyNotificationV1[]>([]);
  const [detailRefreshTick, setDetailRefreshTick] = useState(0);
  const openOrderIdRef = useRef<string | undefined>(openOrderId);
  openOrderIdRef.current = openOrderId;
  const filterRef = useRef<BranchOrderWorkFilter>(filter);
  filterRef.current = filter;
  // One read of the floor plan per page load; failure leaves the generic «Mesa».
  useEffect(() => {
    let cancelled = false;
    void tableNamesAction().then((entries) => {
      if (!cancelled && entries !== undefined) setTableNames(new Map(entries.map((entry) => [entry.tableId, entry.name])));
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, []);
  function navigate(orderId: string | undefined, adding: boolean): void {
    window.history.replaceState(null, "", ordersHref(orderId, adding));
  }
  const open = openOrderId !== undefined;
  const statuses = [...new Set(items.map((item) => item.status))];
  const visibleItems = items.filter((item) => statusFilter === "all" || item.status === statusFilter);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(visibleItems.length / pageSize)));
  const adding = currentView === "adding";
  const cursorRef = useRef<BranchOrderWorkTrayV1["nextCursor"]>(null);
  const requestSeqRef = useRef(0);

  async function load(
    cursor: BranchOrderWorkTrayV1["nextCursor"],
    replace: boolean,
    channel: BranchOrderWorkChannelV1 | null,
    silent = false,
  ) {
    const requestSeq = ++requestSeqRef.current;
    // A "replace" (filter change or "Actualizar") clears the previous filter's results and cursor
    // immediately, instead of leaving them on screen -- possibly stale or under the wrong filter --
    // until the new page (or an error) arrives. Silent realtime refreshes keep visible cards intact.
    if (replace && !silent) { setItems([]); setNextCursor(null); cursorRef.current = null; setLoaded(false); }
    if (!silent) setBusy(true);
    setError(undefined);
    let result: BranchOrderTrayRequestResult;
    try { result = await action({ channel, cursor, limit: LIMIT, schemaVersion: 1, scope }); }
    catch { result = { error: "unavailable", ok: false }; }
    if (!shouldApplyBranchOrderWorkTrayResponse({ cursor, replace, requestSeq }, requestSeqRef.current, cursorRef.current)) return;
    if (!result.ok) { setError(result.error); if (replace) setLoaded(true); }
    else {
      setItems((current) => replace ? result.value.items : [...current, ...result.value.items]);
      setNextCursor(result.value.nextCursor);
      cursorRef.current = result.value.nextCursor;
      setLoaded(true);
    }
    if (!silent) setBusy(false);
  }

  function refresh(): void { void load(null, true, filter === "all" ? null : filter); }

  useEffect(() => { refresh(); }, [filter]);

  useEffect(() => {
    if (typeof EventSource === "undefined") return undefined;
    const source = new EventSource("/app/orders/ready-stream");
    const onReady = (event: MessageEvent<string>): void => {
      let raw: unknown;
      try { raw = JSON.parse(event.data); } catch { return; }
      const notification = parseKitchenReadyNotificationV1(raw);
      if (notification === undefined || !kitchenReadyMatchesSubscription({ schemaVersion: 1, scope, stationId: null }, notification)) return;
      setReadyNotices((current) => current.some((item) => item.eventId === notification.eventId)
        ? current
        : [notification, ...current].slice(0, 5));
      void load(null, true, filterRef.current === "all" ? null : filterRef.current, true);
      if (openOrderIdRef.current === notification.orderId) setDetailRefreshTick((tick) => tick + 1);
    };
    source.addEventListener("ready", onReady as EventListener);
    return () => {
      source.removeEventListener("ready", onReady as EventListener);
      source.close();
    };
  }, [scope.branchId, scope.restaurantId]);

  useEffect(() => {
    function onVisibilityChange(): void { if (document.visibilityState === "visible") refresh(); }
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [filter]);

  const readyBanner = readyNotices.length === 0 ? null : <div role="status" aria-live="polite" className="mb-4 rounded-xl border border-border bg-success-bg p-3 text-sm">
    <p className="font-semibold">Platillo listo en cocina</p>
    <ul className="mt-2 space-y-2">
      {readyNotices.map((notice) => {
        const match = items.find((candidate) => candidate.orderId === notice.orderId);
        const label = match === undefined
          ? "Orden recién lista"
          : match.channel === "table"
            ? tableLabel(match.tableId, tableNames, match.accountLabel)
            : channelLabel(match.channel);
        return <li key={notice.eventId} className="flex flex-wrap items-center justify-between gap-2">
          <span>{label} · estación {notice.stationId}</span>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} onClick={() => navigate(notice.orderId, false)}>Ver orden</button>
            <button type="button" className={button} onClick={() => setReadyNotices((current) => current.filter((item) => item.eventId !== notice.eventId))}>Descartar</button>
          </div>
        </li>;
      })}
    </ul>
  </div>;

  const listPanel = <section className={`${panel} ${open ? "lg:h-full lg:overflow-y-auto" : ""}`}>
    <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Vista de órdenes">
      {([["active", "Activas"], ["cancelled", "Canceladas"]] as const).map(([value, label]) => <button key={value} type="button"
        className={uiChip(view === value)}
        aria-pressed={view === value} onClick={() => setView(value)}>{label}</button>)}
    </div>
    {view === "active" && items.length > 0 && <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Filtrar por estado">
      {["all", ...statuses].map((status) => <button key={status} type="button" className={uiChip(statusFilter === status)}
        aria-pressed={statusFilter === status} onClick={() => { setStatusFilter(status); setPage(1); }}>
        {status === "all" ? "Todos" : orderStatusLabel(status)} ({status === "all" ? items.length : items.filter((item) => item.status === status).length})
      </button>)}
      <span className="self-center text-xs text-text-muted">Órdenes cargadas</span>
    </div>}
    {view === "cancelled" && <CancelledTray scope={scope} action={cancelledAction} onOpenDetail={(id) => navigate(id, false)} compact={open} selectedOrderId={openOrderId} />}
    {view === "active" && <>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar por canal">
        {filters.map((entry) => <button key={entry.value} type="button"
          className={uiChip(filter === entry.value)}
          aria-pressed={filter === entry.value} onClick={() => { setFilter(entry.value); setStatusFilter("all"); setPage(1); }}>{entry.label}</button>)}
      </div>
      <button type="button" className={button} disabled={busy} onClick={refresh}>Actualizar</button>
    </div>
    {error && <p role="alert" className="mt-3 rounded-lg bg-error-bg p-3 text-sm">{errors[error]}</p>}
    {!loaded ? <p role="status" className="mt-4 text-[13px] text-text-muted">Cargando órdenes…</p>
      : items.length === 0 && error !== undefined
        ? <div className="mt-4 flex flex-wrap items-center gap-3">
          <p className="text-sm text-text-muted">No se pudieron cargar las órdenes.</p>
          <button type="button" className={button} onClick={refresh}>Reintentar</button>
        </div>
        : items.length === 0
          ? <p role="status" className="mt-4 text-[13px] text-text-muted">No hay órdenes activas para este filtro.</p>
          : visibleItems.length === 0 ? <p role="status" className="mt-4 text-[13px] text-text-muted">No hay órdenes cargadas en este estado.</p>
          : <div className="mt-4 min-w-0 overflow-hidden rounded-lg border border-border"><table className="block w-full border-collapse text-left text-[13px] sm:table">
            <thead className="hidden sm:table-header-group"><tr>{["Orden / hora", "Origen / mesa", "Estado", "Artículos", "Total", "Acción"].map((heading) => <th key={heading} className="bg-accent-soft/50 px-3 py-2 text-xs font-semibold text-text">{heading}</th>)}</tr></thead>
            <tbody className="block sm:table-row-group">{visibleItems.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((order) => <OrderCard key={order.orderId} order={order} canCheckout={canCheckout} tableNames={tableNames}
            selected={order.orderId === openOrderId} onOpenDetail={() => navigate(order.orderId, false)} />)}</tbody></table></div>}
    {visibleItems.length > 10 && <div className="mt-3 flex flex-wrap items-center gap-2 text-xs" aria-live="polite">
      <span>Mostrando {(currentPage - 1) * pageSize + 1}-{Math.min(currentPage * pageSize, visibleItems.length)} de {visibleItems.length}</span>
      <label>Filas por página <select className="min-h-11 rounded-lg border border-border bg-surface px-2 text-xs text-text lg:min-h-9" value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}>{[10, 20, 50].map((size) => <option key={size} value={size}>{size}</option>)}</select></label>
      <button type="button" className={button} disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Anterior</button>
      <span>Página {currentPage} de {Math.ceil(visibleItems.length / pageSize)}</span>
      <button type="button" className={button} disabled={currentPage * pageSize >= visibleItems.length} onClick={() => setPage(currentPage + 1)}>Siguiente</button>
    </div>}
    {nextCursor !== null && <div className="mt-4">
      <button type="button" className={button} disabled={busy}
        onClick={() => void load(nextCursor, false, filter === "all" ? null : filter)}>Cargar más</button>
    </div>}
    </>}
  </section>;

  if (!open) return <>{readyBanner}{listPanel}</>;
  return <>
    {readyBanner}
    <div className="flex flex-col gap-4 lg:grid lg:h-[calc(100dvh-15rem)] lg:min-h-[28rem] lg:grid-cols-[2fr_3fr]">
      <div className={`min-h-0 ${adding ? "hidden lg:block" : ""} lg:h-full`}>
        <OrderDetailPanel
          key={openOrderId}
          orderId={openOrderId}
          tableNames={tableNames}
          adding={adding}
          onAddingChange={(next) => navigate(openOrderId, next)}
          menuSlot={menuSlot}
          actions={detailActions}
          canCheckout={canCheckout}
          printHeader={printHeader}
          onClose={() => navigate(undefined, false)}
          onChanged={refresh}
          realtimeRefreshTick={detailRefreshTick}
        />
      </div>
      {adding
        ? <div ref={setMenuSlot} className="h-[calc(100dvh-9rem)] min-h-0 lg:h-full" />
        : <div className="hidden min-h-0 lg:block lg:h-full">{listPanel}</div>}
    </div>
  </>;
}

function orderStatusLabel(status: string): string {
  return ({ draft: "Borrador", open: "Abierta", partially_paid: "Pago parcial", paid: "Pagada", closed: "Cerrada", cancelled: "Cancelada" } as Record<string, string>)[status] ?? status;
}

function OrderCard({ order, canCheckout, tableNames, selected, onOpenDetail }: {
  readonly order: BranchOrderWorkItemV1;
  readonly tableNames: ReadonlyMap<string, string> | undefined;
  readonly canCheckout: boolean;
  readonly selected: boolean;
  readonly onOpenDetail: () => void;
}) {
  const headline = order.channel === "table"
    ? tableLabel(order.tableId, tableNames, order.accountLabel)
    : order.accountLabel !== null && order.accountLabel.trim().length > 0
      ? `${channelLabel(order.channel)} · ${order.accountLabel.trim()}`
      : channelLabel(order.channel);

  const cell = "flex min-w-0 items-center justify-between gap-2 px-3 sm:table-cell sm:py-2";
  return <tr className={`grid grid-cols-1 gap-2 border-b border-border/70 py-3 last:border-b-0 sm:table-row sm:h-11 sm:py-0 ${selected ? "bg-selected" : ""}`} aria-current={selected ? "true" : undefined}>
    <td className={cell}><span className="text-xs text-text-muted sm:hidden">Orden / hora</span><span className="tabular-nums">{formatOrderWorkTime(order.createdAt, order.timeZone)}</span></td>
    <td className={cell}><span className="text-xs text-text-muted sm:hidden">Origen / mesa</span><div><strong>{headline}</strong>{order.customerLabel !== null && <p>{order.customerLabel}</p>}{order.addressLabel !== null && <p className="text-xs text-text-muted">{order.addressLabel}</p>}</div></td>
    <td className={cell}><span className="text-xs text-text-muted sm:hidden">Estado</span><span className="inline-flex h-7 items-center rounded-full bg-bg px-2.5 text-xs font-semibold text-text-muted">{orderStatusLabel(order.status)} · {preparationLabel(order.preparation)}</span></td>
    <td className={cell}><span className="text-xs text-text-muted sm:hidden">Artículos</span><span>
      {order.lineCount} {order.lineCount === 1 ? "línea" : "líneas"}
      {order.hasNotes && " · con nota"}
      {order.paymentIntent !== null && ` · pago ${order.paymentIntent.method === "cash" ? "efectivo" : order.paymentIntent.method === "card_manual" ? "tarjeta" : "transferencia"}`}
    </span></td>
    <td className={cell}><span className="text-xs text-text-muted sm:hidden">Total</span><strong className="tabular-nums">{formatMinorUnits(order.totals.totalMinor, order.totals.currency)}</strong></td>
    <td className={cell}><span className="text-xs text-text-muted sm:hidden">Acción</span><div className="flex flex-wrap gap-2">
      <button type="button" className={uiButton()} onClick={onOpenDetail}>
        Detalle
      </button>
      {canCheckout && isPayableBranchOrderWorkStatus(order.status)
        ? <Link href={`/app/caja?orderId=${order.orderId}`} className={uiButton()}>
          Cobrar en caja
        </Link>
        : <span className="flex min-h-11 items-center text-sm text-text-muted">
          {isPayableBranchOrderWorkStatus(order.status) ? "Cuenta abierta" : "Aún en borrador, sin cuenta que cobrar"}
        </span>}
    </div></td>
  </tr>;
}
