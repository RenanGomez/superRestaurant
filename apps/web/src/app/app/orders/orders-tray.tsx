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
    if (!silent) { setBusy(true); setError(undefined); }
    let result: BranchOrderTrayRequestResult;
    try { result = await action({ channel, cursor, limit: LIMIT, schemaVersion: 1, scope }); }
    catch { result = { error: "unavailable", ok: false }; }
    if (!shouldApplyBranchOrderWorkTrayResponse({ cursor, replace, requestSeq }, requestSeqRef.current, cursorRef.current)) return;
    if (!result.ok) { if (!silent) setError(result.error); if (replace && !silent) setLoaded(true); }
    else {
      setItems((current) => replace ? result.value.items : [...current, ...result.value.items]);
      setNextCursor(result.value.nextCursor);
      cursorRef.current = result.value.nextCursor;
      setLoaded(true);
    }
    if (!silent) setBusy(false);
  }

  function refresh(): void { void load(null, true, filter === "all" ? null : filter); }
  function refreshSilently(): void {
    void load(null, true, filter === "all" ? null : filter, true);
    if (openOrderIdRef.current !== undefined) setDetailRefreshTick((tick) => tick + 1);
  }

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
    function onVisibilityChange(): void { if (document.visibilityState === "visible") refreshSilently(); }
    window.addEventListener("focus", refreshSilently);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("focus", refreshSilently);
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

  const header = <header className="flex flex-wrap items-center justify-between gap-3">
    <div><h1 className="font-heading text-2xl font-bold">Órdenes · {printHeader.restaurantName}</h1>
      <p className="mt-1 flex items-center gap-2 text-sm text-text-muted"><Icon name="store" size={18} />{printHeader.branchName}</p></div>
    <div className="flex flex-wrap gap-2">
      <Link href="/app/orders/panel" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-accent bg-accent px-3 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:min-h-10"><Icon name="panel" size={18} />Vista panel</Link>
      <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-accent bg-surface px-3 text-sm font-semibold text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-70 lg:min-h-10" disabled={busy} onClick={refresh}><Icon name="refresh" size={18} />Actualizar</button>
    </div>
  </header>;
  const listPanel = <section className={`rounded-xl border border-border bg-surface ${open ? "lg:h-full lg:overflow-y-auto" : ""}`}>
    <div className="flex flex-wrap items-center justify-between gap-x-3 border-b border-border px-4">
    <div className="flex flex-wrap gap-4" role="group" aria-label="Vista de órdenes">
      {([["active", "Activas"], ["cancelled", "Canceladas"]] as const).map(([value, label]) => <button key={value} type="button"
        className={`-mb-px inline-flex min-h-11 items-center gap-2 border-b-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${view === value ? "border-accent font-semibold text-accent" : "border-transparent text-text-muted"}`}
        aria-pressed={view === value} onClick={() => setView(value)}><Icon name="list" size={18} />{label}{value === "active" && ` (${items.length})`}</button>)}
    </div>
    <span className="text-xs text-text-muted">{items.length} {items.length === 1 ? "orden cargada" : "órdenes cargadas"}</span></div>
    <div className="p-4">
    {view === "cancelled" && <CancelledTray scope={scope} action={cancelledAction} onOpenDetail={(id) => navigate(id, false)} compact={open} selectedOrderId={openOrderId} />}
    {view === "active" && <>
    <div className="flex flex-wrap items-center gap-3">
    {items.length > 0 && <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtrar por estado">
      <span className="text-sm font-semibold">Estado</span>
      {["all", ...statuses].map((status) => <button key={status} type="button" className={uiChip(statusFilter === status)}
        aria-pressed={statusFilter === status} onClick={() => { setStatusFilter(status); setPage(1); }}>
        {status === "all" ? "Todos" : orderStatusLabel(status)} ({status === "all" ? items.length : items.filter((item) => item.status === status).length})
      </button>)}
    </div>}
    {items.length > 0 && <span aria-hidden="true" className="hidden h-6 border-l border-border sm:block" />}
    <label htmlFor="orders-channel" className="text-sm font-semibold">Modalidad</label>
    <select id="orders-channel" aria-label="Modalidad" className="min-h-11 w-44 rounded-lg border border-border bg-surface px-2 text-sm lg:min-h-9" value={filter} onChange={(event) => { setFilter(event.target.value as BranchOrderWorkFilter); setStatusFilter("all"); setPage(1); }}>
      {filters.map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}
    </select>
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
            <thead className="hidden sm:table-header-group"><tr>{["Hora", "Origen / mesa", "Estado", "Envío", "Líneas", "Total", "Acciones"].map((heading) => <th key={heading} className={`${open && (heading === "Envío" || heading === "Líneas") ? "hidden" : ""} bg-accent-soft/50 ${open ? "sm:px-2" : "sm:px-3"} py-2 text-xs font-semibold text-text`}>{heading}</th>)}</tr></thead>
            <tbody className="block sm:table-row-group">{visibleItems.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((order) => <OrderCard key={order.orderId} order={order} canCheckout={canCheckout} tableNames={tableNames}
            compact={open} selected={order.orderId === openOrderId} onOpenDetail={() => navigate(order.orderId, false)} />)}</tbody></table></div>}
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
    </>}</div>
  </section>;

  if (!open) return <>{header}{readyBanner}{listPanel}</>;
  return <>
    {header}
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

function Icon({ name, size }: { readonly name: string; readonly size: number }) {
  const paths: Record<string, string> = {
    store: "M3 10h18M5 10v10h14V10M3 10l2-6h14l2 6M9 20v-6h6v6",
    table: "M4 3v7m-2-7v4c0 2 1 3 2 3s2-1 2-3V3M4 10v11M15 3c-3 3-3 8 1 8h2M18 3v18",
    takeout: "M5 8h14l1 13H4L5 8ZM9 8V6a3 3 0 0 1 6 0v2",
    delivery: "M3 5h11v12H3zM14 9h4l3 3v5h-7zM7 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM18 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z",
    refresh: "M20 7v5h-5M4 17v-5h5M5 9a7 7 0 0 1 12-3l3 3M19 15a7 7 0 0 1-12 3l-3-3",
    panel: "M3 4h18v13H3zM9 4v13M15 4v13M8 21h8M12 17v4",
    list: "M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01",
    eye: "M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
    clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 7v5l3 2",
    layers: "m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5",
  };
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="shrink-0"><path d={paths[name]} /></svg>;
}

function OrderCard({ order, canCheckout, tableNames, selected, compact, onOpenDetail }: {
  readonly order: BranchOrderWorkItemV1;
  readonly tableNames: ReadonlyMap<string, string> | undefined;
  readonly canCheckout: boolean;
  readonly selected: boolean;
  readonly compact: boolean;
  readonly onOpenDetail: () => void;
}) {
  const headline = order.channel === "table"
    ? tableLabel(order.tableId, tableNames, order.accountLabel)
    : order.accountLabel !== null && order.accountLabel.trim().length > 0
      ? `${channelLabel(order.channel)} · ${order.accountLabel.trim()}`
      : channelLabel(order.channel);

  const cell = compact
    ? "flex min-w-0 items-center justify-between gap-2 px-3 sm:table-cell sm:px-2 sm:py-2"
    : "flex min-w-0 items-center justify-between gap-2 px-3 sm:table-cell sm:px-3 sm:py-2";
  const badge = "inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold";
  const warning = "bg-[oklch(0.94_0.08_85)] text-[oklch(0.35_0.08_65)]";
  const statusColor = order.status === "partially_paid" ? warning : ["open", "paid"].includes(order.status) ? "bg-success-bg text-success" : "bg-bg text-text-muted";
  const prepColor = order.preparation === "cancelled" ? "bg-error-bg text-error" : order.preparation === "ready" ? "bg-success-bg text-success" : order.preparation === "queued" ? "bg-accent-soft text-accent" : warning;
  const actionClass = "inline-flex min-h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-semibold lg:min-h-8";
  const unavailableReason = isPayableBranchOrderWorkStatus(order.status) ? "Cuenta abierta" : "Aún en borrador, sin cuenta que cobrar";
  return <tr tabIndex={0}
    onClick={onOpenDetail}
    onKeyDown={(event) => {
      if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      onOpenDetail();
    }}
    className={`grid cursor-pointer grid-cols-1 gap-2 border-b border-border/70 py-3 last:border-b-0 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent sm:table-row sm:h-11 sm:py-0 ${selected ? "bg-selected" : "hover:bg-bg"}`} aria-current={selected ? "true" : undefined}>
    <td className={cell}><span className="text-xs text-text-muted sm:hidden">Hora</span><span className="tabular-nums">{formatOrderWorkTime(order.createdAt, order.timeZone)}</span></td>
    <td className={cell}><span className="text-xs text-text-muted sm:hidden">Origen / mesa</span><div className="flex min-w-0 items-start gap-2"><Icon name={order.channel === "counter" ? "store" : order.channel} size={18} /><div><strong>{headline}</strong>{order.customerLabel !== null && <p className="text-xs text-text-muted">{order.customerLabel}</p>}{order.addressLabel !== null && <p className="text-xs text-text-muted">{order.addressLabel}</p>}</div></div></td>
    <td className={cell}><span className="text-xs text-text-muted sm:hidden">Estado</span><span className={`${badge} ${statusColor}`}>{orderStatusLabel(order.status)}</span></td>
    <td className={compact ? "hidden" : cell}><span className="text-xs text-text-muted sm:hidden">Envío</span><span className={order.preparation === "not_sent" ? "inline-flex items-center gap-1.5 text-xs text-text-muted" : `${badge} ${prepColor}`}><Icon name={order.preparation === "not_sent" ? "clock" : "layers"} size={16} />{preparationLabel(order.preparation)}</span></td>
    <td className={compact ? "hidden" : `${cell} sm:text-center`}><span className="text-xs text-text-muted sm:hidden">Líneas</span><span>{order.lineCount}{(order.hasNotes || order.paymentIntent !== null) && <span className="block text-xs text-text-muted">{order.hasNotes && "con nota"}{order.hasNotes && order.paymentIntent !== null && " · "}{order.paymentIntent !== null && `pago ${order.paymentIntent.method === "cash" ? "efectivo" : order.paymentIntent.method === "card_manual" ? "tarjeta" : "transferencia"}`}</span>}</span></td>
    <td className={`${cell} sm:text-right`}><span className="text-xs text-text-muted sm:hidden">Total</span><strong className="tabular-nums">{formatMinorUnits(order.totals.totalMinor, order.totals.currency)}</strong></td>
    <td className={cell} onClick={(event) => event.stopPropagation()}><span className="text-xs text-text-muted sm:hidden">Acciones</span><div className={compact ? "flex flex-col items-stretch gap-2" : "flex flex-wrap gap-2"}>
      {canCheckout && isPayableBranchOrderWorkStatus(order.status)
        ? <Link href={`/app/caja?orderId=${order.orderId}`} className={`${actionClass} border-accent bg-accent text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent`}>
          Cobrar en caja
        </Link>
        : <><button type="button" disabled title={unavailableReason} aria-describedby={`cobrar-${order.orderId}`} className={`${actionClass} border-border bg-bg text-text-muted`}>Cobrar en caja</button><span className="sr-only" id={`cobrar-${order.orderId}`}>{unavailableReason}</span></>}
    </div></td>
  </tr>;
}
