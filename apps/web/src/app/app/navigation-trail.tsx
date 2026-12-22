"use client";

import { usePathname, useRouter } from "next/navigation";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

export interface TrailEntry {
  readonly id: string;
  readonly label: string;
  readonly href: string;
  readonly basePath: string;
}

type PendingNavigation = { readonly mode: "push" | "reset" | "keep" };

interface NavigationTrailContextValue {
  readonly trail: readonly TrailEntry[];
  readonly markPushNavigation: () => void;
  readonly markResetNavigation: () => void;
  readonly pushWithTrail: (href: string) => void;
  readonly collapseTrailToCurrent: () => void;
  readonly setTrailChild: (label: string, href?: string) => void;
  readonly clearTrailChild: () => void;
  readonly navigateToTrailEntry: (entry: TrailEntry, index: number) => void;
}

const STORAGE_KEY = "superrestaurant.navigation-trail";
const MAX_STORED_ENTRIES = 12;

const ROUTE_LABELS: readonly (readonly [string, string])[] = [
  ["/app/customers", "Clientes"],
  ["/app/capture", "Nueva captura"],
  ["/app/orders", "Órdenes"],
  ["/app/deliveries", "Entregas"],
  ["/app/tables/edit", "Editar plano"],
  ["/app/tables", "Mesas"],
  ["/app/menu", "Menú"],
  ["/app/caja/corte", "Corte de caja"],
  ["/app/caja", "Caja"],
  ["/app/inventario", "Inventario"],
  ["/app/delivery-zones", "Zonas de entrega"],
  ["/app/reports/day", "Resumen del día"],
  ["/app/reports/dashboard", "Tablero"],
  ["/app/reports", "Reportes"],
  ["/app/sync", "Sincronización"],
  ["/app/system-admin", "Administración del sistema"],
];

function normalizePath(value: string): string {
  const trimmed = value.replace(/\/+$/u, "");
  return trimmed === "" ? "/" : trimmed;
}

function pathnameOf(href: string): string {
  try {
    return normalizePath(new URL(href, "http://localhost").pathname);
  } catch {
    return normalizePath(href.split("?")[0] ?? href);
  }
}

function rootEntryFor(pathname: string): TrailEntry {
  const path = normalizePath(pathname);
  if (path !== "/app" && !path.startsWith("/app/")) {
    return { id: `root:${path}`, label: path === "/" ? "Inicio" : path, href: path, basePath: path };
  }
  const label = path === "/app" ? "Inicio" : ROUTE_LABELS.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`))?.[1] ?? "Inicio";
  return { id: `root:${path}`, label, href: path, basePath: path };
}

function isTrailEntry(value: unknown): value is TrailEntry {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === "string" && typeof item.label === "string"
    && typeof item.href === "string" && typeof item.basePath === "string";
}

function readStoredTrail(pathname: string): TrailEntry[] | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (raw === null) return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > MAX_STORED_ENTRIES) return undefined;
    const entries = parsed.filter(isTrailEntry);
    if (entries.length !== parsed.length) return undefined;
    const root = rootEntryFor(pathname);
    if (entries[entries.length - 1]?.basePath !== root.basePath) return undefined;
    return entries.map((entry) => ({ ...entry }));
  } catch {
    return undefined;
  }
}

function persistTrail(entries: readonly TrailEntry[]): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(-MAX_STORED_ENTRIES)));
  } catch {
    // Storage unavailable: breadcrumbs keep working in memory for this navigation.
  }
}

const NavigationTrailContext = createContext<NavigationTrailContextValue>({
  trail: [],
  markPushNavigation: () => undefined,
  markResetNavigation: () => undefined,
  pushWithTrail: () => undefined,
  collapseTrailToCurrent: () => undefined,
  setTrailChild: () => undefined,
  clearTrailChild: () => undefined,
  navigateToTrailEntry: () => undefined,
});

export function NavigationTrailProvider({ children }: { readonly children: ReactNode }): ReactNode {
  const pathname = normalizePath(usePathname());
  const router = useRouter();
  const initial = useMemo(() => rootEntryFor(pathname), [pathname]);
  const [trail, setTrail] = useState<readonly TrailEntry[]>([initial]);
  const trailRef = useRef<readonly TrailEntry[]>([initial]);
  const pathnameRef = useRef(pathname);
  const previousPathnameRef = useRef(pathname);
  const pendingRef = useRef<PendingNavigation | undefined>(undefined);
  pathnameRef.current = pathname;

  const updateTrail = useCallback((next: readonly TrailEntry[]): void => {
    const bounded = next.slice(-MAX_STORED_ENTRIES);
    trailRef.current = bounded;
    setTrail(bounded);
    persistTrail(bounded);
  }, []);

  useEffect(() => {
    const stored = readStoredTrail(pathnameRef.current);
    const restored = stored ?? [rootEntryFor(pathnameRef.current)];
    trailRef.current = restored;
    setTrail(restored);
    previousPathnameRef.current = pathnameRef.current;
  }, []);

  useEffect(() => {
    if (previousPathnameRef.current === pathname) return;
    previousPathnameRef.current = pathname;
    const root = rootEntryFor(pathname);
    const pending = pendingRef.current;
    pendingRef.current = undefined;
    if (pending?.mode === "reset") {
      updateTrail([root]);
      return;
    }
    if (pending?.mode === "keep") {
      const current = trailRef.current;
      const last = current[current.length - 1];
      updateTrail(last !== undefined && last.basePath === root.basePath ? current : [root]);
      return;
    }
    if (pending?.mode === "push") {
      const current = trailRef.current;
      const last = current[current.length - 1];
      if (last === undefined || last.basePath === root.basePath) {
        updateTrail([root]);
        return;
      }
      updateTrail([...current, root]);
      return;
    }
    updateTrail([root]);
  }, [pathname, updateTrail]);

  const markPushNavigation = useCallback((): void => { pendingRef.current = { mode: "push" }; }, []);
  const markResetNavigation = useCallback((): void => { pendingRef.current = { mode: "reset" }; }, []);
  const pushWithTrail = useCallback((href: string): void => {
    const targetPath = pathnameOf(href);
    if (targetPath === pathnameRef.current) {
      router.push(href);
      return;
    }
    pendingRef.current = { mode: "push" };
    router.push(href);
  }, [router]);
  const collapseTrailToCurrent = useCallback((): void => {
    updateTrail([rootEntryFor(pathnameRef.current)]);
  }, [updateTrail]);
  const setTrailChild = useCallback((label: string, href?: string): void => {
    const root = rootEntryFor(pathnameRef.current);
    const current = trailRef.current;
    let base = current;
    const last = current[current.length - 1];
    if (last !== undefined && last.basePath === root.basePath && last.id !== root.id) base = current.slice(0, -1);
    const rootEntry = base[base.length - 1];
    if (rootEntry?.id !== root.id) return;
    const childHref = href ?? root.href;
    const child: TrailEntry = {
      id: `${root.id}:child:${childHref}:${label}`,
      label,
      href: childHref,
      basePath: root.basePath,
    };
    updateTrail([...base, child]);
  }, [updateTrail]);
  const clearTrailChild = useCallback((): void => {
    const root = rootEntryFor(pathnameRef.current);
    const current = trailRef.current;
    const last = current[current.length - 1];
    if (last !== undefined && last.basePath === root.basePath && last.id !== root.id) updateTrail(current.slice(0, -1));
  }, [updateTrail]);
  const navigateToTrailEntry = useCallback((entry: TrailEntry, index: number): void => {
    const current = trailRef.current;
    const target = current[index];
    if (target === undefined) return;
    updateTrail(current.slice(0, index + 1));
    if (pathnameOf(entry.href) === pathnameRef.current) {
      router.push(entry.href);
      return;
    }
    pendingRef.current = { mode: "keep" };
    router.push(entry.href);
  }, [router, updateTrail]);

  const value = useMemo<NavigationTrailContextValue>(() => ({
    trail,
    markPushNavigation,
    markResetNavigation,
    pushWithTrail,
    collapseTrailToCurrent,
    setTrailChild,
    clearTrailChild,
    navigateToTrailEntry,
  }), [trail, markPushNavigation, markResetNavigation, pushWithTrail, collapseTrailToCurrent, setTrailChild, clearTrailChild, navigateToTrailEntry]);

  return <NavigationTrailContext.Provider value={value}>{children}</NavigationTrailContext.Provider>;
}

export function useNavigationTrail(): NavigationTrailContextValue {
  return useContext(NavigationTrailContext);
}

/** Registers the currently opened customer (or other entity) as the last breadcrumb of the view. */
export function useTrailChild(label: string | undefined, href?: string): void {
  const { setTrailChild, clearTrailChild } = useNavigationTrail();
  useEffect(() => {
    if (label === undefined) {
      clearTrailChild();
      return;
    }
    setTrailChild(label, href);
  }, [clearTrailChild, href, label, setTrailChild]);
}

export function AppBreadcrumb({ global = false, embedded = false }: {
  readonly global?: boolean;
  readonly embedded?: boolean;
} = {}): ReactNode {
  const pathname = normalizePath(usePathname());
  const { trail, navigateToTrailEntry } = useNavigationTrail();
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  if (!mounted) return null;
  if (global && (pathname === "/app/customers" || pathname.startsWith("/app/customers/"))) return null;
  const first = trail[0];
  const entries: readonly TrailEntry[] = trail.length >= 2
    ? trail
    : pathname !== "/app" && first !== undefined && first.label !== "Inicio"
      ? [{ id: "root:/app", label: "Inicio", href: "/app", basePath: "/app" }, first]
      : [];
  if (entries.length < 2) return null;
  return <nav aria-label="Ruta de navegación" className={embedded ? "min-w-0" : "min-w-0 px-4 sm:px-5 lg:px-8"}>
    <ol className="flex min-h-8 min-w-0 flex-wrap items-center gap-x-1 gap-y-0 text-sm">
      {entries.map((entry, index) => {
        const current = index === entries.length - 1;
        return <li key={entry.id} className="flex min-w-0 items-center gap-1">
          {index > 0 && <span aria-hidden="true" className="text-text-muted">&gt;</span>}
          {current
            ? <span aria-current="page" className="min-w-0 break-words font-semibold text-text">{entry.label}</span>
            : <button type="button" onClick={() => navigateToTrailEntry(entry, index)}
              className="relative inline-flex min-h-8 min-w-0 items-center break-words rounded px-1 before:absolute before:-inset-y-2 before:inset-x-0 before:content-[''] text-left text-accent underline underline-offset-2 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
              {entry.label}
            </button>}
        </li>;
      })}
    </ol>
  </nav>;
}
