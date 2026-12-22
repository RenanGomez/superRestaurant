"use client";

import { useState, type ReactNode } from "react";
import { filterByName } from "../../../lib/capture-ui";

/** Shorter lists are scanned at a glance and get no search field. */
const SEARCH_THRESHOLD = 8;

/** Name search over one option group. It only filters what is shown; selections live in the caller. */
export function OptionSearch<T extends { readonly name: string }>({ options, label, children }: {
  readonly options: readonly T[];
  readonly label: string;
  readonly children: (visible: readonly T[]) => ReactNode;
}): ReactNode {
  const [query, setQuery] = useState("");
  if (options.length <= SEARCH_THRESHOLD) return children(options);
  const visible = filterByName(options, query);
  return <>
    <div className="flex max-w-md items-center gap-2">
      <input type="text" enterKeyHint="search" autoComplete="off" aria-label={`Buscar en ${label}`} placeholder="Buscar ingrediente"
        className="min-h-11 min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 text-sm font-normal text-text focus-visible:outline-2 focus-visible:outline-accent"
        value={query} onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          // Escape clears the search before it can close the sheet.
          if (event.key !== "Escape" || query === "") return;
          event.preventDefault();
          event.stopPropagation();
          setQuery("");
        }} />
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
