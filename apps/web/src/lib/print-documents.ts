import type { OrderDetailV1, OrderPaymentV1, PaymentCollectionSummaryV1 } from "@super-restaurant/shared-types";
import { formatMinorUnits } from "./branch-order-work-tray";
import { lineHalvesView } from "./line-halves";

export interface PrintDocument {
  readonly title: string;
  readonly lines: readonly string[];
}

/** Exact marker that must appear on any ticket printed for an operation not yet synced (M2). */
export const PENDING_SYNC_TICKET_MARKER = "Pendiente de sincronizar (solo este dispositivo)";

/**
 * Returns a copy of a ticket/comanda document explicitly marked as pending sync. Offline Web POS
 * printing must always go through this helper so the paper never claims a cross-device delivery.
 */
export function markDocumentPendingSync(document: PrintDocument): PrintDocument {
  return {
    lines: [PENDING_SYNC_TICKET_MARKER, ...document.lines],
    title: document.title,
  };
}

type PrintedPayment = Pick<
  OrderPaymentV1,
  "method" | "amountMinor" | "tipMinor" | "tenderedAmountMinor" | "changeMinor" | "transferReference"
>;

export interface PrintHeader {
  readonly restaurantName: string;
  readonly branchName: string;
}

/** The server's `shortFolio` when present (same first-8-characters rule), else the same derivation from the id. */
const shortFolio = (order: OrderDetailV1) => order.shortFolio ?? order.orderId.slice(0, 8).toUpperCase();
const METHOD_LABELS = { cash: "Efectivo", transfer: "Transferencia", card_manual: "Tarjeta" } as const;

const tableLine = (order: OrderDetailV1, tableName?: string, accountLabel?: string | null): string[] => {
  const account = (accountLabel !== undefined ? accountLabel : order.accountLabel)?.trim();
  const hasAccount = account !== undefined && account !== null && account.length > 0;
  if (order.tableId !== null) {
    const rawTable = tableName?.trim();
    const baseTable = rawTable && rawTable.length > 0 ? rawTable : "Mesa";
    if (hasAccount && !baseTable.includes(`· ${account}`)) {
      return [`Mesa: ${baseTable} · ${account}`];
    }
    return [`Mesa: ${baseTable}`];
  }
  if (hasAccount) {
    return [`Cuenta: ${account}`];
  }
  return [];
};

const context = (order: OrderDetailV1, tableName?: string, accountLabel?: string | null): string[] => [
  `Orden ${shortFolio(order)}`,
  `Canal: ${order.fulfillment.channel}`,
  ...tableLine(order, tableName, accountLabel),
  ...(order.fulfillment.customerLabel === null ? [] : [`Cliente: ${order.fulfillment.customerLabel}`]),
  ...(order.createdAt === null ? [] : [`Hora: ${new Intl.DateTimeFormat("es-MX", { dateStyle: "short", timeStyle: "short", timeZone: order.timeZone }).format(new Date(order.createdAt))}`]),
];

/** One line per modifier; a package component's own modifiers go right below it, further indented. */
const kitchenModifierLines = (modifiers: OrderDetailV1["items"][number]["modifiers"]): string[] => {
  const ids = new Set(modifiers.map((modifier) => modifier.modifierId));
  const isChild = (modifier: (typeof modifiers)[number]) =>
    modifier.parentModifierId !== undefined && ids.has(modifier.parentModifierId);
  return modifiers.filter((modifier) => !isChild(modifier)).flatMap((parent) => [
    `  ${parent.quantity} × ${parent.name}`,
    ...modifiers.filter((child) => isChild(child) && child.parentModifierId === parent.modifierId)
      .map((child) => `      ${child.quantity} × ${child.name}`),
  ]);
};

/** `stationId` is read only when the authorized detail projection actually carries it. */
export function buildKitchenDocuments(order: OrderDetailV1, tableName?: string, accountLabel?: string | null): readonly PrintDocument[] {
  const groups = new Map<string, string[]>();
  for (const item of order.items) {
    if (item.status !== "sent" && item.status !== "preparing" && item.status !== "ready" && item.status !== "delivered") continue;
    const stationId = "stationId" in item && typeof item.stationId === "string" ? item.stationId : "Sin estación asignada";
    const lines = groups.get(stationId) ?? [];
    lines.push(`${item.quantity} × ${item.name}${item.variantName ? ` · ${item.variantName}` : ""}`);
    for (const section of lineHalvesView(item.fractionBreakdown ?? [], item.name).sections) {
      lines.push(...(section.title === null ? [] : [section.title]), ...section.details.map((text) => `  ${text}`));
    }
    lines.push(...kitchenModifierLines(item.modifiers));
    if (item.note) lines.push(`Nota: ${item.note}`);
    groups.set(stationId, lines);
  }
  return [...groups].map(([station, lines]) => ({ title: `Comanda · ${station}`, lines: [...context(order, tableName, accountLabel), "", ...lines] }));
}

/** Shows only amounts returned by the server. A payment summary represents one captured payment. */
export function buildCustomerTicket(
  order: OrderDetailV1, payments: readonly PaymentCollectionSummaryV1[], header: PrintHeader, tableName?: string, accountLabel?: string | null,
): PrintDocument {
  const money = (minor: number) => formatMinorUnits(minor, order.currency);
  const lines = [header.restaurantName, header.branchName, ...context(order, tableName, accountLabel), ""];
  for (const item of order.items) {
    if (item.status === "cancelled") continue;
    lines.push(`${item.quantity} × ${item.name}${item.variantName ? ` · ${item.variantName}` : ""}  ${money(item.lineTotalMinor)}`);
    for (const section of lineHalvesView(item.fractionBreakdown ?? [], item.name).sections) {
      // Without a half title the picks hang straight from the product, like its modifiers.
      const indent = section.title === null ? "  " : "    ";
      lines.push(...(section.title === null ? [] : [`  ${section.title}`]), ...section.details.map((text) => `${indent}${text}`));
    }
    lines.push(...item.modifiers.map((modifier) => `  ${modifier.quantity} × ${modifier.name}`));
  }
  lines.push("", `Productos (IVA incluido si aplica): ${money(order.totals.itemsTotalMinor)}`);
  if (order.totals.deliveryChargeMinor !== 0) lines.push(`Envío: ${money(order.totals.deliveryChargeMinor)}`);
  if (order.totals.tipMinor !== 0) lines.push(`Propina: ${money(order.totals.tipMinor)}`);
  lines.push(`Total: ${money(order.totals.totalMinor)}`);
  const ofOrder = payments.filter((entry) => entry.orderId === order.orderId && entry.scope.branchId === order.scope.branchId && entry.scope.restaurantId === order.scope.restaurantId);
  // The just-collected receipt (it carries the server balance) wins; otherwise the detail's own captured payments.
  const listed: readonly PrintedPayment[] = ofOrder.length > 0 ? ofOrder : order.payments;
  for (const payment of listed) {
    lines.push(`${METHOD_LABELS[payment.method]}: ${money(payment.amountMinor)}`);
    if (payment.tipMinor > 0) lines.push(`Propina del pago: ${money(payment.tipMinor)}`);
    if (payment.tenderedAmountMinor !== null) lines.push(`Recibido: ${money(payment.tenderedAmountMinor)}`);
    if (payment.changeMinor !== null) lines.push(`Cambio: ${money(payment.changeMinor)}`);
    if (payment.transferReference) lines.push(`Referencia: ${payment.transferReference}`);
  }
  // The balance is only ever the server's figure; the detail's payments carry none, so none is derived here.
  const latest = ofOrder.at(-1);
  if (latest !== undefined) lines.push(`Saldo: ${money(latest.remainingBalanceMinor)}`);
  else if (order.payments.length === 0) {
    lines.push(order.shortFolio === null ? "Pagos y saldo no disponibles en este detalle" : "Sin pagos registrados");
  }
  lines.push("", "Gracias");
  return { title: "Ticket de cliente", lines };
}
