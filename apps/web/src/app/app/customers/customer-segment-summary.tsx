"use client";

import {
  CUSTOMER_SEGMENTS_LIMIT_MAX,
  type BranchScope,
} from "@super-restaurant/shared-types";
import { useEffect, useRef, useState, type ReactNode } from "react";

import {
  loadCustomerSegmentSummary,
  type CustomerSegmentSummaryView,
} from "../../../lib/customer-segments";
import { uiButton } from "../../../lib/ui-classes";
import { loadCustomerSegmentsAction } from "./segments-action";

export interface CustomerSegmentSummaryProps {
  readonly customerId: string;
  readonly scope: BranchScope;
  readonly from: string;
  readonly to: string;
  readonly timeZone: string;
}

type SummaryState =
  | { readonly status: "loading" }
  | { readonly status: "error" }
  | { readonly status: "undetermined" }
  | { readonly status: "empty" }
  | { readonly status: "found"; readonly summary: CustomerSegmentSummaryView };

const panelClass = "min-w-0 rounded-xl border border-border bg-surface p-4 sm:p-5";
const buttonClass = uiButton();

export function CustomerSegmentSummary({ customerId, scope, from, to, timeZone }: CustomerSegmentSummaryProps): ReactNode {
  const [state, setState] = useState<SummaryState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const requestSequence = useRef(0);
  const selectedCustomerId = useRef(customerId);
  selectedCustomerId.current = customerId;

  useEffect(() => {
    const sequence = ++requestSequence.current;
    setState({ status: "loading" });
    void loadCustomerSegmentSummary(customerId, async (cursor) => {
      const reply = await loadCustomerSegmentsAction({ cursor, from, limit: CUSTOMER_SEGMENTS_LIMIT_MAX, scope, segment: null, to });
      return reply.ok ? reply : { error: "unavailable", ok: false };
    })
      .then((lookup) => {
        if (sequence !== requestSequence.current || customerId !== selectedCustomerId.current) return;
        switch (lookup.status) {
          case "found": setState({ status: "found", summary: lookup.summary }); break;
          case "empty": setState({ status: "empty" }); break;
          case "undetermined": setState({ status: "undetermined" }); break;
          default: setState({ status: "error" });
        }
      })
      .catch(() => {
        if (sequence === requestSequence.current && customerId === selectedCustomerId.current) setState({ status: "error" });
      });
    return () => { requestSequence.current += 1; };
  }, [attempt, customerId, from, scope, to]);

  return <section className={panelClass} aria-labelledby="customer-segment-summary-title">
    <h2 id="customer-segment-summary-title" className="font-heading text-lg font-semibold">Resumen del periodo</h2>
    <p className="mt-1 text-sm text-text-muted">Pedidos y gasto de este cliente en la sucursal · {from} a {to} · Zona: {timeZone}</p>
    {state.status === "loading" && <p role="status" aria-live="polite" className="mt-2 text-sm text-text-muted">Cargando resumen del periodo.</p>}
    {state.status === "error" && <div className="mt-2">
      <p role="alert" className="text-sm text-error">No se pudo cargar el resumen del periodo.</p>
      <button type="button" className={`${buttonClass} mt-2`} onClick={() => { setState({ status: "loading" }); setAttempt(value => value + 1); }}>Reintentar</button>
    </div>}
    {state.status === "undetermined" && <div className="mt-2">
      <p role="alert" className="text-sm text-text-muted">No se pudo determinar el resumen del periodo.</p>
      <button type="button" className={`${buttonClass} mt-2`} onClick={() => { setState({ status: "loading" }); setAttempt(value => value + 1); }}>Reintentar</button>
    </div>}
    {state.status === "empty" && <p className="mt-2 text-sm text-text-muted">Sin actividad segmentable en el periodo.</p>}
    {state.status === "found" && <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
      <div><dt className="text-text-muted">Segmento</dt><dd className="font-semibold">{state.summary.segment}</dd></div>
      <div><dt className="text-text-muted">Pedidos</dt><dd className="font-semibold tabular-nums">{state.summary.orders}</dd></div>
      <div><dt className="text-text-muted">Gasto</dt><dd className="font-semibold tabular-nums">{state.summary.spent}</dd></div>
      <div><dt className="text-text-muted">Última compra</dt><dd className="font-semibold">{state.summary.lastPurchase}</dd></div>
    </dl>}
    {state.status === "found" && state.summary.moneyVisible === false && <p role="note" className="mt-2 text-xs text-text-muted">Importes ocultos para tu rol.</p>}
  </section>;
}
