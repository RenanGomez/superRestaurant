import type { DeliveryStateV1 } from "@super-restaurant/shared-types";

export function splitCustomerContact(label: string | null): { readonly name: string; readonly phone: string | null } {
  if (label === null || label.trim() === "") return { name: "—", phone: null };
  const separator = label.indexOf(" · ");
  if (separator < 0) return { name: label.trim(), phone: null };
  const name = label.slice(0, separator).trim();
  const phone = label.slice(separator + 3).trim();
  return { name: name === "" ? "—" : name, phone: phone === "" ? null : phone };
}

export const DELIVERY_STATE_BADGES: Readonly<Partial<Record<DeliveryStateV1, { readonly label: string; readonly tone: string }>>> = Object.freeze({
  assigned: { label: "Asignada", tone: "bg-bg text-text-muted" },
  en_route: { label: "En ruta", tone: "bg-accent-soft text-accent" },
  delivered: { label: "Entregada", tone: "bg-success-bg text-text" },
  failed: { label: "Fallida", tone: "bg-error-bg text-text" },
});
