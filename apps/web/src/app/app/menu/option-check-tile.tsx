"use client";

import type { MenuModifierOptionV1 } from "@super-restaurant/shared-types";
import { useState, type ReactNode } from "react";
import { formatMinorUnits } from "../../../lib/branch-order-work-tray";
import { menuImagePublicUrl } from "../../../lib/menu-images";

const avatar = "flex size-8 min-h-8 min-w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[oklch(66%_0.035_230)] text-[12px] font-semibold text-white";

/**
 * One option of a pizza group: checkbox, photo (or initial placeholder), name and, when `currency` is given, its extra price.
 * Without `onCheckedChange` it is a read-only reference (no checkbox).
 */
export function OptionCheckTile({ option, supabaseUrl, checked = false, currency, disabled = false, onCheckedChange }: {
  readonly option: MenuModifierOptionV1;
  readonly supabaseUrl: string;
  readonly checked?: boolean;
  readonly currency?: string;
  readonly disabled?: boolean;
  readonly onCheckedChange?: (checked: boolean) => void;
}): ReactNode {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const photoUrl = menuImagePublicUrl(supabaseUrl, option.imagePath);
  const showPhoto = photoUrl !== null && failedUrl !== photoUrl;
  const price = currency !== undefined && option.unitPriceMinor > 0 ? formatMinorUnits(option.unitPriceMinor, currency) : null;
  const name = option.name || "Opción sin nombre";
  const tone = checked ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-accent";
  const layout = "flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg border px-2.5 py-2 text-left";
  const content = <>
    {showPhoto
      ? <img src={photoUrl} alt="" loading="lazy" decoding="async" onError={() => setFailedUrl(photoUrl)} className={`${avatar} bg-bg/40 object-contain`} />
      : <span aria-hidden="true" className={avatar}>{name.trim().slice(0, 1).toLocaleUpperCase("es-MX")}</span>}
    <span className="grid min-w-0 flex-1 gap-0.5">
      <span className="truncate text-[14px] font-medium leading-snug text-text">{name}</span>
      {price !== null && <span className="text-[12px] font-normal text-text-muted">{price}</span>}
    </span>
  </>;
  if (onCheckedChange === undefined) return <div className={`${layout} border-border bg-surface`}>{content}</div>;
  return <label className={`${layout} cursor-pointer transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${tone} ${disabled ? "cursor-default opacity-60" : ""}`}>
    <input type="checkbox" className="size-5 shrink-0 accent-accent" checked={checked} disabled={disabled}
      aria-label={name} onChange={(event) => onCheckedChange(event.target.checked)} />
    {content}
  </label>;
}

/** Options container: vertical list below `sm`, two-column grid from `sm` up. */
export function OptionCheckTileGrid({ children }: { readonly children: ReactNode }): ReactNode {
  return <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">{children}</div>;
}
