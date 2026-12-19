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
import { loadCustomerDirectoryPageAction } from "./segments-action";

export interface CustomerSegmentsPanelProps {
  readonly scope: BranchScope;
  readonly initial: CustomerDirectorySegmentPageV1 | null;
  readonly onOpenCustomer?: (customerId: string) => void;
}

type SegmentFilter = CustomerSegmentCodeV1 | null;

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const FILTER_OPTIONS: readonly { readonly value: SegmentFilter; readonly label: string }[] = [
  { label: "Todos", value: null },
  { label: "Nuevos", value: "new" },
  { label: "Recurrentes", value: "recurring" },
  { label: "Inactivos", value: "inactive" },
];

export function CustomerSegmentsPanel({ scope, initial, onOpenCustomer }: CustomerSegmentsPanelProps): ReactNode {
  const [page, setPage] = useState<CustomerDirectorySegmentPageV1 | null>(initial);
  const [activeSegment, setActiveSegment] = useState<SegmentFilter>(null);
  const [pageSize, setPageSize] = useState<CustomerDirectorySegmentPageSizeV1>(initial?.pageSize ?? 10);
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

  return (
    <section
      aria-labelledby="customer-segments-heading"
      aria-busy={loading}
      className="flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">Segmentación</p>
          <h2 id="customer-segments-heading" className="font-heading text-lg font-bold">
            Clientes
          </h2>
          <p className="mt-1 text-sm text-text-muted">
            Todo el historial · Zona: {page?.timeZone ?? "—"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div role="group" aria-label="Filtrar por segmento" className="flex flex-wrap gap-2">
            {FILTER_OPTIONS.map((option) => {
              const selected = activeSegment === option.value;
              return (
                <button
                  key={option.value ?? "all"}
                  type="button"
                  aria-pressed={selected}
                  disabled={loading}
                  onClick={() => handleSelectSegment(option.value)}
                  className={`min-h-11 rounded-lg border px-3 py-2 text-sm font-medium ${FOCUS} ${
                    selected ? "border-accent bg-accent text-white" : "border-border bg-transparent hover:border-accent"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <span className="text-text-muted">Por página</span>
            <select
              aria-label="Clientes por página"
              className="min-h-11 rounded-lg border border-border bg-bg px-2 text-sm focus-visible:outline-2 focus-visible:outline-accent"
              value={pageSize}
              disabled={loading}
              onChange={(event) => handlePageSize(Number(event.target.value) as CustomerDirectorySegmentPageSizeV1)}
            >
              {CUSTOMER_DIRECTORY_SEGMENT_PAGE_SIZES.map((size) => (
                <option key={size} value={size}>{size}</option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {view !== null ? (
        <ul aria-label="Resumen de clientes por segmento" className="flex flex-wrap gap-2">
          {view.totals.map((total) => (
            <li key={total.segment} className="rounded-lg border border-border px-3 py-2 text-sm">
              <span className="text-text-muted">{total.label}: </span>
              <span className="font-semibold">{total.customers}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {page?.moneyVisible === false ? (
        <p role="note" className="text-sm text-text-muted">Los importes no están disponibles para tu rol.</p>
      ) : null}

      {error !== null ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-4 text-sm">
          <p>{error}</p>
          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchPage(activeSegment, page?.page ?? 1, pageSize)}
            className={`min-h-11 rounded-lg border border-border px-4 py-2 text-sm font-medium ${FOCUS}`}
          >
            Reintentar
          </button>
        </div>
      ) : null}

      {loading ? (
        <p className="py-4 text-sm text-text-muted" aria-live="polite">Cargando clientes…</p>
      ) : view === null ? null : view.empty ? (
        <p className="rounded-lg border border-border p-4 text-sm text-text-muted">
          No hay clientes para mostrar en este filtro.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs uppercase tracking-wider text-text-muted">
                <th scope="col" className="py-2 pr-3 font-semibold">Cliente</th>
                <th scope="col" className="py-2 pr-3 font-semibold">Segmento</th>
                <th scope="col" className="py-2 pr-3 font-semibold text-right">Pedidos</th>
                <th scope="col" className="py-2 pr-3 font-semibold text-right">Gasto</th>
                <th scope="col" className="py-2 pr-3 font-semibold">Última compra</th>
                <th scope="col" className="py-2 font-semibold">Canal</th>
              </tr>
            </thead>
            <tbody>
              {view.rows.map((row) => (
                <tr key={row.customerId} className="border-b border-border/60 last:border-b-0">
                  <td className="py-3 pr-3 font-medium">
                    {onOpenCustomer === undefined ? row.name : (
                      <button type="button" onClick={() => onOpenCustomer(row.customerId)}
                        className="text-left underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent">
                        {row.name}
                      </button>
                    )}
                  </td>
                  <td className="py-3 pr-3">{row.segment}</td>
                  <td className="py-3 pr-3 text-right tabular-nums">{row.orders}</td>
                  <td className="py-3 pr-3 text-right tabular-nums">{row.spent}</td>
                  <td className="py-3 pr-3 whitespace-nowrap">{row.lastPurchase}</td>
                  <td className="py-3">{row.channel}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {page !== null ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-text-muted" aria-live="polite">
            Página {page.page} de {page.totalPages} · {page.totalItems} cliente{page.totalItems === 1 ? "" : "s"}
          </p>
          <div className="flex gap-2">
            <button type="button" disabled={loading || page.page <= 1} onClick={() => handlePage(page.page - 1)}
              className={`min-h-11 rounded-lg border border-border px-4 py-2 text-sm font-medium disabled:opacity-50 ${FOCUS}`}>
              Anterior
            </button>
            <button type="button" disabled={loading || page.page >= page.totalPages} onClick={() => handlePage(page.page + 1)}
              className={`min-h-11 rounded-lg border border-border px-4 py-2 text-sm font-medium disabled:opacity-50 ${FOCUS}`}>
              Siguiente
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
