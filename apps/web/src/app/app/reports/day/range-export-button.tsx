"use client";

import { useState, type ReactNode } from "react";

import {
  exportErrorMessage,
  parseExportFilename,
} from "../../../../lib/report-export";

const RANGE_LIMIT_MESSAGE = "El periodo máximo es de 31 días y el archivo de 50 000 filas.";
const RANGE_FILENAME_FALLBACK = "range-summary.csv";

interface RangeExportButtonProps {
  readonly from: string;
  readonly to: string;
}

function rangeExportErrorMessage(status: number): string {
  if (status === 400 || status === 413) return RANGE_LIMIT_MESSAGE;
  return exportErrorMessage(status) ?? "No se pudo generar el archivo. Reintenta.";
}

export function RangeExportButton({ from, to }: RangeExportButtonProps): ReactNode {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  async function handleExport(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const query = new URLSearchParams({ from, to });
      const response = await fetch(`/api/reports/branch-range/export?${query.toString()}`, {
        credentials: "same-origin",
      });
      if (!response.ok) {
        setError(rangeExportErrorMessage(response.status));
        return;
      }
      const blob = await response.blob();
      const disposition = response.headers.get("content-disposition");
      const filename = disposition === null ? RANGE_FILENAME_FALLBACK : parseExportFilename(disposition);
      const objectUrl = URL.createObjectURL(blob);
      try {
        const link = document.createElement("a");
        link.href = objectUrl;
        link.download = filename;
        link.click();
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    } catch {
      setError(rangeExportErrorMessage(0));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <button
        type="button"
        disabled={busy}
        aria-busy={busy}
        onClick={() => { void handleExport(); }}
        className="min-h-11 rounded-xl border border-border bg-surface px-4 text-[14px] font-semibold text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
      >
        {busy ? "Generando…" : "Descargar CSV del periodo"}
      </button>
      {error !== undefined && (
        <p role="alert" className="rounded-xl border border-border bg-error-bg px-3 py-2 text-[13px] text-text">
          {error}
        </p>
      )}
    </div>
  );
}
