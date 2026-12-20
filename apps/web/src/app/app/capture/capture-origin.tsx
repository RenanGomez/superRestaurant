"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type { CaptureSourceChannelV1 } from "@super-restaurant/shared-types";

export interface CaptureHeaderCustomer {
  readonly name: string;
  readonly phone: string;
  readonly phoneLabel?: string | undefined;
}

interface CaptureOriginContextValue {
  readonly origin: CaptureSourceChannelV1;
  readonly setOrigin: (origin: CaptureSourceChannelV1) => void;
  readonly customer: CaptureHeaderCustomer | undefined;
  readonly setCustomer: (customer: CaptureHeaderCustomer | undefined) => void;
  readonly chooserOpen: boolean;
  readonly setChooserOpen: (open: boolean) => void;
}

const CaptureOriginContext = createContext<CaptureOriginContextValue>({
  origin: "phone",
  setOrigin: () => undefined,
  customer: undefined,
  setCustomer: () => undefined,
  chooserOpen: false,
  setChooserOpen: () => undefined,
});

/** Shares the chosen capture origin, selected customer and origin-chooser modal state with the page header. */
export function CaptureOriginProvider({ children, initialChooserOpen = true }: {
  readonly children: ReactNode;
  readonly initialChooserOpen?: boolean;
}): ReactNode {
  const [origin, setOrigin] = useState<CaptureSourceChannelV1>("phone");
  const [customer, setCustomer] = useState<CaptureHeaderCustomer>();
  const [chooserOpen, setChooserOpen] = useState(initialChooserOpen);
  const value = useMemo(() => ({ chooserOpen, customer, origin, setChooserOpen, setCustomer, setOrigin }),
    [chooserOpen, customer, origin]);
  return <CaptureOriginContext.Provider value={value}>{children}</CaptureOriginContext.Provider>;
}

export function useCaptureOrigin(): CaptureOriginContextValue {
  return useContext(CaptureOriginContext);
}

/** Lower-case label used by the capture header, e.g. «Captura telefónica». */
export function captureOriginTitleLabel(value: CaptureSourceChannelV1): string {
  return {
    phone: "telefónica",
    whatsapp_manual: "WhatsApp",
    counter: "mostrador",
    table: "mesa",
    self_service: "autoservicio",
    integration: "integración",
  }[value];
}

/** Title-case label shown under the origin icon in the capture header tile. */
export function captureOriginTileLabel(value: CaptureSourceChannelV1): string {
  return {
    phone: "Telefónica",
    whatsapp_manual: "WhatsApp",
    counter: "Mostrador",
    table: "Mesa",
    self_service: "Autoservicio",
    integration: "Integración",
  }[value];
}

export function CaptureOriginIcon({ channel, size = 24 }: {
  readonly channel: CaptureSourceChannelV1;
  readonly size?: number;
}): ReactNode {
  const common = {
    "aria-hidden": true, width: size, height: size, viewBox: "0 0 24 24", fill: "none",
    stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const,
  };
  if (channel === "counter") {
    return <svg {...common}><path d="M3 9.5 5 4h14l2 5.5" /><path d="M4 9.5V20h16V9.5" /><path d="M8 20v-5h8v5" /><path d="M7 4v5.5M12 4v5.5M17 4v5.5" /></svg>;
  }
  if (channel === "table") {
    return <svg {...common}><circle cx="12" cy="11" r="4" /><path d="M12 15v5M6 20v-4M18 20v-4M4 9a2 2 0 0 1 2-2M20 9a2 2 0 0 0-2-2M4 13a2 2 0 0 0 2 2M20 13a2 2 0 0 1-2 2" /></svg>;
  }
  return <svg {...common}><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.5 2.1L8 10a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.7 2Z" /></svg>;
}

/** Page header whose eyebrow follows the origin and whose title shows the selected customer. */
export function CaptureHeader({ restaurantName, branchName }: {
  readonly restaurantName: string;
  readonly branchName: string;
}): ReactNode {
  const { origin, customer, chooserOpen } = useCaptureOrigin();
  if (chooserOpen) return null;
  return <header className="flex min-w-0 items-start gap-3">
    <span aria-hidden="true" className="flex min-h-[72px] w-16 shrink-0 flex-col items-center justify-center gap-1.5 rounded-xl border border-border bg-surface px-1.5 py-2 text-center text-[10px] font-medium leading-tight text-text-muted sm:w-20 sm:text-xs">
      <CaptureOriginIcon channel={origin} size={26} />
      <span className="break-words">{captureOriginTileLabel(origin)}</span>
    </span>
    <div className="min-w-0 flex-1">
      <p className="text-xs font-semibold uppercase tracking-widest text-accent">Captura {captureOriginTitleLabel(origin)}</p>
      <h1 className="flex flex-wrap items-baseline gap-x-2 gap-y-1 break-words font-heading text-2xl font-bold">
        <span>Nueva captura ·</span>
        {customer === undefined ? <span>{restaurantName}</span> : <>
          <span className="break-words">{customer.name}</span>
          <span className="break-all font-sans text-sm font-normal text-text sm:text-base">{customer.phone}</span>
          {customer.phoneLabel !== undefined && <span className="rounded bg-accent px-1.5 py-0.5 font-sans text-[11px] font-semibold text-white">{customer.phoneLabel}</span>}
        </>}
      </h1>
      <p className="mt-1 break-words text-sm text-text-muted">{branchName} · conexión requerida · el borrador aún no es una orden</p>
    </div>
  </header>;
}
