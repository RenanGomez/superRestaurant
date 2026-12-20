"use client";

import type { CaptureFulfillmentSnapshotV1, DeliveryQuoteV1, DeliveryZoneMatchResultV1 } from "@super-restaurant/shared-types";
import { Field } from "../../../components/field-hint";
import { formatDeliveryMatch, formatDeliveryQuote } from "../../../lib/delivery-zones";
import type { deliveryQuoteBlocksConfirm } from "../../../lib/capture-payment";
import { uiButton } from "../../../lib/ui-classes";

const panel = "rounded-xl border border-border bg-surface p-4 sm:p-5";
const button = uiButton();
const input = "min-h-11 rounded-lg border border-border bg-bg px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-accent";

export function CaptureDeliveryQuote({ fulfillmentSnapshot, selectedAddress, addressMatch, scheduledFor, busy,
  quoteError, quoteBlocksConfirm, quoteBlockReason, deliveryQuote, onScheduleChange, onQuote }: {
  fulfillmentSnapshot: CaptureFulfillmentSnapshotV1;
  selectedAddress: string | undefined;
  addressMatch: { snapshotRef: string; value: DeliveryZoneMatchResultV1 | null } | undefined;
  scheduledFor: string;
  busy: boolean;
  quoteError: string | undefined;
  quoteBlocksConfirm: boolean;
  quoteBlockReason: ReturnType<typeof deliveryQuoteBlocksConfirm>;
  deliveryQuote: DeliveryQuoteV1 | null;
  onScheduleChange: (value: string) => void;
  onQuote: () => void;
}) {
  return <section className={panel} data-testid="delivery-quote">
    <h2 className="font-heading text-lg font-semibold">Entrega · cotización</h2>
    <p className="mt-1 text-sm text-text-muted">La cobertura, tarifa y promesa se calculan en el servidor para la dirección guardada.</p>
    <p role="status" className="mt-3 rounded-lg border border-border bg-bg p-3 text-sm">
      {(selectedAddress !== undefined && selectedAddress !== fulfillmentSnapshot.addressId)
        || addressMatch?.snapshotRef !== fulfillmentSnapshot.snapshotRef ? "Consultando cobertura para esta dirección…"
        : addressMatch.value === null ? "No se pudo consultar la cobertura. Puedes cotizar sobre el borrador."
          : `${formatDeliveryMatch(addressMatch.value, "es-MX")}. Consulta informativa; cotiza para confirmar.`}
    </p>
    <form className="mt-3 grid gap-3" onSubmit={(event) => { event.preventDefault(); onQuote(); }}>
      <Field className="grid gap-1 text-sm" hint="Fecha y hora en que el cliente quiere recibir el pedido. Vacío = lo antes posible." id="capture-scheduled-for" label="Programar entrega (opcional)">{() => <><input id="capture-scheduled-for" type="datetime-local" className={input} value={scheduledFor}
          onChange={(event) => onScheduleChange(event.target.value)} disabled={busy} /></>}</Field>
      <p className="text-xs text-text-muted">Entre 30 minutos y 7 días. La hora se convierte a ISO al solicitar la cotización.</p>
      <button type="submit" className={button} disabled={busy}>{busy ? "Cotizando…" : "Cotizar entrega"}</button>
    </form>
    {quoteError && <p role="alert" className="mt-3 rounded-lg bg-error-bg p-3 text-sm">{quoteError}</p>}
    {quoteBlocksConfirm && <div role="alert" className="mt-3 rounded-lg bg-error-bg p-3 text-sm">
      <p>{quoteBlockReason === "missing" ? "Aún no hay cotización de entrega: cotiza antes de convertir en orden."
        : quoteBlockReason === "not_covered" ? "La dirección no tiene cobertura de entrega. Pide a un supervisor para autorizar la cuota manual."
          : quoteBlockReason === "expired" ? "La cotización expiró: vuelve a cotizar antes de convertir en orden."
            : "La cotización mostrada es de otra hora: vuelve a cotizar antes de convertir en orden."}</p>
      <button type="button" className={`${button} mt-2`} disabled={busy} onClick={onQuote}>
        Cotizar entrega
      </button>
    </div>}
    {deliveryQuote && <div role="status" className="mt-3 grid gap-1 rounded-lg border border-border bg-bg p-3 text-sm">
      <strong>{formatDeliveryQuote(deliveryQuote, "es-MX").status}</strong>
      <p>Tarifa: {formatDeliveryQuote(deliveryQuote, "es-MX").fee}</p>
      <p>Ventana prometida: {formatDeliveryQuote(deliveryQuote, "es-MX").window}</p>
      <p>Expira: {formatDeliveryQuote(deliveryQuote, "es-MX").expiry}</p>
    </div>}
  </section>;
}
