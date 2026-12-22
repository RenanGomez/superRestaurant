/**
 * Read model and "mark ready" plan of the kitchen board (`/app/orders/panel`). Everything comes from
 * existing API reads: the branch work tray (which orders have kitchen work), each order's detail
 * (lines, sizes, halves, notes and the server's own `availableActions`) and the KDS ticket queue per
 * station (when each line reached the kitchen). Item states and transitions are the server's.
 */
import {
  parseKdsTicketListV1,
  type BranchOrderWorkCursorV1,
  type BranchOrderWorkItemV1,
  type BranchScope,
  type KdsTicketListV1,
  type OrderDetailItemV1,
  type OrderDetailV1,
} from "@super-restaurant/shared-types";
import type { BranchOrderTrayRequestResult } from "./branch-order-work-tray.js";
import { halfTicketLines } from "./line-halves";
import type { OrderDetailRequestResult, OrderMutationRequestResult } from "./order-detail.js";

/** Same age thresholds as `apps/kds`. */
export const WARN_AFTER_MINUTES = 10;
export const LATE_AFTER_MINUTES = 20;
const MAX_TRAY_PAGES = 5;
const DETAIL_CONCURRENCY = 6;

export interface KitchenLine {
  readonly orderItemId: string;
  readonly status: "sent" | "preparing" | "ready";
  readonly quantity: number;
  readonly name: string;
  readonly variantName: string | null;
  readonly halves: readonly { readonly title: string; readonly details: readonly string[] }[];
  readonly modifiers: readonly {
    readonly name: string;
    readonly quantity: number;
    readonly children: readonly { readonly name: string; readonly quantity: number }[];
  }[];
  readonly note: string | null;
  /** From the line's own server-computed actions; never derived from the role on the client. */
  readonly canMarkReady: boolean;
}

export interface KitchenOrder {
  readonly orderId: string;
  readonly version: number;
  readonly folio: string;
  readonly channel: OrderDetailV1["channel"];
  readonly tableId: string | null;
  readonly accountLabel: string | null;
  /** Oldest moment a still-unfinished line has been waiting since. */
  readonly queuedAt: string;
  /** `"created"` when the kitchen queue gave no send time and the order's creation time is shown. */
  readonly queuedSource: "kitchen" | "created";
  readonly lines: readonly KitchenLine[];
}

export type KitchenBoardResult =
  | { readonly ok: true; readonly orders: readonly KitchenOrder[]; readonly truncated: boolean; readonly serverNow: string }
  | { readonly ok: false; readonly error: "denied" | "invalid" | "unavailable" };

export interface KitchenBoardReads {
  readonly tray: (cursor: BranchOrderWorkCursorV1 | null) => Promise<BranchOrderTrayRequestResult>;
  readonly detail: (orderId: string) => Promise<OrderDetailRequestResult>;
  /** `undefined` when unavailable: the board then falls back to the order's creation time. */
  readonly tickets: (stationId: string) => Promise<KdsTicketListV1 | undefined>;
}

export async function requestKdsTickets(
  token: string,
  baseUrl: string,
  scope: BranchScope,
  stationId: string,
): Promise<KdsTicketListV1 | undefined> {
  try {
    const query = new URLSearchParams({ branchId: scope.branchId, restaurantId: scope.restaurantId, stationId });
    const response = await fetch(`${baseUrl}/api/v1/kds/tickets?${query.toString()}`, {
      cache: "no-store",
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return undefined;
    const value = parseKdsTicketListV1(await response.json());
    if (value === undefined || value.stationId !== stationId
      || value.scope.restaurantId !== scope.restaurantId || value.scope.branchId !== scope.branchId) return undefined;
    return value;
  } catch {
    return undefined;
  }
}

const isKitchenLine = (item: OrderDetailItemV1): item is OrderDetailItemV1 & { readonly status: KitchenLine["status"] } =>
  item.status === "sent" || item.status === "preparing" || item.status === "ready";

export function isUnfinished(line: KitchenLine): boolean {
  return line.status !== "ready";
}

function toLine(item: OrderDetailItemV1 & { readonly status: KitchenLine["status"] }): KitchenLine {
  const modifierIds = new Set(item.modifiers.map((modifier) => modifier.modifierId));
  const isChild = (modifier: (typeof item.modifiers)[number]) =>
    modifier.parentModifierId !== undefined && modifierIds.has(modifier.parentModifierId);
  return {
    canMarkReady: item.availableActions.includes("markReady"),
    halves: (item.fractionBreakdown ?? []).map(halfTicketLines),
    modifiers: item.modifiers.filter((modifier) => !isChild(modifier)).map((modifier) => ({
      children: item.modifiers.filter((child) => isChild(child) && child.parentModifierId === modifier.modifierId)
        .map(({ name, quantity }) => ({ name, quantity })),
      name: modifier.name,
      quantity: modifier.quantity,
    })),
    name: item.name,
    note: item.note,
    orderItemId: item.orderItemId,
    quantity: item.quantity,
    status: item.status,
    variantName: item.variantName ?? null,
  };
}

/** Oldest first; an order stays on the board while at least one line is sent or preparing. */
export function buildKitchenOrders(
  entries: readonly { readonly tray: BranchOrderWorkItemV1; readonly detail: OrderDetailV1 }[],
  queuedAtByItem: ReadonlyMap<string, string>,
): readonly KitchenOrder[] {
  const orders: KitchenOrder[] = [];
  for (const { tray, detail } of entries) {
    if (detail.status === "closed" || detail.status === "cancelled") continue;
    const lines = detail.items.filter(isKitchenLine).map(toLine);
    const unfinished = lines.filter(isUnfinished);
    if (unfinished.length === 0) continue;
    const kitchenTimes = unfinished
      .map((line) => queuedAtByItem.get(line.orderItemId))
      .filter((value): value is string => value !== undefined)
      .sort((left, right) => Date.parse(left) - Date.parse(right));
    const queuedAt = kitchenTimes[0] ?? tray.createdAt;
    orders.push({
      accountLabel: detail.accountLabel,
      channel: detail.channel,
      folio: detail.shortFolio ?? detail.orderId.slice(0, 8).toUpperCase(),
      lines,
      orderId: detail.orderId,
      queuedAt,
      queuedSource: kitchenTimes.length > 0 ? "kitchen" : "created",
      tableId: detail.tableId,
      version: detail.version,
    });
  }
  return orders.sort((left, right) => Date.parse(left.queuedAt) - Date.parse(right.queuedAt)
    || left.orderId.localeCompare(right.orderId));
}

/** Any failed read fails the whole load, so an order can never silently drop off the board. */
export async function loadKitchenBoard(
  reads: KitchenBoardReads,
  now: () => Date = () => new Date(),
): Promise<KitchenBoardResult> {
  const trayItems: BranchOrderWorkItemV1[] = [];
  let cursor: BranchOrderWorkCursorV1 | null = null;
  for (let page = 0; page < MAX_TRAY_PAGES; page += 1) {
    const result = await reads.tray(cursor);
    if (!result.ok) return { error: result.error, ok: false };
    trayItems.push(...result.value.items.filter((item) =>
      item.preparation === "queued" || item.preparation === "preparing" || item.preparation === "partially_ready"));
    cursor = result.value.nextCursor;
    if (cursor === null) break;
  }
  const entries: { tray: BranchOrderWorkItemV1; detail: OrderDetailV1 }[] = [];
  for (let index = 0; index < trayItems.length; index += DETAIL_CONCURRENCY) {
    const chunk = trayItems.slice(index, index + DETAIL_CONCURRENCY);
    const results = await Promise.all(chunk.map(async (tray) => ({ result: await reads.detail(tray.orderId), tray })));
    for (const { result, tray } of results) {
      if (!result.ok) {
        if (result.error === "not_found") continue;
        return { error: result.error === "denied" ? "denied" : "unavailable", ok: false };
      }
      entries.push({ detail: result.value, tray });
    }
  }
  const stationIds = [...new Set(entries.flatMap(({ detail }) => detail.items
    .filter((item) => (item.status === "sent" || item.status === "preparing") && item.stationId !== null && item.stationId !== undefined)
    .map((item) => item.stationId as string)))];
  const ticketLists = await Promise.all(stationIds.map((stationId) => reads.tickets(stationId)));
  const queuedAtByItem = new Map<string, string>();
  for (const list of ticketLists) {
    for (const ticket of list?.tickets ?? []) queuedAtByItem.set(ticket.orderItemId, ticket.queuedAt);
  }
  return {
    ok: true,
    orders: buildKitchenOrders(entries, queuedAtByItem),
    serverNow: now().toISOString(),
    truncated: cursor !== null,
  };
}

export type KitchenUrgency = "normal" | "warn" | "late";

export function kitchenUrgency(queuedAt: string, now: number): KitchenUrgency {
  const ageMinutes = Math.max(0, now - Date.parse(queuedAt)) / 60_000;
  return ageMinutes >= LATE_AFTER_MINUTES ? "late" : ageMinutes >= WARN_AFTER_MINUTES ? "warn" : "normal";
}

/** `m:ss` under an hour, `h h mm min` beyond, and `d d h h` from 24 hours onward. */
export function kitchenElapsed(queuedAt: string, now: number): string {
  const elapsedSeconds = Math.max(0, Math.floor((now - Date.parse(queuedAt)) / 1_000));
  const hours = Math.floor(elapsedSeconds / 3_600);
  const minutes = Math.floor((elapsedSeconds % 3_600) / 60);
  if (hours >= 24) return `${Math.floor(hours / 24)} d ${hours % 24} h`;
  if (hours > 0) return `${hours} h ${minutes.toString().padStart(2, "0")} min`;
  return `${minutes}:${(elapsedSeconds % 60).toString().padStart(2, "0")}`;
}

/**
 * Sends the existing transitions for every unfinished line the server offers `markReady` on. The
 * lifecycle has no `sent` -> `ready` shortcut, so a `sent` line goes through `preparing` first. Each
 * response's version chains the next command; the first failure stops the batch.
 */
export async function markKitchenOrderReady(
  order: KitchenOrder,
  transition: (
    orderItemId: string,
    expectedVersion: number,
    to: "preparing" | "ready",
  ) => Promise<OrderMutationRequestResult>,
): Promise<OrderMutationRequestResult> {
  let version = order.version;
  for (const line of order.lines) {
    if (!isUnfinished(line) || !line.canMarkReady) continue;
    if (line.status === "sent") {
      const preparing = await transition(line.orderItemId, version, "preparing");
      if (!preparing.ok) return preparing;
      version = preparing.version;
    }
    const ready = await transition(line.orderItemId, version, "ready");
    if (!ready.ok) return ready;
    version = ready.version;
  }
  return { ok: true, version };
}
