"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

import type { BranchScope } from "@super-restaurant/shared-types";

import { useSyncStatus } from "../../components/use-sync-status";
import { isUnderPath, resolveBackTarget, SETTINGS_PATH, SETTINGS_SECTION_PATHS, type BackTarget } from "../../lib/back-target";
import { needsConnectionAttention } from "../../lib/sync-ui";
import { NAV_COLLAPSED_VALUE, NAV_EXPANDED_VALUE, NAV_PREFERENCE_COOKIE } from "../../lib/nav-preference";
import { hasUnsavedChanges } from "../../lib/unsaved-changes";
import { useNavigationTrail } from "./navigation-trail";
import { uiButton } from "../../lib/ui-classes";

const links = [
  { href: "/app/tables", label: "Mesas", icon: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M8 4v16M16 4v16M3 10h18" /></> },
  { href: "/app/menu", label: "Menú", icon: <><path d="M4 5h16M4 12h16M4 19h10" /><circle cx="18" cy="19" r="2" /></> },
  { href: "/app/inventario", label: "Inventario", icon: <><path d="M3 8l9-5 9 5-9 5-9-5Z" /><path d="M3 8v8l9 5 9-5V8" /><path d="M12 13v8" /></> },
  { href: "/app/caja", label: "Caja", icon: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M7 9h10M7 13h3M14 13h3" /></> },
  { href: "/app/orders", label: "Órdenes", icon: <><path d="M6 3h9l3 3v15H6z" /><path d="M9 8h6M9 12h6M9 16h4" /></> },
  { href: "/app/deliveries", label: "Entregas", icon: <><path d="M3 8h11v10H3zM14 11h4l3 4v3h-7z" /><circle cx="7" cy="19" r="2" /><circle cx="18" cy="19" r="2" /></> },
  { href: "/app/customers", label: "Clientes", icon: <><circle cx="9" cy="8" r="3" /><path d="M3 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6M19 21v-3a6 6 0 0 0-3-5" /></> },
  { href: "/app/capture", label: "Captura telefónica", icon: <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.5 2.1L8 10a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.7 2Z" /> },
  { href: "/app/delivery-zones", label: "Zonas de entrega", icon: <><path d="M12 21s7-6.2 7-11a7 7 0 0 0-14 0c0 4.8 7 11 7 11Z" /><circle cx="12" cy="10" r="2.5" /></> },
  { href: "/app/reports/dashboard", label: "Tablero", icon: <><rect x="3" y="3" width="7" height="9" rx="1" /><rect x="14" y="3" width="7" height="5" rx="1" /><rect x="14" y="12" width="7" height="9" rx="1" /><rect x="3" y="16" width="7" height="5" rx="1" /></> },
  { href: "/app/reports/day", label: "Resumen del día", icon: <><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></> },
  { href: SETTINGS_PATH, label: "Configuración", icon: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" /></> },
] as const;

/** Visible label under (narrow) or beside (wide) the icon; the full name stays in title/aria-label. */
const SHORT_LABELS: Readonly<Record<string, string>> = {
  "/app/capture": "Captura", "/app/delivery-zones": "Zonas", "/app/reports/day": "Resumen", [SETTINGS_PATH]: "Ajustes",
};

/** Hottest operational routes for the mobile bottom bar; everything else lives behind «Más». */
const MOBILE_PRIMARY: readonly string[] = ["/app/tables", "/app/capture", "/app/orders", "/app/caja"];

/** Tiempo sin uso antes de colapsar la barra lateral de escritorio. */
const AUTO_COLLAPSE_DELAY_MS = 1500;

function NavIcon({ children }: { readonly children: ReactNode }): ReactNode {
  return <svg aria-hidden="true" className="shrink-0" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{children}</svg>;
}

/** Dot over an icon; the accessible text travels with the control that shows it. */
function AttentionDot({ className }: { readonly className: string }): ReactNode {
  return <span aria-hidden="true" data-connection-attention className={`absolute h-2.5 w-2.5 rounded-full bg-error ring-2 ring-nav ${className}`} />;
}

const BACK_ICON = <path d="M19 12H5M11 6l-6 6 6 6" />;

export function AppNav({ canReadReports, defaultExpanded, syncScope, initialServerReachable }: {
  readonly canReadReports: boolean;
  readonly defaultExpanded: boolean;
  readonly syncScope?: BranchScope | undefined;
  readonly initialServerReachable: boolean | null;
}): ReactNode {
  const pathname = usePathname();
  const router = useRouter();
  const [moreOpen, setMoreOpen] = useState(false);
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [hovered, setHovered] = useState(false);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const [pendingNav, setPendingNav] = useState<{ readonly run: () => void }>();
  const stayRef = useRef<HTMLButtonElement>(null);
  const buttonClass = uiButton();
  const { trail, markResetNavigation, collapseTrailToCurrent, navigateToTrailEntry } = useNavigationTrail();
  // Two arrows, one per layout (CSS picks which shows): Configuración goes back differently in each.
  const narrowBack = resolveBackTarget(pathname, trail, "narrow");
  const wideBack = resolveBackTarget(pathname, trail, "wide");
  const backLabel = (target: BackTarget): string => `Volver a ${target.entry.label}`;
  // The only probe of the shell: desktop and mobile navigation share it.
  const needsAttention = needsConnectionAttention(useSyncStatus({ scope: syncScope, initialServerReachable, initialConfirmedAt: null }));
  const goBack = (backTarget: BackTarget): void => {
    const run = (): void => navigateToTrailEntry(backTarget.entry, backTarget.index);
    setMoreOpen(false);
    if (hasUnsavedChanges()) setPendingNav({ run });
    else run();
  };
  const guardNavigation = (event: React.MouseEvent<HTMLAnchorElement>, href: string): void => {
    if (href === pathname && href !== "/app/capture") {
      collapseTrailToCurrent();
      return;
    }
    if (!hasUnsavedChanges()) {
      markResetNavigation();
      if (href === "/app/capture" && pathname === href) { event.preventDefault(); window.location.assign(href); }
      return;
    }
    event.preventDefault();
    setMoreOpen(false);
    setPendingNav({ run: () => {
      markResetNavigation();
      if (href === "/app/capture" && pathname === href) window.location.assign(href);
      else router.push(href);
    } });
  };
  const visibleLinks = links.filter((link) => canReadReports || (link.href !== "/app/reports/day" && link.href !== "/app/reports/dashboard"));
  const mobilePrimary = MOBILE_PRIMARY.flatMap((href) => visibleLinks.filter((link) => link.href === href));
  const mobileMore = visibleLinks.filter((link) => !MOBILE_PRIMARY.includes(link.href));
  const settingsLink = links.find((link) => link.href === SETTINGS_PATH);
  const isActive = (href: string): boolean => isUnderPath(pathname, href)
    || (href === SETTINGS_PATH && SETTINGS_SECTION_PATHS.some((path) => isUnderPath(pathname, path)));
  const hasAttention = (href: string): boolean => href === SETTINGS_PATH && needsAttention;
  const linkName = (link: { readonly href: string; readonly label: string }): string =>
    hasAttention(link.href) ? `${link.label}: la conexión requiere atención` : link.label;
  const moreActive = mobileMore.some((link) => isActive(link.href));

  const applyExpanded = (next: boolean): void => {
    setExpanded(next);
    document.cookie = `${NAV_PREFERENCE_COOKIE}=${next ? NAV_EXPANDED_VALUE : NAV_COLLAPSED_VALUE}; Path=/; Max-Age=31536000; SameSite=Lax`;
  };
  const toggleExpanded = (): void => { applyExpanded(!expanded); };
  const toggleLabel = expanded ? "Colapsar barra lateral" : "Expandir barra lateral";

  useEffect(() => {
    if (!expanded || hovered || keyboardFocus) return undefined;
    const timer = window.setTimeout(() => { applyExpanded(false); }, AUTO_COLLAPSE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [expanded, hovered, keyboardFocus]);
  useEffect(() => { setMoreOpen(false); }, [pathname]);
  useEffect(() => {
    if (!moreOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => { if (event.key === "Escape") setMoreOpen(false); };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [moreOpen]);
  useEffect(() => { setPendingNav(undefined); }, [pathname]);
  useEffect(() => {
    if (pendingNav === undefined) return undefined;
    stayRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent): void => { if (event.key === "Escape") { event.preventDefault(); setPendingNav(undefined); } };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pendingNav]);

  const sidebarLink = (link: (typeof links)[number]): ReactNode => {
    const active = isActive(link.href);
    const shortLabel = SHORT_LABELS[link.href] ?? link.label;
    return (
      <Link key={link.href} href={link.href} prefetch title={linkName(link)} aria-label={linkName(link)} aria-current={active ? "page" : undefined}
        onClick={(event) => guardNavigation(event, link.href)}
        className={`nav-link relative flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${expanded ? "lg:flex-row lg:justify-start lg:gap-3 lg:px-3" : ""} ${active ? "bg-white/15 font-semibold" : "hover:bg-white/10"}`}>
        {active && <span aria-hidden="true" className="absolute inset-y-2 left-0 w-1 rounded-r bg-white" />}
        <span className="relative flex"><NavIcon>{link.icon}</NavIcon>{hasAttention(link.href) && <AttentionDot className="-right-1 -top-1" />}</span>
        {link.href === SETTINGS_PATH
          // «Configuración» does not fit the narrow column; the expanded bar shows it in full.
          ? <><span className="max-w-full truncate text-[10px] font-medium leading-tight lg:hidden">{shortLabel}</span>
            {expanded && <span className="hidden truncate text-sm font-medium leading-tight lg:inline">{link.label}</span>}</>
          : <span className={`max-w-full truncate text-[10px] font-medium leading-tight ${expanded ? "lg:text-sm" : "lg:hidden"}`}>{shortLabel}</span>}
      </Link>
    );
  };

  return (
    <>
      {narrowBack !== undefined && (
        <div className="px-3 pt-2 sm:hidden">
          <button type="button" onClick={() => goBack(narrowBack)} aria-label={backLabel(narrowBack)} title={backLabel(narrowBack)}
            className="inline-flex min-h-11 min-w-11 items-center gap-2 rounded-xl px-2 text-sm font-medium text-text hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            <NavIcon>{BACK_ICON}</NavIcon>
            <span>Atrás</span>
          </button>
        </div>
      )}
      <nav id="app-sidebar" aria-label="Navegación principal"
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onFocus={(event) => { if (event.target instanceof Element && event.target.matches(":focus-visible")) setKeyboardFocus(true); }}
        onBlur={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setKeyboardFocus(false); }}
        className={`hidden w-[76px] shrink-0 flex-col items-stretch gap-2 bg-nav px-2 py-4 sm:flex sm:sticky sm:top-0 sm:h-[100dvh] sm:self-start sm:overflow-x-hidden sm:overflow-y-auto sm:[scrollbar-width:thin] ${expanded ? "lg:w-56" : ""}`}>
        <button type="button" onClick={toggleExpanded} aria-expanded={expanded} aria-controls="app-sidebar" aria-label={toggleLabel} title={toggleLabel}
          className={`hidden min-h-11 min-w-11 shrink-0 items-center justify-center gap-3 rounded-xl text-white/70 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white lg:flex ${expanded ? "lg:justify-start lg:px-3" : ""}`}>
          <NavIcon><rect x="3" y="4" width="18" height="16" rx="2" /><path d={expanded ? "M9 4v16M16 9l-3 3 3 3" : "M9 4v16M13 9l3 3-3 3"} /></NavIcon>
          {expanded && <span className="text-sm font-medium">Colapsar</span>}
        </button>
        {wideBack !== undefined && (
          <button type="button" onClick={() => goBack(wideBack)} aria-label={backLabel(wideBack)} title={backLabel(wideBack)}
            className={`flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-3 rounded-xl text-white/70 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${expanded ? "lg:justify-start lg:px-3" : ""}`}>
            <NavIcon>{BACK_ICON}</NavIcon>
            {expanded && <span className="hidden text-sm font-medium lg:inline">Atrás</span>}
          </button>
        )}
        {[
          { label: "Operación", hrefs: ["/app/tables", "/app/caja", "/app/orders", "/app/deliveries", "/app/customers", "/app/capture"] },
          { label: "Catálogo", hrefs: ["/app/menu", "/app/inventario", "/app/delivery-zones"] },
          { label: "Gestión", hrefs: ["/app/reports/dashboard", "/app/reports/day"] },
        ].map((group) => {
          const groupLinks = group.hrefs.flatMap((href) => visibleLinks.filter((link) => link.href === href));
          if (groupLinks.length === 0) return null;
          return <div key={group.label} className={expanded ? undefined : "lg:border-t lg:border-white/10 lg:pt-2"}>
            {expanded && <div className="hidden px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-white/60 lg:block">{group.label}</div>}
            {groupLinks.map(sidebarLink)}
          </div>;
        })}
        {settingsLink !== undefined && <div className="mt-auto border-t border-white/10 pt-2">{sidebarLink(settingsLink)}</div>}
      </nav>

      <nav aria-label="Navegación principal" className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-nav pb-[env(safe-area-inset-bottom)] sm:hidden">
        {mobileMore.length > 0 && moreOpen && (
          <div id="mobile-more-menu" className="absolute inset-x-2 bottom-full mb-2 max-h-[60dvh] overflow-y-auto rounded-2xl border border-white/10 bg-nav p-2 shadow-2xl">
            <div className="mb-1 flex items-center justify-between gap-2 pl-2">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-white/60">Más secciones</span>
              <button type="button" onClick={() => setMoreOpen(false)} aria-label="Cerrar menú de secciones"
                className="flex min-h-11 min-w-11 items-center justify-center rounded-xl text-white/70 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
                <NavIcon><path d="M6 6l12 12M18 6L6 18" /></NavIcon>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1">
              {mobileMore.map((link) => {
                const active = isActive(link.href);
                return (
                  <Link key={link.href} href={link.href} prefetch title={linkName(link)} aria-label={linkName(link)} aria-current={active ? "page" : undefined}
                    onClick={(event) => { guardNavigation(event, link.href); setMoreOpen(false); }}
                    className={`flex min-h-11 items-center gap-2 rounded-xl px-3 py-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${active ? "bg-white/15 font-semibold text-white" : "text-white/75 hover:bg-white/10"}`}>
                    <span className="relative flex"><NavIcon>{link.icon}</NavIcon>{hasAttention(link.href) && <AttentionDot className="-right-1 -top-1" />}</span>
                    <span className="min-w-0 truncate text-[13px] font-medium">{link.href === SETTINGS_PATH ? link.label : SHORT_LABELS[link.href] ?? link.label}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        )}
        <div className="flex items-stretch">
          {mobilePrimary.map((link) => {
            const active = isActive(link.href);
            return (
              <Link key={link.href} href={link.href} prefetch title={link.label} aria-label={link.label} aria-current={active ? "page" : undefined}
                onClick={(event) => guardNavigation(event, link.href)}
                className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white ${active ? "font-semibold text-white" : "text-white/70 hover:bg-white/10"}`}>
                <NavIcon>{link.icon}</NavIcon>
                <span className="max-w-full truncate text-[10px] font-medium leading-tight">{SHORT_LABELS[link.href] ?? link.label}</span>
              </Link>
            );
          })}
          {mobileMore.length > 0 && (
            <button type="button" onClick={() => setMoreOpen((open) => !open)} aria-expanded={moreOpen} aria-controls="mobile-more-menu" aria-current={moreActive ? "page" : undefined} title="Más secciones"
              className={`relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white ${moreActive || moreOpen ? "font-semibold text-white" : "text-white/70 hover:bg-white/10"}`}>
              <NavIcon><circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none" /></NavIcon>
              <span className="text-[10px] font-medium leading-tight">Más</span>
              {needsAttention && <><AttentionDot className="right-[calc(50%-1rem)] top-2" /><span className="sr-only">: la conexión requiere atención en Configuración</span></>}
            </button>
          )}
        </div>
      </nav>
      {pendingNav !== undefined && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-[oklch(10%_0.02_250_/_.45)] sm:items-center"
          role="dialog" aria-modal="true" aria-labelledby="nav-unsaved-title"
          onClick={(event) => { if (event.target === event.currentTarget) setPendingNav(undefined); }}>
          <div className="grid w-full max-w-md gap-3 rounded-t-2xl bg-surface p-4 sm:rounded-2xl">
            <h2 id="nav-unsaved-title" className="font-heading text-lg font-semibold">Hay cambios sin guardar</h2>
            <p className="text-sm text-text-muted">Si sales de esta página ahora, se perderán los cambios que no has guardado.</p>
            <div className="flex justify-end gap-2">
              <button ref={stayRef} type="button" className={buttonClass} onClick={() => setPendingNav(undefined)}>Quedarme</button>
              <button type="button" className={buttonClass} onClick={() => {
                const { run } = pendingNav;
                setPendingNav(undefined);
                run();
              }}>Salir</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
