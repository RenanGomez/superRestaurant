"use client";

import type { OrderDetailV1 } from "@super-restaurant/shared-types";
import { captureKitchenSend } from "../../../lib/order-detail";
import { uiButton } from "../../../lib/ui-classes";

const panel = "rounded-xl border border-border bg-surface p-4 sm:p-5";
const button = uiButton();

export function CaptureConfirmed({ orderId, kitchenLoading, kitchenNotice, kitchenSent, kitchenDetail, kitchenSending,
  busy, onSend, onPrint, onCreate }: {
  orderId: string | null;
  kitchenLoading: boolean;
  kitchenNotice: string | undefined;
  kitchenSent: boolean;
  kitchenDetail: OrderDetailV1 | undefined;
  kitchenSending: boolean;
  busy: boolean;
  onSend: () => void;
  onPrint: (detail: OrderDetailV1) => void;
  onCreate: () => void;
}) {
  return <section className={panel} data-testid="confirmed-capture">
    <h2 className="font-heading text-lg font-semibold">Captura convertida en orden</h2>
    <p className="mt-2 text-sm">Orden creada. Envíala a cocina para que aparezca en preparación.</p>
    {kitchenLoading && <p role="status" className="mt-3 text-sm">Preparando envío a cocina…</p>}
    {kitchenNotice && <p role={kitchenSent ? "status" : "alert"} className={`mt-3 rounded-lg p-3 text-sm ${kitchenSent ? "bg-success-bg" : "bg-error-bg"}`}>{kitchenNotice}</p>}
    {!kitchenLoading && !kitchenSent && kitchenDetail !== undefined && captureKitchenSend(kitchenDetail) !== undefined &&
      <button type="button" className="mt-4 min-h-11 w-full rounded-lg bg-accent px-5 py-3 text-base font-bold text-white focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 sm:w-auto"
        disabled={kitchenSending} onClick={onSend}>{kitchenSending ? "Enviando…" : "Enviar a cocina"}</button>}
    {kitchenSent && kitchenDetail !== undefined && <button type="button" className={`${button} mt-3`} onClick={() => onPrint(kitchenDetail)}>Imprimir comanda</button>}
    {!kitchenLoading && kitchenNotice === undefined && kitchenDetail !== undefined && captureKitchenSend(kitchenDetail) === undefined &&
      <p role="status" className="mt-3 text-sm">No hay líneas pendientes que puedas enviar a cocina.</p>}
    <div className="mt-4 flex flex-wrap gap-3">
      <button type="button" className={button} disabled={kitchenSending || busy} onClick={onCreate}>Nueva captura</button>
      <a className={`${button} inline-flex items-center`} href={`/app/orders?orderId=${orderId}`}>Ver orden</a>
    </div>
  </section>;
}
