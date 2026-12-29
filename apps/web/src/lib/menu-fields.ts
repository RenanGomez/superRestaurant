/** Pure option builders for the menu editor's unit and station selects. */
export interface SelectOption { readonly label: string; readonly value: string }

export const MENU_DEFAULT_UNIT = "pieza";
export const MENU_DEFAULT_STATION = "general";
export const MENU_STATION_MAX_LENGTH = 64;
/** Sentinel value of the «Otra estación…» entry; never stored as a station. */
export const MENU_OTHER_STATION = "__other__";

/** Shared compact field classes with touch-sized controls on smaller screens. */
export const MENU_FIELD_LABEL_CLASS = "flex min-h-5 items-center gap-1.5 leading-tight";
export const MENU_FIELD_CONTROL_CLASS = "h-11 min-h-11 min-w-0 w-full rounded-lg border border-border bg-surface px-3 text-[14px] text-text focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-70";
export const MENU_FIELD_AUXILIARY_CLASS = "text-[11px] font-normal leading-4 text-text-muted truncate";

const UNITS: readonly SelectOption[] = [
  { label: "Pieza (pz)", value: "pieza" },
  { label: "Porción", value: "porción" },
  { label: "Orden", value: "orden" },
  { label: "Rebanada", value: "rebanada" },
  { label: "Paquete", value: "paquete" },
  { label: "Gramos (g)", value: "g" },
  { label: "Kilogramos (kg)", value: "kg" },
  { label: "Mililitros (ml)", value: "ml" },
  { label: "Litros (L)", value: "L" },
];

/** The fixed unit list; a stored value outside it is appended so it is shown and never lost. */
export function unitOptions(current: string): readonly SelectOption[] {
  return UNITS.some((option) => option.value === current) || current === ""
    ? UNITS
    : [...UNITS, { label: current, value: current }];
}

/** Distinct stations already used by products, plus «general» and the current value, sorted with «general» first. */
export function stationValues(used: readonly string[], current: string): readonly string[] {
  const all = new Set<string>([MENU_DEFAULT_STATION]);
  for (const value of [...used, current]) {
    const trimmed = value.trim();
    if (trimmed !== "") all.add(trimmed);
  }
  const rest = [...all].filter((value) => value !== MENU_DEFAULT_STATION).sort((left, right) => left.localeCompare(right, "es"));
  return [MENU_DEFAULT_STATION, ...rest];
}

/** IDs of presets whose trimmed names are empty or duplicate another name. */
export function invalidPresetNameIds(presets: readonly { readonly id: string; readonly name: string }[]): ReadonlySet<string> {
  const counts = new Map<string, number>();
  for (const preset of presets) {
    const name = preset.name.trim().toLowerCase();
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return new Set(presets.filter((preset) => { const name = preset.name.trim().toLowerCase(); return name === "" || (counts.get(name) ?? 0) > 1; }).map((preset) => preset.id));
}
