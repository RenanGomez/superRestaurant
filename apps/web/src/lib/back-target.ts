/** Pure rules of the shell's back arrow, driven by the in-app navigation trail. */
export interface TrailEntry {
  readonly id: string;
  readonly label: string;
  readonly href: string;
  readonly basePath: string;
}

export interface BackTarget {
  readonly entry: TrailEntry;
  /** Position to hand to `navigateToTrailEntry`. */
  readonly index: number;
}

export const SETTINGS_PATH = "/app/settings";
/** Screens opened from Configuración that keep their own route, and the section that opens each one. */
const SECTION_ORIGINS: Readonly<Record<string, string>> = {
  "/app/sync": `${SETTINGS_PATH}/conexion`,
  "/app/system-admin": `${SETTINGS_PATH}/sistema`,
};
export const SETTINGS_SECTION_PATHS: readonly string[] = Object.keys(SECTION_ORIGINS);

/** `narrow` shows Configuración as list and detail; `wide` shows the sections beside the content. */
export type ShellWidth = "narrow" | "wide";

const HOME: TrailEntry = { id: "root:/app", label: "Inicio", href: "/app", basePath: "/app" };
const SETTINGS: TrailEntry = { id: `root:${SETTINGS_PATH}`, label: "Configuración", href: SETTINGS_PATH, basePath: SETTINGS_PATH };

export function isUnderPath(pathname: string, path: string): boolean {
  return pathname === path || pathname.startsWith(`${path}/`);
}

/**
 * Trail after moving forward to `destination`. A screen already in the trail is returned to instead of
 * stacked again: its first entry is its root, so any child of it (an open record) and everything after
 * go, and whatever came before stays.
 */
export function pushTrailEntry(trail: readonly TrailEntry[], destination: TrailEntry): readonly TrailEntry[] {
  const existing = trail.findIndex((item) => item.basePath === destination.basePath);
  return [...(existing === -1 ? trail : trail.slice(0, existing)), destination];
}

function fallbackEntry(pathname: string, width: ShellWidth): TrailEntry {
  const origin = Object.entries(SECTION_ORIGINS).find(([path]) => isUnderPath(pathname, path))?.[1];
  if (origin !== undefined) return { ...SETTINGS, id: `root:${origin}`, href: origin, basePath: origin };
  // Beside the sidebar, Configuración already shows a section: going «back» to it would change nothing visible.
  return width === "narrow" && pathname.startsWith(`${SETTINGS_PATH}/`) ? SETTINGS : HOME;
}

/**
 * The previous trail entry. Without history (moving between sections keeps none): Sincronización and
 * Administración go back to their section, a section goes back to the list on a narrow screen, and
 * everything else goes to Inicio. Inicio itself has nowhere to go.
 */
export function resolveBackTarget(pathname: string, trail: readonly TrailEntry[], width: ShellWidth = "narrow"): BackTarget | undefined {
  if (pathname === "/app") return undefined;
  const previous = trail[trail.length - 2];
  if (previous !== undefined) return { entry: previous, index: trail.length - 2 };
  const only = trail[0];
  if (only === undefined || only.label === "Inicio") return undefined;
  return { entry: fallbackEntry(pathname, width), index: 0 };
}
