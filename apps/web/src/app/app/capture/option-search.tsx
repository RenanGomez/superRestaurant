"use client";

import { useState, type ReactNode } from "react";
import { filterByName } from "../../../lib/capture-ui";

/** Shorter lists are scanned at a glance and get no search field. */
export const OPTION_SEARCH_THRESHOLD = 8;

/** Name search over one option group. It only filters what is shown; selections live in the caller. */
export function OptionSearch<T extends { readonly name: string }>({ options, label, placeholder = "Buscar ingrediente", searchClassName, children }: {
  readonly options: readonly T[];
  readonly label: string;
  readonly placeholder?: string;
  /** Extra classes of the search row, e.g. to keep it in sight. */
  readonly searchClassName?: string;
  readonly children: (visible: readonly T[]) => ReactNode;
}): ReactNode {
  const [query, setQuery] = useState("");
  if (options.length <= OPTION_SEARCH_THRESHOLD) return children(options);
  const visible = filterByName(options, query);
  return <>
    <div className={searchClassName === undefined ? "flex w-full items-center gap-2" : `flex w-full items-center gap-2 ${searchClassName}`}>
      <div className="relative min-w-0 flex-1">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"
        className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-text-muted">
        <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
      </svg>
      <input type="text" enterKeyHint="search" autoComplete="off" aria-label={`Buscar en ${label}`} placeholder={placeholder}
        className="min-h-11 w-full rounded-lg border border-border bg-surface pl-10 pr-3 text-sm font-normal text-text focus-visible:outline-2 focus-visible:outline-accent"
        value={query} onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          // Escape clears the search before it can close the sheet.
          if (event.key !== "Escape" || query === "") return;
          event.preventDefault();
          event.stopPropagation();
          setQuery("");
        }} />
      </div>
      {query !== "" && <button type="button" aria-label="Limpiar búsqueda" title="Limpiar búsqueda"
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-sm font-semibold text-text hover:bg-bg focus-visible:outline-2 focus-visible:outline-accent"
        onClick={(event) => {
          event.currentTarget.parentElement?.querySelector("input")?.focus();
          setQuery("");
        }}>✕</button>}
    </div>
    {visible.length === 0 ? <p role="status" className="text-sm font-normal text-text-muted">Sin resultados</p> : children(visible)}
  </>;
}
