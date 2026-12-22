"use client";

import {
  CUSTOMER_DIRECTORY_SEGMENT_PAGE_SIZES,
  type BranchScope,
  type CustomerDirectorySegmentPageSizeV1,
  type CustomerDirectorySegmentPageV1,
  type CustomerSegmentCodeV1,
} from "@super-restaurant/shared-types";
import { useRef, useState, type ReactNode } from "react";

import { buildDirectoryPageView } from "../../../lib/customer-segments";
import { customerInitials } from "../../../lib/customer-search-ui";
import { loadCustomerDirectoryPageAction } from "./segments-action";
import { ChevronLeftIcon, ChevronRightIcon, NewCaptureIcon, PersonIcon } from "./customer-ui-icons";

export interface CustomerSegmentsPanelProps {
  readonly scope: BranchScope;
  readonly initial: CustomerDirectorySegmentPageV1 | null;
  readonly onOpenCustomer?: (customerId: string) => void;
  readonly onNewCapture?: (customerId: string, customerName: string) => void;
}

type SegmentFilter = CustomerSegmentCodeV1 | null;

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const FILTER_OPTIONS: readonly { readonly value: SegmentFilter; readonly label: string }[] = [
  { label: "Todos", value: null },
  { label: "Nuevos", value: "new" },
  { label: "Recurrentes", value: "recurring" },
  { label: "Inactivos", value: "inactive" },
];

export function CustomerSegmentsPanel({ scope, initial, onOpenCustomer, onNewCapture }: CustomerSegmentsPanelProps): ReactNode {
  const [page, setPage] = useState<CustomerDirectorySegmentPageV1 | null>(initial);
  const [activeSegment, setActiveSegment] = useState<SegmentFilter>(null);
  const [pageSize, setPageSize] = useState<CustomerDirectorySegmentPageSizeV1>(initial?.pageSize ?? 10);
  const [totalAll, setTotalAll] = useState<number | null>(initial?.totalItems ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(
    initial === null ? "No se pudieron cargar los segmentos de clientes." : null,
  );
  const requestSeqRef = useRef(0);

  const fetchPage = async (segment: SegmentFilter, nextPage: number, size: CustomerDirectorySegmentPageSizeV1): Promise<void> => {
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    setError(null);
    setLoading(true);
    try {
      const result = await loadCustomerDirectoryPageAction({ scope, segment, page: nextPage, pageSize: size });
      if (requestSeqRef.current !== seq) return;
      if (!result.ok) {
        setError("No se pudieron cargar los segmentos de clientes. Intenta de nuevo.");
        return;
      }
      setPage(result.value);
      if (segment === null) setTotalAll(result.value.totalItems);
    } catch {
      if (requestSeqRef.current !== seq) return;
      setError("No se pudieron cargar los segmentos de clientes. Intenta de nuevo.");
    } finally {
      if (requestSeqRef.current === seq) setLoading(false);
    }
  };

  const handleSelectSegment = (nextSegment: SegmentFilter): void => {
    setActiveSegment(nextSegment);
    void fetchPage(nextSegment, 1, pageSize);
  };
  const handlePageSize = (nextSize: CustomerDirectorySegmentPageSizeV1): void => {
    setPageSize(nextSize);
    void fetchPage(activeSegment, 1, nextSize);
  };
  const handlePage = (nextPage: number): void => {
    if (page === null || nextPage < 1 || nextPage > page.totalPages || loading) return;
    void fetchPage(activeSegment, nextPage, pageSize);
  };

  const view = page === null ? null : buildDirectoryPageView(page);
  const totalForSegment = (segment: CustomerSegmentCodeV1): number =>
    view?.totals.find((total) => total.segment === segment)?.customers ?? 0;
  const countForFilter = (filter: SegmentFilter): number =>
    filter === null ? (totalAll ?? page?.totalItems ?? 0) : totalForSegment(filter);
  const firstRow = page === null || page.totalItems === 0 ? 0 : (page.page - 1) * page.pageSize + 1;
  const lastRow = page === null ? 0 : Math.min(page.totalItems, page.page * page.pageSize);

  return (
    <section
      aria-labelledby="customer-segments-heading"
      aria-busy={loading}
      className="flex min-w-0 flex-col border-t border-border"
    >
      <div className="flex flex-col gap-2 border-b border-border px-4 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
        <div role="group" aria-label="Filtrar por segmento" className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-0">
          <h2 id="customer-segments-heading" className="sr-only">Clientes</h2>
          {FILTER_OPTIONS.map((option) => {
            const selected = activeSegment === option.value;
            const count = countForFilter(option.value);
            return (
              <button
                key={option.value ?? "all"}
                type="button"
                aria-label={option.label}
                aria-pressed={selected}
                disabled={loading}
                onClick={() => handleSelectSegment(option.value)}
                className={`inline-flex min-h-11 items-center gap-1.5 border-b-2 px-0.5 pt-1 text-sm font-semibold transition-colors disabled:opacity-60 ${FOCUS} ${
                  selected ? "border-accent text-accent" : "border-transparent text-text hover:text-accent"
                }`}
              >
                <span>{option.label}</span>
                <span className={`rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${selected ? "bg-accent-soft text-accent-hover" : "text-text-muted"}`}>{count}</span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-3 pb-2 text-xs text-text-muted lg:justify-end lg:pb-0">
          <span className="whitespace-nowrap">Todo el historial · Zona: {page?.timeZone ?? "—"}</span>
          <span aria-hidden="true" className="hidden h-5 w-px bg-border sm:inline-block" />
          <label className="inline-flex min-h-11 items-center gap-2">
            <span className="sr-only">Clientes por página</span>
            <select
              aria-label="Clientes por página"
              className="min-h-11 rounded-lg border border-border bg-bg px-3 text-sm text-text focus-visible:outline-2 focus-visible:outline-accent"
              value={pageSize}
              disabled={loading}
              onChange={(event) => handlePageSize(Number(event.target.value) as CustomerDirectorySegmentPageSizeV1)}
            >
              {CUSTOMER_DIRECTORY_SEGMENT_PAGE_SIZES.map((size) => (
                <option key={size} value={size}>{size} por página</option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {page?.moneyVisible === false ? (
        <p role="note" className="px-4 pt-3 text-sm text-text-muted sm:px-5">Los importes no están disponibles para tu rol.</p>
      ) : null}

      {error !== null ? (
        <div role="alert" className="mx-4 my-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-bg/40 p-4 text-sm sm:mx-5">
          <p>{error}</p>
          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchPage(activeSegment, page?.page ?? 1, pageSize)}
            className={`min-h-11 rounded-lg border border-border bg-surface px-4 py-2 text-sm font-semibold ${FOCUS}`}
          >
            Reintentar
          </button>
        </div>
      ) : null}

      {loading ? (
        <p className="px-4 py-8 text-sm text-text-muted sm:px-5" aria-live="polite">Cargando clientes…</p>
      ) : view === null ? null : view.empty ? (
        <p className="mx-4 my-4 rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-text-muted sm:mx-5">
          No hay clientes para mostrar en este filtro.
        </p>
      ) : (
        <div className="overflow-x-auto px-4 py-3 sm:px-5">
          <table className="w-full min-w-[620px] border-separate border-spacing-0 text-left text-sm">
            <thead>
              <tr className="bg-accent-soft/50">
                <th scope="col" className="rounded-l-xl px-4 py-2.5 text-[12.5px] font-bold text-text">Cliente</th>
                <th scope="col" className="px-3 py-2.5 text-center text-[12.5px] font-bold text-text">Pedidos</th>
                <th scope="col" className="px-3 py-2.5 text-center text-[12.5px] font-bold text-text">Gasto</th>
                <th scope="col" className="px-3 py-2.5 text-center text-[12.5px] font-bold text-text">Última compra</th>
                <th scope="col" className="rounded-r-xl px-4 py-2.5 text-center text-[12.5px] font-bold text-text">Acción</th>
              </tr>
            </thead>
            <tbody>
              {view.rows.map((row) => {
                const initials = customerInitials(row.name, 1);
                return (
                  <tr key={row.customerId}
                    onClick={onOpenCustomer === undefined ? undefined : () => onOpenCustomer(row.customerId)}
                    className={`border-b border-border/60 last:border-b-0 ${onOpenCustomer === undefined ? "" : "cursor-pointer transition-colors hover:bg-bg/60"}`}>
                    <td className="px-4 py-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span aria-hidden="true" className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[13px] font-bold text-accent-hover">
                          {initials === "" ? <PersonIcon size={17} /> : initials}
                        </span>
                        <span className="min-w-0 truncate font-semibold text-text">{row.name}</span>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-center tabular-nums text-text">{row.orders}</td>
                    <td className="px-3 py-3 text-center tabular-nums text-text">{row.spent}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-center text-text-muted">{row.lastPurchase}</td>
                    <td className="px-4 py-3 text-center">
                      {onNewCapture !== undefined && (
                        <button type="button" aria-label={`Nueva captura para ${row.name}`}
                          onClick={(event) => { event.stopPropagation(); onNewCapture(row.customerId, row.name); }}
                          className={`inline-flex min-h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-accent bg-accent px-3 text-xs font-semibold text-white transition-colors hover:border-accent-hover hover:bg-accent-hover ${FOCUS}`}>
                          <NewCaptureIcon size={15} />
                          Nueva captura
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {page !== null ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-2.5 text-sm text-text-muted sm:px-5">
          <p aria-live="polite">{firstRow}–{lastRow} de {page.totalItems} cliente{page.totalItems === 1 ? "" : "s"}</p>
          <div className="flex items-center gap-3">
            <span>Página {page.page} de {page.totalPages}</span>
            <div className="flex items-center gap-1.5">
              <button type="button" aria-label="Página anterior" title="Página anterior" disabled={loading || page.page <= 1} onClick={() => handlePage(page.page - 1)}
                className={`inline-flex size-11 items-center justify-center rounded-lg border border-border bg-surface text-text-muted disabled:opacity-40 ${FOCUS}`}>
                <ChevronLeftIcon size={18} />
              </button>
              <button type="button" aria-label="Página siguiente" title="Página siguiente" disabled={loading || page.page >= page.totalPages} onClick={() => handlePage(page.page + 1)}
                className={`inline-flex size-11 items-center justify-center rounded-lg border border-border bg-surface text-text-muted disabled:opacity-40 ${FOCUS}`}>
                <ChevronRightIcon size={18} />
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
