"use client";

import Link from "next/link";
import { useCallback, useRef, useState, type ReactNode } from "react";
import type { DiningLayoutV1 } from "@super-restaurant/shared-types";
import { DiningZone } from "./dining-zone";

interface ZoneState { readonly pending: number; readonly saving: boolean }
interface ZoneController { readonly save: () => void; readonly cancel: () => void }

const headerButtonBase = "inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-xl border px-4 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60";
const headerSecondary = `${headerButtonBase} border-border bg-surface text-text shadow-sm hover:bg-bg`;
const headerPrimary = `${headerButtonBase} border-[oklch(36%_0.075_205)] bg-[oklch(38%_0.08_205)] text-white shadow-sm hover:bg-[oklch(33%_0.08_205)]`;

function ArrowLeftIcon(): ReactNode {
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5M11 6l-6 6 6 6" /></svg>;
}

function AlertCircleIcon(): ReactNode {
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 8v4M12 16h.01" /></svg>;
}

function SaveIcon(): ReactNode {
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z" /><path d="M7 3v6h9V3M7 21v-7h10v7" /></svg>;
}

export function DiningEditor({ layout, restaurantName, branchName, canManage }: {
  readonly layout: DiningLayoutV1;
  readonly restaurantName: string;
  readonly branchName: string;
  readonly canManage: boolean;
}): ReactNode {
  const [zoneStates, setZoneStates] = useState<Readonly<Record<string, ZoneState>>>({});
  const controllers = useRef<Record<string, ZoneController>>({});
  const handleState = useCallback((zoneId: string, state: ZoneState) => {
    setZoneStates((current) => {
      const previous = current[zoneId];
      if (previous?.pending === state.pending && previous?.saving === state.saving) return current;
      return { ...current, [zoneId]: state };
    });
  }, []);
  const handleRegister = useCallback((zoneId: string, controller: ZoneController) => {
    controllers.current[zoneId] = controller;
  }, []);
  const pendingTotal = layout.zones.reduce((total, zone) => total + (zoneStates[zone.zoneId]?.pending ?? 0), 0);
  const saving = layout.zones.some((zone) => zoneStates[zone.zoneId]?.saving === true);
  function saveAll(): void {
    for (const zone of layout.zones) {
      if ((zoneStates[zone.zoneId]?.pending ?? 0) > 0) controllers.current[zone.zoneId]?.save();
    }
  }
  function cancelAll(): void {
    for (const zone of layout.zones) {
      if ((zoneStates[zone.zoneId]?.pending ?? 0) > 0) controllers.current[zone.zoneId]?.cancel();
    }
  }
  return <div className="flex min-w-0 flex-1 flex-col gap-4 p-4 sm:p-5 lg:p-6">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <Link href="/app/tables" prefetch className={`${headerSecondary} link-text`}><ArrowLeftIcon />Volver a mesas</Link>
        <span aria-hidden="true" className="hidden h-10 w-px bg-border lg:block" />
        <div className="min-w-0">
          <h1 className="font-heading text-2xl font-bold leading-tight text-text">Editar plano</h1>
          <p className="break-words text-sm text-text-muted">{restaurantName} · {branchName}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {pendingTotal > 0 && <span role="status" aria-live="polite" className="inline-flex min-h-11 items-center gap-2 rounded-full bg-[oklch(94%_0.05_85)] px-4 text-sm font-semibold text-[oklch(42%_0.11_70)]"><AlertCircleIcon />{pendingTotal} {pendingTotal === 1 ? "mesa movida" : "mesas movidas"} sin guardar</span>}
        <button type="button" className={headerSecondary} disabled={saving || pendingTotal === 0} onClick={cancelAll}>Cancelar</button>
        <button type="button" className={headerPrimary} disabled={saving || pendingTotal === 0} onClick={saveAll}><SaveIcon />{saving ? "Guardando…" : "Guardar plano"}</button>
      </div>
    </header>
    {layout.zones.length === 0
      ? <section className="flex flex-1 items-center justify-center rounded-2xl border border-border bg-surface p-8 text-center">
        <div className="max-w-sm">
          <h2 className="font-heading text-lg font-bold text-text">Aún no hay zonas</h2>
          <p className="mt-2 text-sm text-text-muted">Crea primero una zona del restaurante para poder agregar y acomodar mesas.</p>
        </div>
      </section>
      : layout.zones.map((zone) => <DiningZone key={zone.zoneId} zone={zone} canManage={canManage} onStateChange={handleState} onRegister={handleRegister} />)}
  </div>;
}
