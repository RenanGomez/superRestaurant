"use client";

import { useEffect, useState, type ReactNode } from "react";

import {
  RANGE_EXPORT_FORMATS,
  RANGE_FORMAT_LABELS,
  parseExportFilename,
  rangeExportErrorMessage,
  rangeExportFilenameFallback,
  rangeExportUrl,
  type RangeExportFormat,
} from "../../../../lib/report-export";

const BUTTON_CLASS =
  "relative h-9 rounded-lg border border-border bg-surface px-4 before:absolute before:-inset-y-1 before:content-[''] text-[14px] font-semibold text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60";

interface FormatState {
  readonly busy: boolean;
  readonly error: string | null;
}

const INITIAL_STATE: Readonly<Record<RangeExportFormat, FormatState>> = {
  csv: { busy: false, error: null },
  xlsx: { busy: false, error: null },
  pdf: { busy: false, error: null },
};

interface RangeExportButtonProps {
  readonly from: string;
  readonly to: string;
}

export function RangeExportButton({ from, to }: RangeExportButtonProps): ReactNode {
  const [states, setStates] = useState<Readonly<Record<RangeExportFormat, FormatState>>>(INITIAL_STATE);

  useEffect(() => {
    setStates((current) => {
      const next = { ...current } as Record<RangeExportFormat, FormatState>;
      for (const format of RANGE_EXPORT_FORMATS) next[format] = { ...current[format], error: null };
      return next;
    });
  }, [from, to]);

  function update(format: RangeExportFormat, patch: Partial<FormatState>): void {
    setStates((current) => ({
      ...current,
      [format]: { ...current[format], ...patch },
    }));
  }

  async function handleExport(format: RangeExportFormat): Promise<void> {
    if (states[format].busy) return;
    update(format, { busy: true, error: null });
    try {
      const response = await fetch(rangeExportUrl(from, to, format), {
        credentials: "same-origin",
      });
      if (!response.ok) {
        update(format, { error: rangeExportErrorMessage(format, response.status) });
        return;
      }
      const blob = await response.blob();
      const disposition = response.headers.get("content-disposition");
      const filename = parseExportFilename(disposition, rangeExportFilenameFallback(format));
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
      update(format, { error: rangeExportErrorMessage(format, 0) });
    } finally {
      update(format, { busy: false });
    }
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <div role="group" aria-label="Exportar periodo" className="flex flex-wrap justify-end gap-2">
        {RANGE_EXPORT_FORMATS.map((format) => {
          const busy = states[format].busy;
          return (
            <button
              key={format}
              type="button"
              disabled={busy}
              aria-busy={busy}
              onClick={() => { void handleExport(format); }}
              className={BUTTON_CLASS}
            >
              {busy ? `${RANGE_FORMAT_LABELS[format]}…` : RANGE_FORMAT_LABELS[format]}
            </button>
          );
        })}
      </div>
      {RANGE_EXPORT_FORMATS.map((format) => {
        const error = states[format].error;
        if (error === null) return null;
        return (
          <p
            key={format}
            role="alert"
            className="rounded-xl border border-border bg-error-bg px-3 py-2 text-[13px] text-text"
          >
            {error}
          </p>
        );
      })}
    </div>
  );
}
