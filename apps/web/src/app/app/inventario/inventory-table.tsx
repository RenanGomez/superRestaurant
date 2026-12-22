"use client";

import { useState, type ReactNode } from "react";

export const tableContainerClass = "min-w-0 overflow-hidden rounded-lg border border-border";
export const tableClass = "block w-full border-collapse text-left text-[13px] sm:table";
export const tableHeadClass = "hidden sm:table-header-group";
export const tableBodyClass = "block sm:table-row-group";
export const thClass = "bg-accent-soft/50 px-3 py-2 text-xs font-semibold text-text";
export const trClass = "grid grid-cols-1 gap-2 border-b border-border/70 py-3 last:border-b-0 sm:table-row sm:h-11 sm:py-0";
export const tdClass = "flex min-w-0 items-center justify-between gap-2 sm:table-cell sm:px-3 sm:py-2";
export const mobileLabelClass = "text-xs text-text-muted sm:hidden";

export const compactButtonExtra = "px-3 py-1.5 text-[13px]";
export const compactSelectClass = "max-w-xs";

export const INVENTORY_PAGE_SIZES = [10, 25, 50] as const;
export type InventoryPageSize = (typeof INVENTORY_PAGE_SIZES)[number];

export type BadgeTone = "success" | "error" | "neutral";

const BADGE_TONES: Readonly<Record<BadgeTone, string>> = {
  error: "bg-error-bg text-error",
  neutral: "bg-bg text-text-muted",
  success: "bg-success-bg text-success",
};

export function Badge({ children, tone }: { readonly children: ReactNode; readonly tone: BadgeTone }): ReactNode {
  return (
    <span className={`inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-semibold ${BADGE_TONES[tone]}`}>
      {children}
    </span>
  );
}

export function MobileLabel({ children }: { readonly children: ReactNode }): ReactNode {
  return <span className={mobileLabelClass}>{children}</span>;
}

function isInventoryPageSize(value: number): value is InventoryPageSize {
  return (INVENTORY_PAGE_SIZES as readonly number[]).includes(value);
}

export interface ClientPagination<T> {
  readonly items: readonly T[];
  readonly page: number;
  readonly pageSize: InventoryPageSize;
  readonly total: number;
  readonly totalPages: number;
  readonly setPage: (page: number) => void;
  readonly changePageSize: (size: InventoryPageSize) => void;
}

export function useClientPagination<T>(
  rows: readonly T[] | undefined,
  initialPageSize: InventoryPageSize = 25,
): ClientPagination<T> {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<InventoryPageSize>(initialPageSize);
  const total = rows?.length ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, totalPages);
  const start = (current - 1) * pageSize;
  const items = rows === undefined ? [] : rows.slice(start, start + pageSize);
  return {
    changePageSize: (size) => { setPageSize(size); setPage(1); },
    items,
    page: current,
    pageSize,
    setPage,
    total,
    totalPages,
  };
}

const pagerButtonClass = "inline-flex h-11 min-h-11 w-11 min-w-11 items-center justify-center rounded-lg border border-border bg-surface text-text transition-colors hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-70";

function ChevronLeftIcon({ size = 16 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6" /></svg>;
}

function ChevronRightIcon({ size = 16 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6" /></svg>;
}

export function TablePagination({ page, pageSize, total, totalPages, onChangePage, onChangePageSize }: {
  readonly page: number;
  readonly pageSize: InventoryPageSize;
  readonly total: number;
  readonly totalPages: number;
  readonly onChangePage: (page: number) => void;
  readonly onChangePageSize: (size: InventoryPageSize) => void;
}): ReactNode {
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
      <p aria-live="polite">Mostrando {from}–{to} de {total}</p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex items-center gap-1.5">
          <span>Filas por página</span>
          <select
            aria-label="Filas por página"
            className="h-11 min-h-11 rounded-lg border border-border bg-bg px-2 text-xs font-medium text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            value={pageSize}
            onChange={(event) => {
              const next = Number(event.target.value);
              if (isInventoryPageSize(next)) onChangePageSize(next);
            }}
          >
            {INVENTORY_PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
          </select>
        </label>
        <div className="flex items-center gap-1.5">
          <button type="button" aria-label="Página anterior" className={pagerButtonClass} disabled={page <= 1}
            onClick={() => onChangePage(Math.max(1, page - 1))}>
            <ChevronLeftIcon />
          </button>
          <span className="min-w-[5.5rem] text-center text-xs font-medium text-text">Página {page} de {totalPages}</span>
          <button type="button" aria-label="Página siguiente" className={pagerButtonClass} disabled={page >= totalPages}
            onClick={() => onChangePage(Math.min(totalPages, page + 1))}>
            <ChevronRightIcon />
          </button>
        </div>
      </div>
    </div>
  );
}
