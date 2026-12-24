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
  readonly table: string | undefined;
  readonly setTable: (table: string | undefined) => void;
  readonly chooserOpen: boolean;
  readonly setChooserOpen: (open: boolean) => void;
  readonly statusSlot: HTMLElement | null;
  readonly setStatusSlot: (slot: HTMLElement | null) => void;
  readonly actionsSlot: HTMLElement | null;
  readonly setActionsSlot: (slot: HTMLElement | null) => void;
}

const CaptureOriginContext = createContext<CaptureOriginContextValue>({
  origin: "phone",
  setOrigin: () => undefined,
  customer: undefined,
  setCustomer: () => undefined,
  table: undefined,
  setTable: () => undefined,
  chooserOpen: false,
  setChooserOpen: () => undefined,
  statusSlot: null,
  setStatusSlot: () => undefined,
  actionsSlot: null,
  setActionsSlot: () => undefined,
});

/** Shares the chosen capture origin, selected customer, selected table and origin-chooser modal state with the page header. */
export function CaptureOriginProvider({ children, initialChooserOpen = true }: {
  readonly children: ReactNode;
  readonly initialChooserOpen?: boolean;
}): ReactNode {
  const [origin, setOrigin] = useState<CaptureSourceChannelV1>("phone");
  const [customer, setCustomer] = useState<CaptureHeaderCustomer>();
  const [table, setTable] = useState<string>();
  const [chooserOpen, setChooserOpen] = useState(initialChooserOpen);
  const [statusSlot, setStatusSlot] = useState<HTMLElement | null>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null);
  const value = useMemo(() => ({ actionsSlot, chooserOpen, customer, origin, setActionsSlot, setChooserOpen, setCustomer, setOrigin, setStatusSlot, setTable, statusSlot, table }),
    [actionsSlot, chooserOpen, customer, origin, statusSlot, table]);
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

function SwapIcon(): ReactNode {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4" /></svg>;
}

function originTileTone(origin: CaptureSourceChannelV1): string {
  if (origin === "phone") return "bg-[oklch(93%_0.025_205)] text-[oklch(38%_0.08_205)]";
  if (origin === "counter") return "bg-[oklch(93%_0.04_155)] text-[oklch(36%_0.09_155)]";
  if (origin === "table") return "bg-[oklch(94%_0.045_90)] text-[oklch(42%_0.09_80)]";
  return "bg-accent-soft text-accent";
}

/** Page header whose tile and pill follow the origin and whose title shows the selected customer. */
export function CaptureHeader({ restaurantName, branchName }: {
  readonly restaurantName: string;
  readonly branchName: string;
}): ReactNode {
  const { origin, customer, table, chooserOpen, setChooserOpen, setStatusSlot, setActionsSlot } = useCaptureOrigin();
  if (chooserOpen) return null;
  return <header className="flex min-w-0 flex-wrap items-start justify-between gap-3">
    <div className="flex min-w-0 items-start gap-3 sm:gap-4">
      <span aria-hidden="true" className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl ${originTileTone(origin)}`}>
        <CaptureOriginIcon channel={origin} size={34} />
      </span>
      <div className="min-w-0">
        <h1 className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 break-words font-heading text-2xl font-bold leading-tight text-text sm:text-[30px]">
          <span>Nueva captura ·</span>
          {customer === undefined ? <span>{restaurantName}</span> : <>
            <span className="break-words">{customer.name}</span>
            <span className="break-all font-sans text-sm font-normal text-text sm:text-base">{customer.phone}</span>
            {customer.phoneLabel !== undefined && <span className="rounded bg-accent px-1.5 py-0.5 font-sans text-[11px] font-semibold text-white">{customer.phoneLabel}</span>}
          </>}
        </h1>
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <p className="break-words text-sm text-text-muted">{branchName} · Conexión requerida · El borrador aún no es una orden.</p>
          <div ref={setStatusSlot} className="min-w-0 empty:hidden" />
        </div>
      </div>
    </div>
    <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        <span className="inline-flex min-h-11 items-center rounded-full bg-[oklch(92%_0.03_205)] px-4 text-sm font-semibold text-[oklch(35%_0.075_205)]">{captureOriginTileLabel(origin)}{origin === "table" && table !== undefined && table !== "" ? ` · ${table}` : ""}</span>
        <button type="button" onClick={() => setChooserOpen(true)}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-surface px-4 text-sm font-semibold text-text shadow-sm transition-colors hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
          <SwapIcon />Cambiar origen
        </button>
      </div>
      <div ref={setActionsSlot} className="flex flex-wrap items-center gap-3 empty:hidden" />
    </div>
  </header>;
}
