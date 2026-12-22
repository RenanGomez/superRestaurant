"use client";

import {
  CUSTOMER_RECENT_ORDER_LIMIT,
  CUSTOMER_SEGMENTS_LIMIT_MAX,
  type BranchScope,
  type CustomerOpenCaptureListV1,
  type CustomerRecentOrderListV1,
} from "@super-restaurant/shared-types";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import {
  ACTIVITY_PAGE_SIZES,
  ACTIVITY_PERIODS,
  ACTIVITY_PERIOD_LABELS,
  activityPeriodRange,
  buildActivityOrderRows,
  filterOrdersByPeriod,
  formatActivityDateTime,
  formatOpenCaptureAddress,
  formatOpenCapturePhone,
  formatOpenCapturesRange,
  isActivityPageSize,
  isActivityPeriod,
  paginateOpenCaptures,
  readActivityState,
  saveActivityState,
  type ActivityPageSize,
  type ActivityPeriod,
  type ActivityTab,
} from "../../../lib/customer-activity";
import {
  loadCustomerSegmentSummary,
  type CustomerSegmentSummaryView,
} from "../../../lib/customer-segments";
import { loadCustomerSegmentsAction } from "./segments-action";

export interface CustomerActivityPanelProps {
  readonly canReadSegments: boolean;
  readonly customerId: string;
  readonly historyAction: (input: unknown) => Promise<{ ok: true; value: CustomerRecentOrderListV1 } | { ok: false }>;
  readonly openCapturesAction: (input: unknown) => Promise<{ ok: true; value: CustomerOpenCaptureListV1 } | { ok: false }>;
  readonly scope: BranchScope;
  readonly timeZone?: string | undefined;
}

type CapturesState =
  | Readonly<{ readonly status: "loading" }>
  | Readonly<{ readonly status: "error" }>
  | Readonly<{ readonly status: "ready"; readonly value: CustomerOpenCaptureListV1 }>;

type OrdersState =
  | Readonly<{ readonly status: "loading" }>
  | Readonly<{ readonly status: "error" }>
  | Readonly<{ readonly status: "ready"; readonly value: CustomerRecentOrderListV1 }>;

type SummaryState =
  | Readonly<{ readonly status: "idle" | "loading" | "error" | "undetermined" | "empty" }>
  | Readonly<{ readonly status: "unavailable"; readonly reason: "role" | "all" }>
  | Readonly<{ readonly status: "found"; readonly summary: CustomerSegmentSummaryView }>;

const compactBase = "inline-flex h-8 min-h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-70";
const compactPrimary = `${compactBase} border-accent bg-accent text-white hover:border-accent-hover hover:bg-accent-hover`;
const compactSecondary = `${compactBase} border-border bg-surface text-text hover:bg-bg`;
const copyButtonClass = "inline-flex h-8 w-8 min-h-8 items-center justify-center rounded-lg border border-border bg-surface text-text transition-colors hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-70";
const selectClass = "h-8 min-h-8 rounded-lg border border-border bg-surface text-xs font-medium text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const tableHeaderClass = "bg-accent-soft/50 px-3 py-2 text-xs font-semibold text-text";

function ActivityIcon({ size = 18 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12h4l2.5-6 5 12L17 12h4" /></svg>;
}

function FileTextIcon({ size = 16 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" /><path d="M14 2v6h6M8 13h8M8 17h6" /></svg>;
}

function HistoryIcon({ size = 16 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
}

function CalendarIcon({ size = 16 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>;
}

function PhoneIcon({ size = 16 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.5 2.1L8 10a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.7 2Z" /></svg>;
}

function MapPinIcon({ size = 16 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2.5" /></svg>;
}

function ArrowRightIcon({ size = 16 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>;
}

function CopyIcon({ size = 16 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>;
}

function ChevronLeftIcon({ size = 16 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6" /></svg>;
}

function ChevronRightIcon({ size = 16 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6" /></svg>;
}

function fallbackCopyText(text: string): boolean {
  if (typeof document === "undefined") return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}

export function CustomerActivityPanel({
  canReadSegments,
  customerId,
  historyAction,
  openCapturesAction,
  scope,
  timeZone,
}: CustomerActivityPanelProps): ReactNode {
  const baseId = useId();
  const [tab, setTab] = useState<ActivityTab>("captures");
  const [capturesPage, setCapturesPage] = useState(1);
  const [pageSize, setPageSize] = useState<ActivityPageSize>(5);
  const [period, setPeriod] = useState<ActivityPeriod>("30d");
  const [restored, setRestored] = useState(false);
  const [copiedId, setCopiedId] = useState<string>();
  const [copyFailedId, setCopyFailedId] = useState<string>();
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const [capturesState, setCapturesState] = useState<CapturesState>({ status: "loading" });
  const [capturesAttempt, setCapturesAttempt] = useState(0);
  const capturesSequence = useRef(0);
  const [ordersState, setOrdersState] = useState<OrdersState>({ status: "loading" });
  const [ordersAttempt, setOrdersAttempt] = useState(0);
  const ordersSequence = useRef(0);
  const [summaryState, setSummaryState] = useState<SummaryState>({ status: "idle" });
  const [summaryAttempt, setSummaryAttempt] = useState(0);
  const summarySequence = useRef(0);
  const summaryRequest = useRef<{ readonly attempt: number; readonly key: string } | undefined>(undefined);

  useEffect(() => {
    const saved = readActivityState(customerId);
    setTab(saved.tab);
    setCapturesPage(saved.page);
    setPageSize(saved.pageSize);
    setPeriod(saved.period);
    setRestored(true);
  }, [customerId]);

  useEffect(() => {
    if (!restored) return;
    saveActivityState(customerId, { page: capturesPage, pageSize, period, tab });
  }, [capturesPage, customerId, pageSize, period, restored, tab]);

  useEffect(() => () => {
    if (copyTimer.current !== undefined) clearTimeout(copyTimer.current);
  }, []);

  useEffect(() => {
    const sequence = ++capturesSequence.current;
    setCapturesState({ status: "loading" });
    void openCapturesAction({ schemaVersion: 1, scope, customerId })
      .then((reply) => {
        if (sequence !== capturesSequence.current) return;
        setCapturesState(reply.ok ? { status: "ready", value: reply.value } : { status: "error" });
      })
      .catch(() => {
        if (sequence === capturesSequence.current) setCapturesState({ status: "error" });
      });
    return () => { capturesSequence.current += 1; };
  }, [capturesAttempt, customerId, openCapturesAction, scope]);

  useEffect(() => {
    const sequence = ++ordersSequence.current;
    setOrdersState({ status: "loading" });
    void historyAction({ schemaVersion: 1, scope, customerId, limit: CUSTOMER_RECENT_ORDER_LIMIT })
      .then((reply) => {
        if (sequence !== ordersSequence.current) return;
        setOrdersState(reply.ok && reply.value.customerId === customerId
          ? { status: "ready", value: reply.value } : { status: "error" });
      })
      .catch(() => {
        if (sequence === ordersSequence.current) setOrdersState({ status: "error" });
      });
    return () => { ordersSequence.current += 1; };
  }, [customerId, historyAction, ordersAttempt, scope]);

  useEffect(() => {
    if (tab !== "history") return;
    if (!canReadSegments) {
      summaryRequest.current = undefined;
      setSummaryState({ status: "unavailable", reason: "role" });
      return;
    }
    if (period === "all") {
      summaryRequest.current = undefined;
      setSummaryState({ status: "unavailable", reason: "all" });
      return;
    }
    const range = activityPeriodRange(period, new Date(), timeZone);
    if (range === undefined) return;
    const key = `${period}:${range.from}:${range.to}`;
    if (summaryRequest.current?.key === key && summaryRequest.current.attempt === summaryAttempt) return;
    summaryRequest.current = { attempt: summaryAttempt, key };
    const sequence = ++summarySequence.current;
    setSummaryState({ status: "loading" });
    void loadCustomerSegmentSummary(customerId, async (cursor) => {
      const reply = await loadCustomerSegmentsAction({
        cursor,
        from: range.from,
        limit: CUSTOMER_SEGMENTS_LIMIT_MAX,
        scope,
        segment: null,
        to: range.to,
      });
      return reply.ok ? reply : { error: "unavailable", ok: false };
    })
      .then((lookup) => {
        if (sequence !== summarySequence.current) return;
        switch (lookup.status) {
          case "found": setSummaryState({ status: "found", summary: lookup.summary }); break;
          case "empty": setSummaryState({ status: "empty" }); break;
          case "undetermined": setSummaryState({ status: "undetermined" }); break;
          default: setSummaryState({ status: "error" });
        }
      })
      .catch(() => {
        if (sequence === summarySequence.current) setSummaryState({ status: "error" });
      });
    return () => { summarySequence.current += 1; };
  }, [canReadSegments, customerId, period, scope, summaryAttempt, tab, timeZone]);

  function switchTab(next: ActivityTab): void {
    setTab(next);
  }

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const next: ActivityTab = event.key === "Home" ? "captures"
      : event.key === "End" ? "history"
        : tab === "captures" ? "history" : "captures";
    switchTab(next);
    window.requestAnimationFrame(() => document.getElementById(`${baseId}-tab-${next}`)?.focus());
  }

  async function copyCaptureId(captureDraftId: string): Promise<void> {
    let copied = false;
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard !== undefined) {
        await navigator.clipboard.writeText(captureDraftId);
        copied = true;
      } else {
        copied = fallbackCopyText(captureDraftId);
      }
    } catch {
      copied = fallbackCopyText(captureDraftId);
    }
    if (copyTimer.current !== undefined) clearTimeout(copyTimer.current);
    if (copied) {
      setCopyFailedId(undefined);
      setCopiedId(captureDraftId);
      copyTimer.current = setTimeout(() => {
        setCopiedId((current) => current === captureDraftId ? undefined : current);
      }, 2200);
    } else {
      setCopiedId(undefined);
      setCopyFailedId(captureDraftId);
      copyTimer.current = setTimeout(() => {
        setCopyFailedId((current) => current === captureDraftId ? undefined : current);
      }, 2200);
    }
  }

  const periodRange = activityPeriodRange(period, new Date(), timeZone);
  const filteredOrders = ordersState.status === "ready"
    ? filterOrdersByPeriod(ordersState.value.orders, periodRange, timeZone)
    : [];
  const orderRows = buildActivityOrderRows(filteredOrders, timeZone);
  const capturesView = capturesState.status === "ready"
    ? paginateOpenCaptures(capturesState.value.items, capturesPage, pageSize)
    : undefined;

  return <section aria-labelledby={`${baseId}-title`} className="min-w-0 rounded-lg border border-border bg-surface p-4">
    <div className="flex min-w-0 items-center gap-2">
      <span className="shrink-0 text-text"><ActivityIcon /></span>
      <h2 id={`${baseId}-title`} className="font-heading text-base font-semibold text-text">Actividad del cliente</h2>
    </div>

    <div role="tablist" aria-label="Actividad del cliente" className="mt-3 flex min-w-0 gap-1 border-b border-border">
      <button type="button" role="tab" id={`${baseId}-tab-captures`} aria-selected={tab === "captures"}
        aria-controls={`${baseId}-panel-captures`} tabIndex={tab === "captures" ? 0 : -1}
        onClick={() => switchTab("captures")} onKeyDown={onTabKeyDown}
        className={`inline-flex h-10 items-center gap-1.5 border-b-2 px-3 text-[13px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${tab === "captures" ? "border-accent text-accent" : "border-transparent text-text-muted hover:text-text"}`}>
        <FileTextIcon />
        Capturas abiertas
      </button>
      <button type="button" role="tab" id={`${baseId}-tab-history`} aria-selected={tab === "history"}
        aria-controls={`${baseId}-panel-history`} tabIndex={tab === "history" ? 0 : -1}
        onClick={() => switchTab("history")} onKeyDown={onTabKeyDown}
        className={`inline-flex h-10 items-center gap-1.5 border-b-2 px-3 text-[13px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${tab === "history" ? "border-accent text-accent" : "border-transparent text-text-muted hover:text-text"}`}>
        <HistoryIcon />
        Historial
      </button>
    </div>

    {tab === "captures" && <div role="tabpanel" id={`${baseId}-panel-captures`} aria-labelledby={`${baseId}-tab-captures`} className="mt-3 min-w-0">
      {capturesState.status === "loading" && <p role="status" className="text-[13px] text-text-muted">Cargando capturas abiertas…</p>}
      {capturesState.status === "error" && <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="alert" className="text-[13px] text-error">No se pudieron cargar las capturas abiertas.</p>
        <button type="button" className={compactSecondary} onClick={() => setCapturesAttempt((value) => value + 1)}>Reintentar</button>
      </div>}
      {capturesState.status === "ready" && capturesView !== undefined && capturesView.total === 0
        && <p role="status" className="text-[13px] text-text-muted">Sin capturas abiertas de este cliente en esta sucursal.</p>}
      {capturesState.status === "ready" && capturesView !== undefined && capturesView.total > 0 && <>
        <div className="min-w-0 overflow-hidden rounded-lg border border-border">
          <table className="block w-full border-collapse text-left text-[13px] sm:table">
            <caption className="sr-only">Capturas abiertas del cliente</caption>
            <thead className="hidden sm:table-header-group">
              <tr>
                <th scope="col" className={`${tableHeaderClass} w-[164px] rounded-l-lg`}>Fecha y hora</th>
                <th scope="col" className={`${tableHeaderClass} w-[184px]`}>Teléfono</th>
                <th scope="col" className={`${tableHeaderClass} w-full`}>Dirección</th>
                <th scope="col" className={`${tableHeaderClass} w-[200px] rounded-r-lg text-right`}>Acción</th>
              </tr>
            </thead>
            <tbody className="block sm:table-row-group">
              {capturesView.items.map((item) => {
                const phoneText = formatOpenCapturePhone(item.phoneDisplayValue);
                const addressText = formatOpenCaptureAddress(item.address);
                const tooltipId = `${baseId}-copy-tip-${item.captureDraftId}`;
                const copied = copiedId === item.captureDraftId;
                const failed = copyFailedId === item.captureDraftId;
                return <tr key={item.captureDraftId} className="grid grid-cols-1 gap-2 border-b border-border/70 py-3 last:border-b-0 sm:table-row sm:h-11 sm:py-0">
                  <td className="flex min-w-0 items-center justify-between gap-2 sm:table-cell sm:px-3 sm:py-2">
                    <span className="text-xs text-text-muted sm:hidden">Fecha y hora</span>
                    <span className="whitespace-nowrap font-medium tabular-nums text-text">{formatActivityDateTime(item.createdAt, timeZone)}</span>
                  </td>
                  <td className="flex min-w-0 items-center justify-between gap-2 sm:table-cell sm:px-3 sm:py-2">
                    <span className="text-xs text-text-muted sm:hidden">Teléfono</span>
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="shrink-0 text-text-muted"><PhoneIcon /></span>
                      <span className={item.phoneDisplayValue === null ? "break-words text-text-muted" : "break-words text-text"}>{phoneText}</span>
                    </span>
                  </td>
                  <td className="flex min-w-0 items-start justify-between gap-2 sm:table-cell sm:max-w-[28rem] sm:px-3 sm:py-2">
                    <span className="shrink-0 pt-0.5 text-xs text-text-muted sm:hidden">Dirección</span>
                    <span className="flex min-w-0 items-start gap-1.5">
                      <span className="mt-0.5 shrink-0 text-text-muted"><MapPinIcon /></span>
                      <span className={item.address === null ? "break-words text-text-muted" : "break-words text-text"}>{addressText}</span>
                    </span>
                  </td>
                  <td className="min-w-0 sm:table-cell sm:w-[200px] sm:whitespace-nowrap sm:px-3 sm:py-1.5 sm:text-right">
                    <div className="flex flex-nowrap items-center justify-end gap-1.5">
                      {copied && <span role="status" className="whitespace-nowrap text-[11px] font-semibold text-success">ID copiado</span>}
                      {failed && <span role="alert" className="whitespace-nowrap text-[11px] font-semibold text-error">No se pudo copiar</span>}
                      <a href={`/app/capture?draftId=${encodeURIComponent(item.captureDraftId)}`} className={compactPrimary}
                        onClick={() => saveActivityState(customerId, { page: capturesView.page, pageSize, period, tab: "captures" })}>
                        Retomar
                        <ArrowRightIcon />
                      </a>
                      <span className="group relative inline-flex">
                        <button type="button" aria-label="Copiar ID de orden" aria-describedby={tooltipId} title="Copiar ID de orden"
                          className={copyButtonClass} onClick={() => void copyCaptureId(item.captureDraftId)}>
                          <CopyIcon />
                        </button>
                        <span id={tooltipId} role="tooltip"
                          className="pointer-events-none invisible absolute -top-8 right-0 z-10 whitespace-nowrap rounded-md bg-text px-2 py-1 text-[11px] font-medium text-white opacity-0 shadow-sm group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100">
                          Copiar ID de orden
                        </span>
                      </span>
                    </div>
                  </td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
          <p aria-live="polite">Mostrando {formatOpenCapturesRange(capturesView)}</p>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5">
              <span>Filas por página</span>
              <select aria-label="Filas por página" className={`${selectClass} px-2`} value={pageSize}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  if (isActivityPageSize(next)) { setPageSize(next); setCapturesPage(1); }
                }}>
                {ACTIVITY_PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
              </select>
            </label>
            <div className="flex items-center gap-1.5">
              <button type="button" aria-label="Página anterior" className={copyButtonClass} disabled={!capturesView.hasPrevious}
                onClick={() => setCapturesPage(Math.max(1, capturesView.page - 1))}>
                <ChevronLeftIcon />
              </button>
              <span className="min-w-[5.5rem] text-center text-xs font-medium text-text">Página {capturesView.page} de {capturesView.totalPages}</span>
              <button type="button" aria-label="Página siguiente" className={copyButtonClass} disabled={!capturesView.hasNext}
                onClick={() => setCapturesPage(Math.min(capturesView.totalPages, capturesView.page + 1))}>
                <ChevronRightIcon />
              </button>
            </div>
          </div>
        </div>
      </>}
    </div>}

    {tab === "history" && <div role="tabpanel" id={`${baseId}-panel-history`} aria-labelledby={`${baseId}-tab-history`} className="mt-3 min-w-0">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <label className="relative inline-flex items-center">
          <span className="pointer-events-none absolute left-2.5 text-text-muted"><CalendarIcon /></span>
          <select aria-label="Periodo del historial" className={`${selectClass} min-w-[12.5rem] pl-8 pr-2`} value={period}
            onChange={(event) => {
              const next = event.target.value;
              if (isActivityPeriod(next)) setPeriod(next);
            }}>
            {ACTIVITY_PERIODS.map((option) => <option key={option} value={option}>{ACTIVITY_PERIOD_LABELS[option]}</option>)}
          </select>
        </label>
        {periodRange !== undefined && <p className="text-xs text-text-muted">{periodRange.from} a {periodRange.to}</p>}
      </div>

      <div className="mt-3 min-w-0">
        {(summaryState.status === "idle" || summaryState.status === "loading")
          && <p role="status" className="text-[13px] text-text-muted">Cargando resumen del periodo…</p>}
        {summaryState.status === "error" && <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="alert" className="text-[13px] text-error">No se pudo cargar el resumen del periodo.</p>
          <button type="button" className={compactSecondary} onClick={() => setSummaryAttempt((value) => value + 1)}>Reintentar</button>
        </div>}
        {summaryState.status === "undetermined" && <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="alert" className="text-[13px] text-text-muted">No se pudo determinar el resumen del periodo.</p>
          <button type="button" className={compactSecondary} onClick={() => setSummaryAttempt((value) => value + 1)}>Reintentar</button>
        </div>}
        {summaryState.status === "empty" && <p role="status" className="text-[13px] text-text-muted">Sin actividad segmentable en el periodo.</p>}
        {summaryState.status === "unavailable" && <p role="note" className="text-[13px] text-text-muted">
          {summaryState.reason === "role" ? "El resumen del periodo no está disponible para tu rol." : "El resumen de pedidos y gasto no está disponible para todo el historial."}
        </p>}
        {summaryState.status === "found" && <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-[13px] text-text">
          <span className="inline-flex items-baseline gap-1.5"><span className="text-text-muted">Pedidos</span><strong className="font-semibold tabular-nums">{summaryState.summary.orders}</strong></span>
          <span className="inline-flex items-baseline gap-1.5"><span className="text-text-muted">Gasto</span><strong className="font-semibold tabular-nums">{summaryState.summary.moneyVisible ? summaryState.summary.spent : "—"}</strong></span>
          {summaryState.summary.moneyVisible === false && <span className="text-xs text-text-muted">Importes ocultos para tu rol.</span>}
        </div>}
      </div>

      <div className="mt-3 min-w-0">
        {ordersState.status === "loading" && <p role="status" className="text-[13px] text-text-muted">Cargando historial…</p>}
        {ordersState.status === "error" && <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="alert" className="text-[13px] text-error">No se pudo cargar el historial.</p>
          <button type="button" className={compactSecondary} onClick={() => setOrdersAttempt((value) => value + 1)}>Reintentar</button>
        </div>}
        {ordersState.status === "ready" && orderRows.length === 0 && summaryState.status !== "empty"
          && <p role="status" className="text-[13px] text-text-muted">Sin pedidos en este periodo.</p>}
        {ordersState.status === "ready" && orderRows.length > 0 && <div className="min-w-0 overflow-hidden rounded-lg border border-border">
          <table className="block w-full border-collapse text-left text-[13px] sm:table">
            <caption className="sr-only">Historial de pedidos del periodo</caption>
            <thead className="hidden sm:table-header-group">
              <tr>
                <th scope="col" className={`${tableHeaderClass} w-[164px] rounded-l-lg`}>Fecha y hora</th>
                <th scope="col" className={`${tableHeaderClass} w-full`}>Pedido</th>
                <th scope="col" className={`${tableHeaderClass} w-[140px] rounded-r-lg`}>Canal</th>
              </tr>
            </thead>
            <tbody className="block sm:table-row-group">
              {orderRows.map((row) => <tr key={row.orderId} className="grid grid-cols-1 gap-2 border-b border-border/70 py-3 last:border-b-0 sm:table-row sm:h-11 sm:py-0">
                <td className="flex min-w-0 items-center justify-between gap-2 sm:table-cell sm:px-3 sm:py-2">
                  <span className="text-xs text-text-muted sm:hidden">Fecha y hora</span>
                  <span className="whitespace-nowrap font-medium tabular-nums text-text">{row.dateTime}</span>
                </td>
                <td className="flex min-w-0 items-start justify-between gap-2 sm:table-cell sm:px-3 sm:py-2">
                  <span className="shrink-0 pt-0.5 text-xs text-text-muted sm:hidden">Pedido</span>
                  <span className="min-w-0 break-words text-text">{row.articles === 0 ? "Sin artículos" : <>
                    {row.itemsSummary}
                    <span className="text-text-muted"> · {row.articles} {row.articles === 1 ? "artículo" : "artículos"}</span>
                  </>}</span>
                </td>
                <td className="flex min-w-0 items-center justify-between gap-2 sm:table-cell sm:px-3 sm:py-2">
                  <span className="text-xs text-text-muted sm:hidden">Canal</span>
                  <span className="text-text">{row.channel}</span>
                </td>
              </tr>)}
            </tbody>
          </table>
        </div>}
      </div>
    </div>}
  </section>;
}
