import assert from "node:assert/strict";
import test from "node:test";

import {
  EXPORT_FILENAME_FALLBACK,
  RANGE_FORMAT_LABELS,
  exportButtonLabel,
  exportErrorMessage,
  isRangeExportFormat,
  parseExportFilename,
  rangeExportErrorMessage,
  rangeExportUrl,
} from "./report-export";

test("exportErrorMessage maps API statuses to Spanish messages and undefined on 200", () => {
  assert.equal(exportErrorMessage(200), undefined);
  assert.equal(exportErrorMessage(400), "La fecha no es válida. Elige otra.");
  assert.equal(exportErrorMessage(401), "Tu sesión caducó. Vuelve a iniciar sesión.");
  assert.equal(exportErrorMessage(403), "Tu rol no puede exportar reportes de esta sucursal.");
  assert.equal(exportErrorMessage(413), "El día supera 50 000 filas; exporta por turno.");
  assert.equal(exportErrorMessage(504), "El resumen tardó demasiado. Reintenta en un momento.");
  assert.equal(exportErrorMessage(0), "No se pudo generar el archivo. Reintenta.");
});

test("exportErrorMessage never returns undefined for unknown statuses", () => {
  for (const status of [404, 418, 500, 502, 503]) {
    const message = exportErrorMessage(status);
    assert.notEqual(message, undefined);
    assert.equal(message, "No se pudo generar el archivo. Reintenta.");
  }
});

test("exportButtonLabel returns the idle and busy Spanish labels", () => {
  assert.equal(exportButtonLabel("idle"), "Descargar CSV");
  assert.equal(exportButtonLabel("busy"), "Generando…");
});

test("parseExportFilename extracts safe filename or falls back", () => {
  assert.equal(
    parseExportFilename('attachment; filename="day-summary_2026-10-06.csv"'),
    "day-summary_2026-10-06.csv",
  );
  assert.equal(
    parseExportFilename("attachment; filename=day-summary_2026-10-06.csv"),
    "day-summary_2026-10-06.csv",
  );
  assert.equal(parseExportFilename(null), EXPORT_FILENAME_FALLBACK);
  assert.equal(parseExportFilename("attachment"), EXPORT_FILENAME_FALLBACK);
  assert.equal(parseExportFilename("attachment", "range-summary.xlsx"), "range-summary.xlsx");
});

test("isRangeExportFormat only accepts the three closed formats", () => {
  for (const value of ["csv", "xlsx", "pdf"]) assert.equal(isRangeExportFormat(value), true);
  for (const value of ["toString", "constructor", "__proto__", "CSV", ""]) {
    assert.equal(isRangeExportFormat(value), false);
  }
});

test("rangeExportUrl builds the same-origin proxy URL for the three formats", () => {
  assert.equal(
    rangeExportUrl("2026-11-01", "2026-11-28", "csv"),
    "/api/reports/branch-range/export?from=2026-11-01&to=2026-11-28&format=csv",
  );
  assert.equal(
    rangeExportUrl("2026-11-01", "2026-11-28", "xlsx"),
    "/api/reports/branch-range/export?from=2026-11-01&to=2026-11-28&format=xlsx",
  );
  assert.equal(
    rangeExportUrl("2026-11-01", "2026-11-28", "pdf"),
    "/api/reports/branch-range/export?from=2026-11-01&to=2026-11-28&format=pdf",
  );
});

test("rangeExportUrl escapes the query values", () => {
  assert.equal(
    rangeExportUrl("2026-11-01 00:00", "2026-11-28&x=1", "pdf"),
    "/api/reports/branch-range/export?from=2026-11-01+00%3A00&to=2026-11-28%26x%3D1&format=pdf",
  );
});

test("RANGE_FORMAT_LABELS names the three buttons in Spanish", () => {
  assert.deepEqual(RANGE_FORMAT_LABELS, { csv: "CSV", xlsx: "Excel", pdf: "PDF" });
});

test("rangeExportErrorMessage maps limits, auth, timeout and per-format fallback", () => {
  for (const format of ["csv", "xlsx", "pdf"] as const) {
    const label = RANGE_FORMAT_LABELS[format];
    assert.equal(
      rangeExportErrorMessage(format, 400),
      `${label}: El periodo máximo es de 31 días y el archivo de 50 000 filas.`,
    );
    assert.equal(
      rangeExportErrorMessage(format, 413),
      `${label}: El periodo máximo es de 31 días y el archivo de 50 000 filas.`,
    );
    assert.equal(
      rangeExportErrorMessage(format, 504),
      "El resumen tardó demasiado. Reintenta en un momento.",
    );
    assert.equal(rangeExportErrorMessage(format, 401), "Tu sesión caducó. Vuelve a iniciar sesión.");
    assert.equal(
      rangeExportErrorMessage(format, 403),
      "Tu rol no puede exportar reportes de esta sucursal.",
    );
  }
  assert.equal(rangeExportErrorMessage("csv", 0), "No se pudo generar el CSV. Reintenta.");
  assert.equal(rangeExportErrorMessage("xlsx", 500), "No se pudo generar el Excel. Reintenta.");
  assert.equal(rangeExportErrorMessage("pdf", 0), "No se pudo generar el PDF. Reintenta.");
});

test("rangeExportErrorMessage prefixes the format so two simultaneous limits differ", () => {
  assert.equal(
    rangeExportErrorMessage("xlsx", 413),
    "Excel: El periodo máximo es de 31 días y el archivo de 50 000 filas.",
  );
  assert.notEqual(rangeExportErrorMessage("csv", 413), rangeExportErrorMessage("xlsx", 413));
});
