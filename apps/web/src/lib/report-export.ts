export const EXPORT_FILENAME_FALLBACK = "day-summary.csv";

const FILENAME_PATTERN = /filename=(?:"([^"]+)"|([^;\s]+))/iu;

/** Mensaje en español para un status del API; undefined en 200. */
export function exportErrorMessage(status: number): string | undefined {
  if (status === 200) return undefined;
  if (status === 413) return "El día supera 50 000 filas; exporta por turno.";
  if (status === 504) return "El resumen tardó demasiado. Reintenta en un momento.";
  if (status === 401) return "Tu sesión caducó. Vuelve a iniciar sesión.";
  if (status === 403) return "Tu rol no puede exportar reportes de esta sucursal.";
  if (status === 400) return "La fecha no es válida. Elige otra.";
  return "No se pudo generar el archivo. Reintenta.";
}

/** Etiqueta del botón según el estado. */
export function exportButtonLabel(state: "idle" | "busy"): string {
  return state === "busy" ? "Generando…" : "Descargar CSV";
}

/** Extrae el nombre de archivo de Content-Disposition o usa el respaldo seguro. */
export function parseExportFilename(
  contentDisposition: string | null,
  fallback: string = EXPORT_FILENAME_FALLBACK,
): string {
  if (contentDisposition === null) return fallback;
  const match = FILENAME_PATTERN.exec(contentDisposition);
  const raw = (match?.[1] ?? match?.[2] ?? "").trim();
  const base = raw.split(/[\\/]/u).pop()?.trim() ?? "";
  return base.length > 0 ? base : fallback;
}

export type RangeExportFormat = "csv" | "xlsx" | "pdf";

export const RANGE_EXPORT_FORMATS: readonly RangeExportFormat[] = ["csv", "xlsx", "pdf"];

const RANGE_EXPORT_FORMAT_SET: ReadonlySet<string> = new Set(RANGE_EXPORT_FORMATS);

/** Guard cerrado: rechaza formatos desconocidos y claves heredadas del prototipo. */
export function isRangeExportFormat(value: string): value is RangeExportFormat {
  return RANGE_EXPORT_FORMAT_SET.has(value);
}

/** Texto visible de cada botón de exportación del periodo. */
export const RANGE_FORMAT_LABELS: Readonly<Record<RangeExportFormat, string>> = {
  csv: "CSV",
  xlsx: "Excel",
  pdf: "PDF",
};

const RANGE_FILENAME_FALLBACKS: Readonly<Record<RangeExportFormat, string>> = {
  csv: "range-summary.csv",
  xlsx: "range-summary.xlsx",
  pdf: "range-summary.pdf",
};

export const RANGE_LIMIT_MESSAGE =
  "El periodo máximo es de 31 días y el archivo de 50 000 filas.";

/** URL del proxy same-origin para exportar el periodo en el formato pedido. */
export function rangeExportUrl(from: string, to: string, format: RangeExportFormat): string {
  const query = new URLSearchParams({ from, to, format });
  return `/api/reports/branch-range/export?${query.toString()}`;
}

/** Nombre de respaldo cuando el servidor no envía Content-Disposition. */
export function rangeExportFilenameFallback(format: RangeExportFormat): string {
  return RANGE_FILENAME_FALLBACKS[format];
}

/** Mensaje en español por status, con el formato que falló en el caso genérico. */
export function rangeExportErrorMessage(format: RangeExportFormat, status: number): string {
  if (status === 400 || status === 413) {
    return `${RANGE_FORMAT_LABELS[format]}: ${RANGE_LIMIT_MESSAGE}`;
  }
  if (status === 401 || status === 403 || status === 504) {
    return exportErrorMessage(status) ?? `No se pudo generar el ${RANGE_FORMAT_LABELS[format]}. Reintenta.`;
  }
  return `No se pudo generar el ${RANGE_FORMAT_LABELS[format]}. Reintenta.`;
}
