"use client";

import type { BranchScope, CustomerSegmentCodeV1, CustomerSegmentItemV1, CustomerSegmentsV1 } from "@super-restaurant/shared-types";
import { useRef, useState, type ReactNode } from "react";

import { buildSegmentsView } from "../../../lib/customer-segments";
import { loadCustomerSegmentsAction } from "./segments-action";

export interface CustomerSegmentsPanelProps {
  readonly scope: BranchScope;
  readonly apiFrom: string;
  readonly apiTo: string;
  readonly initial: CustomerSegmentsV1 | null;
  readonly timeZone: string;
}

type SegmentFilter = CustomerSegmentCodeV1 | null;

interface FailedRequest {
  readonly segment: SegmentFilter;
  readonly cursor: string | null;
  readonly append: boolean;
}

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const FILTER_OPTIONS: readonly { readonly value: SegmentFilter; readonly label: string }[] = [
  { label: "Todos", value: null },
  { label: "Nuevos", value: "new" },
  { label: "Recurrentes", value: "recurring" },
  { label: "Inactivos", value: "inactive" },
];

function appendUniqueItems(
  existing: readonly CustomerSegmentItemV1[],
  incoming: readonly CustomerSegmentItemV1[],
): readonly CustomerSegmentItemV1[] {
  const seen = new Set(existing.map((item) => item.customerId));
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.customerId)) {
      seen.add(item.customerId);
      merged.push(item);
    }
  }
  return merged;
}

export function CustomerSegmentsPanel({
  scope,
  apiFrom,
  apiTo,
  initial,
  timeZone,
}: CustomerSegmentsPanelProps): ReactNode {
  const [page, setPage] = useState<CustomerSegmentsV1 | null>(initial);
  const [activeSegment, setActiveSegment] = useState<SegmentFilter>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(
    initial === null ? "No se pudieron cargar los segmentos de clientes." : null,
  );
  const [lastFailed, setLastFailed] = useState<FailedRequest | null>(
    initial === null ? { append: false, cursor: null, segment: null } : null,
  );
  const requestSeqRef = useRef(0);

  const fetchPage = async (segment: SegmentFilter, cursor: string | null, append: boolean): Promise<void> => {
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    setError(null);
    setLastFailed(null);
    if (append) {
      setLoadingMore(true);
    } else {
      setLoading(true);
    }

    try {
      const result = await loadCustomerSegmentsAction({
        cursor,
        from: apiFrom,
        scope,
        segment,
        to: apiTo,
      });
      if (requestSeqRef.current !== seq) return;
      if (!result.ok) {
        setError("No se pudieron cargar los segmentos de clientes. Intenta de nuevo.");
        setLastFailed({ append, cursor, segment });
        return;
      }
      setPage((previous) => {
        if (!append || previous === null) return result.value;
        return {
          ...result.value,
          items: appendUniqueItems(previous.items, result.value.items),
        };
      });
    } catch {
      if (requestSeqRef.current !== seq) return;
      setError("No se pudieron cargar los segmentos de clientes. Intenta de nuevo.");
      setLastFailed({ append, cursor, segment });
    } finally {
      if (requestSeqRef.current === seq) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  };

  const handleSelectSegment = (nextSegment: SegmentFilter): void => {
    setActiveSegment(nextSegment);
    void fetchPage(nextSegment, null, false);
  };

  const handleLoadMore = (): void => {
    if (page === null || page.nextCursor === null || loading || loadingMore) return;
    void fetchPage(activeSegment, page.nextCursor, true);
  };

  const handleRetry = (): void => {
    const target = lastFailed ?? { append: false, cursor: null, segment: activeSegment };
    void fetchPage(target.segment, target.cursor, target.append);
  };

  const view = page === null ? null : buildSegmentsView(page);
  const isBusy = loading || loadingMore;

  return (
    <section
      aria-labelledby="customer-segments-heading"
      aria-busy={isBusy}
      className="flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">Segmentación</p>
          <h2 id="customer-segments-heading" className="font-heading text-lg font-bold">
            Segmentos de clientes
          </h2>
          <p className="mt-1 text-sm text-text-muted">
            Periodo: {apiFrom} a {apiTo} · Zona: {timeZone}
          </p>
        </div>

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
                  selected
                    ? "border-accent bg-accent text-white"
                    : "border-border bg-transparent hover:border-accent"
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      {view !== null ? (
        <ul aria-label="Resumen de clientes por segmento" className="flex flex-wrap gap-2">
          {view.totals.map((total) => (
            <li
              key={total.segment}
              className="rounded-lg border border-border px-3 py-2 text-sm"
            >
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
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-4 text-sm"
        >
          <p>{error}</p>
          <button
            type="button"
            disabled={isBusy}
            onClick={handleRetry}
            className={`min-h-11 rounded-lg border border-border px-4 py-2 text-sm font-medium ${FOCUS}`}
          >
            Reintentar
          </button>
        </div>
      ) : null}

      {loading ? (
        <p className="py-4 text-sm text-text-muted" aria-live="polite">
          Cargando segmentos…
        </p>
      ) : view === null ? null : view.empty ? (
        <p className="rounded-lg border border-border p-4 text-sm text-text-muted">
          No hay clientes en este segmento para el periodo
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
                  <td className="py-3 pr-3 font-medium">{row.name}</td>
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

      {page !== null && page.nextCursor !== null ? (
        <div className="flex justify-start pt-1">
          <button
            type="button"
            disabled={isBusy}
            onClick={handleLoadMore}
            className={`min-h-11 rounded-lg border border-border px-4 py-2 text-sm font-medium ${FOCUS}`}
          >
            {loadingMore ? "Cargando más…" : "Cargar más"}
          </button>
        </div>
      ) : null}
    </section>
  );
}
