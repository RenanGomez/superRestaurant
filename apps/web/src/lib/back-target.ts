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
/** Screens opened from Configuración that keep their own route. */
export const SETTINGS_SECTION_PATHS: readonly string[] = ["/app/sync", "/app/system-admin"];

const HOME: TrailEntry = { id: "root:/app", label: "Inicio", href: "/app", basePath: "/app" };
const SETTINGS: TrailEntry = { id: `root:${SETTINGS_PATH}`, label: "Configuración", href: SETTINGS_PATH, basePath: SETTINGS_PATH };

export function isUnderPath(pathname: string, path: string): boolean {
  return pathname === path || pathname.startsWith(`${path}/`);
}

/**
 * The previous trail entry. Without history, a Configuración screen goes back to Configuración and
 * any other one to Inicio; Inicio itself has nowhere to go.
 */
export function resolveBackTarget(pathname: string, trail: readonly TrailEntry[]): BackTarget | undefined {
  if (pathname === "/app") return undefined;
  const previous = trail[trail.length - 2];
  if (previous !== undefined) return { entry: previous, index: trail.length - 2 };
  const only = trail[0];
  if (only === undefined || only.label === "Inicio") return undefined;
  const inSettings = SETTINGS_SECTION_PATHS.some((path) => isUnderPath(pathname, path));
  return { entry: inSettings ? SETTINGS : HOME, index: 0 };
}
