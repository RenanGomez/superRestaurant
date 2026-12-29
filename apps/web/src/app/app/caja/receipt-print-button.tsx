"use client";

import { useState } from "react";
import type { OrderDetailV1, PaymentCollectionSummaryV1 } from "@super-restaurant/shared-types";
import { buildCustomerTicket, type PrintHeader } from "../../../lib/print-documents";
import { PrintPreview } from "../print-preview";

export function ReceiptPrintButton({ order, payment, header }: {
  readonly order: OrderDetailV1;
  readonly payment: PaymentCollectionSummaryV1;
  readonly header: PrintHeader;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="inline-flex min-h-11 items-center justify-center rounded-lg bg-accent px-4 text-[13px] font-semibold text-white transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:min-h-9" onClick={() => setOpen(true)}>Imprimir ticket</button>
    {open && <PrintPreview documents={[buildCustomerTicket(order, [payment], header)]} onClose={() => setOpen(false)} />}
  </>;
}
