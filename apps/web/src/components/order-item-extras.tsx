import type { ReactNode } from "react";
import type { OrderDetailItemV1 } from "@super-restaurant/shared-types";
import { lineHalvesView } from "../lib/line-halves";
import { groupItemModifiers } from "../lib/order-detail";

/** Halves, nested modifiers (package components with their ingredients) and note of one order line. */
export function OrderItemExtras({ item }: {
  readonly item: Pick<OrderDetailItemV1, "fractionBreakdown" | "modifiers" | "name" | "note">;
}): ReactNode {
  const halves = lineHalvesView(item.fractionBreakdown ?? [], item.name);
  const modifiers = groupItemModifiers(item.modifiers);
  if (halves.sections.length === 0 && modifiers.length === 0 && item.note === null) return null;
  return (
    <div>
      {halves.sections.length > 0 && <ul className="mt-1 grid gap-1 text-sm" aria-label={halves.whole ? undefined : "Mitades"}>
        {halves.sections.map((section, index) => <li key={index}>
          {section.title !== null && <span className="font-semibold">{section.title}</span>}
          {section.details.length > 0 && <ul className="text-xs text-text-muted">{section.details.map((detail, position) => <li key={position}>{detail}</li>)}</ul>}
        </li>)}
      </ul>}
      {modifiers.length > 0 && <ul className="mt-1 text-xs text-text-muted">
        {modifiers.map(({ modifier, children }) => <li key={modifier.modifierId}>
          <span className="break-words">{modifier.quantity} × {modifier.name}</span>
          {children.length > 0 && <ul className="mt-0.5 pl-3">
            {children.map((child) => <li key={child.modifierId} className="break-words">{child.quantity} × {child.name}</li>)}
          </ul>}
        </li>)}
      </ul>}
      {item.note !== null && <p className="mt-1 break-words text-xs text-text-muted">Nota: {item.note}</p>}
    </div>
  );
}
