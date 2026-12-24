"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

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
  { href: "/app/sync", label: "Sincronización", icon: <><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" /><path d="M16 16h5v5" /></> },
  { href: "/app/system-admin/restaurants", label: "Administración del sistema", icon: <text x="4" y="19" stroke="none" fill="currentColor" fontSize="20">⚙</text> },
] as const;

/** Visible label under (narrow) or beside (wide) the icon; the full name stays in title/aria-label. */
const SHORT_LABELS: Readonly<Record<string, string>> = {
  "/app/capture": "Captura", "/app/delivery-zones": "Zonas", "/app/reports/day": "Resumen", "/app/sync": "Conexión", "/app/system-admin/restaurants": "Sistema",
};

/** Hottest operational routes for the mobile bottom bar; everything else lives behind «Más». */
const MOBILE_PRIMARY: readonly string[] = ["/app/tables", "/app/capture", "/app/orders", "/app/caja"];

/** Tiempo sin uso antes de colapsar la barra lateral de escritorio. */
const AUTO_COLLAPSE_DELAY_MS = 1500;

function NavIcon({ children }: { readonly children: ReactNode }): ReactNode {
  return <svg aria-hidden="true" className="shrink-0" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{children}</svg>;
}

export function AppNav({ canAccessSystemAdmin, canReadReports, defaultExpanded }: { readonly canAccessSystemAdmin: boolean; readonly canReadReports: boolean; readonly defaultExpanded: boolean; readonly branchName?: string | undefined }): ReactNode {
  const pathname = usePathname();
  const router = useRouter();
  const [moreOpen, setMoreOpen] = useState(false);
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [hovered, setHovered] = useState(false);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const [pendingHref, setPendingHref] = useState<string>();
  const stayRef = useRef<HTMLButtonElement>(null);
  const buttonClass = uiButton();
  const { markResetNavigation, collapseTrailToCurrent } = useNavigationTrail();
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
    setPendingHref(href);
  };
  const visibleLinks = links.filter((link) => (canAccessSystemAdmin || link.href !== "/app/system-admin/restaurants") && (canReadReports || (link.href !== "/app/reports/day" && link.href !== "/app/reports/dashboard")));
  const mobilePrimary = MOBILE_PRIMARY.flatMap((href) => visibleLinks.filter((link) => link.href === href));
  const mobileMore = visibleLinks.filter((link) => !MOBILE_PRIMARY.includes(link.href));
  const isActive = (href: string): boolean => pathname === href || pathname.startsWith(`${href}/`);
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
  useEffect(() => { setPendingHref(undefined); }, [pathname]);
  useEffect(() => {
    if (pendingHref === undefined) return undefined;
    stayRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent): void => { if (event.key === "Escape") { event.preventDefault(); setPendingHref(undefined); } };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pendingHref]);

  return (
    <>
      <nav id="app-sidebar" aria-label="Navegación principal"
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onFocus={(event) => { if (event.target instanceof Element && event.target.matches(":focus-visible")) setKeyboardFocus(true); }}
        onBlur={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setKeyboardFocus(false); }}
        className={`hidden w-[76px] shrink-0 flex-col items-stretch gap-2 bg-nav px-2 py-4 sm:flex lg:sticky lg:top-0 lg:h-[100dvh] lg:self-start lg:overflow-x-hidden lg:overflow-y-auto lg:[scrollbar-width:thin] ${expanded ? "lg:w-56" : ""}`}>
        <button type="button" onClick={toggleExpanded} aria-expanded={expanded} aria-controls="app-sidebar" aria-label={toggleLabel} title={toggleLabel}
          className={`hidden min-h-11 min-w-11 shrink-0 items-center justify-center gap-3 rounded-xl text-white/70 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white lg:flex ${expanded ? "lg:justify-start lg:px-3" : ""}`}>
          <NavIcon><rect x="3" y="4" width="18" height="16" rx="2" /><path d={expanded ? "M9 4v16M16 9l-3 3 3 3" : "M9 4v16M13 9l3 3-3 3"} /></NavIcon>
          {expanded && <span className="text-sm font-medium">Colapsar</span>}
        </button>
        {[
          { label: "Operación", hrefs: ["/app/tables", "/app/caja", "/app/orders", "/app/deliveries", "/app/customers", "/app/capture"] },
          { label: "Catálogo", hrefs: ["/app/menu", "/app/inventario", "/app/delivery-zones"] },
          { label: "Gestión", hrefs: ["/app/reports/dashboard", "/app/reports/day", "/app/sync", "/app/system-admin/restaurants"] },
        ].map((group) => {
          const groupLinks = group.hrefs.flatMap((href) => visibleLinks.filter((link) => link.href === href));
          if (groupLinks.length === 0) return null;
          return <div key={group.label} className={expanded ? undefined : "lg:border-t lg:border-white/10 lg:pt-2"}>
            {expanded && <div className="hidden px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-white/60 lg:block">{group.label}</div>}
            {groupLinks.map((link) => {
          const active = isActive(link.href);
          return (
            <Link key={link.href} href={link.href} prefetch title={link.label} aria-label={link.label} aria-current={active ? "page" : undefined}
              onClick={(event) => guardNavigation(event, link.href)}
              className={`nav-link relative flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${expanded ? "lg:flex-row lg:justify-start lg:gap-3 lg:px-3" : ""} ${active ? "bg-white/15 font-semibold" : "hover:bg-white/10"}`}>
              {active && <span aria-hidden="true" className="absolute inset-y-2 left-0 w-1 rounded-r bg-white" />}
              <NavIcon>{link.icon}</NavIcon>
              <span className={`max-w-full truncate text-[10px] font-medium leading-tight ${expanded ? "lg:text-sm" : "lg:hidden"}`}>{SHORT_LABELS[link.href] ?? link.label}</span>
            </Link>
          );
            })}
          </div>;
        })}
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
                  <Link key={link.href} href={link.href} prefetch title={link.label} aria-label={link.label} aria-current={active ? "page" : undefined}
                    onClick={(event) => { guardNavigation(event, link.href); setMoreOpen(false); }}
                    className={`flex min-h-11 items-center gap-2 rounded-xl px-3 py-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${active ? "bg-white/15 font-semibold text-white" : "text-white/75 hover:bg-white/10"}`}>
                    <NavIcon>{link.icon}</NavIcon>
                    <span className="min-w-0 truncate text-[13px] font-medium">{SHORT_LABELS[link.href] ?? link.label}</span>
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
              className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white ${moreActive || moreOpen ? "font-semibold text-white" : "text-white/70 hover:bg-white/10"}`}>
              <NavIcon><circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none" /></NavIcon>
              <span className="text-[10px] font-medium leading-tight">Más</span>
            </button>
          )}
        </div>
      </nav>
      {pendingHref !== undefined && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-[oklch(10%_0.02_250_/_.45)] sm:items-center"
          role="dialog" aria-modal="true" aria-labelledby="nav-unsaved-title"
          onClick={(event) => { if (event.target === event.currentTarget) setPendingHref(undefined); }}>
          <div className="grid w-full max-w-md gap-3 rounded-t-2xl bg-surface p-4 sm:rounded-2xl">
            <h2 id="nav-unsaved-title" className="font-heading text-lg font-semibold">Hay cambios sin guardar</h2>
            <p className="text-sm text-text-muted">Si sales de esta página ahora, se perderán los cambios que no has guardado.</p>
            <div className="flex justify-end gap-2">
              <button ref={stayRef} type="button" className={buttonClass} onClick={() => setPendingHref(undefined)}>Quedarme</button>
              <button type="button" className={buttonClass} onClick={() => {
                const href = pendingHref;
                setPendingHref(undefined);
                if (href !== undefined) {
                  markResetNavigation();
                  if (href === "/app/capture" && pathname === href) window.location.assign(href);
                  else router.push(href);
                }
              }}>Salir</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function UserMenu({ email, canSwitchBranch, logoutAction }: { readonly email: string; readonly canSwitchBranch: boolean; readonly logoutAction: () => Promise<void> }): ReactNode {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") { event.preventDefault(); setOpen(false); trigger.current?.focus(); }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const items = Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
        const index = items.indexOf(document.activeElement as HTMLElement);
        items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
      }
    };
    const onPointer = (event: PointerEvent): void => { if (!menu.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onPointer); };
  }, [open]);
  return <div className="relative">
    <button ref={trigger} type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-lg px-2 text-sm font-medium text-text hover:bg-bg focus-visible:outline-2 focus-visible:outline-accent" aria-label={`Cuenta: ${email}`}>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></svg><span aria-hidden="true">⌄</span>
    </button>
    {open && <div ref={menu} role="menu" className="absolute right-0 z-50 min-w-48 rounded-xl border border-border bg-surface p-1 shadow-lg">
      {canSwitchBranch && <Link role="menuitem" href="/app?change=1" className="flex min-h-11 items-center rounded-lg px-3 text-sm hover:bg-bg focus-visible:outline-2 focus-visible:outline-accent">Cambiar sucursal</Link>}
      <form action={logoutAction}><button role="menuitem" type="submit" className="flex min-h-11 w-full items-center rounded-lg px-3 text-left text-sm hover:bg-bg focus-visible:outline-2 focus-visible:outline-accent">Cerrar sesión</button></form>
    </div>}
  </div>;
}
