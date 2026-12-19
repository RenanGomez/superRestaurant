"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type { CaptureSourceChannelV1 } from "@super-restaurant/shared-types";

interface CaptureOriginContextValue {
  readonly origin: CaptureSourceChannelV1;
  readonly setOrigin: (origin: CaptureSourceChannelV1) => void;
}

const CaptureOriginContext = createContext<CaptureOriginContextValue>({
  origin: "phone",
  setOrigin: () => undefined,
});

/** Shares the chosen capture origin between the workspace and its page header. */
export function CaptureOriginProvider({ children }: { readonly children: ReactNode }): ReactNode {
  const [origin, setOrigin] = useState<CaptureSourceChannelV1>("phone");
  const value = useMemo(() => ({ origin, setOrigin }), [origin]);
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

/** Page header whose eyebrow follows the origin picked in the capture workspace. */
export function CaptureHeader({ restaurantName, branchName }: {
  readonly restaurantName: string;
  readonly branchName: string;
}): ReactNode {
  const { origin } = useCaptureOrigin();
  return <header className="min-w-0">
    <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-accent">
      <CaptureOriginIcon channel={origin} size={16} />
      <span>Captura {captureOriginTitleLabel(origin)}</span>
    </p>
    <h1 className="break-words font-heading text-2xl font-bold">Nueva captura · {restaurantName}</h1>
    <p className="mt-1 break-words text-sm text-text-muted">{branchName} · conexión requerida · el borrador aún no es una orden</p>
  </header>;
}
