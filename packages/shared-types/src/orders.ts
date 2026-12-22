import type { BranchScope } from "./index.js";
import { parseOrderDeliveryV1, type OrderDeliveryV1 } from "./deliveries.js";
import { SIMPLE_PAYMENT_METHODS, type SimplePaymentMethodV1 } from "./payments.js";
import { parseKdsEventV1 } from "./realtime.js";
import {
  parseLineFractionV1,
  parseFractionHalfProjectionV1,
  type LineFractionV1,
  type FractionHalfProjectionV1,
} from "./line-fraction.js";

export const ORDER_COMMAND_SCHEMA_VERSION = 1 as const;
export const CREATE_ORDER_COMMAND_V2_SCHEMA_VERSION = 2 as const;
export const ACTIVE_TABLE_ORDER_LIST_V2_SCHEMA_VERSION = 2 as const;
export const MAX_ORDER_ITEM_MODIFIER_GROUPS = 50 as const;
export const MAX_SEND_ORDER_TO_KITCHEN_ITEM_IDS = 200 as const;
export const ORDER_CHANNELS = Object.freeze(["table", "counter", "takeout", "delivery"] as const);
export const ORDER_ITEM_FORWARD_STATUSES = Object.freeze(["sent", "preparing", "ready", "delivered"] as const);
export const ORDER_ITEM_STATUSES = Object.freeze(["pending", "sent", "preparing", "ready", "delivered", "cancelled"] as const);
export const ORDER_STATUSES = Object.freeze(["draft", "open", "partially_paid", "paid", "closed", "cancelled"] as const);
export const ACTIVE_TABLE_ORDER_STATUSES = Object.freeze(["draft", "open", "partially_paid"] as const);

export type OrderChannelV1 = (typeof ORDER_CHANNELS)[number];
export type OrderItemForwardStatusV1 = (typeof ORDER_ITEM_FORWARD_STATUSES)[number];

export interface OrderAuditInputV1 {
  readonly deviceId: string;
  readonly eventId: string;
  readonly idempotencyKey: string;
  readonly occurredAt: string;
}

export interface CreateOrderCommandV1 extends OrderAuditInputV1 {
  readonly channel: OrderChannelV1;
  readonly currency: string;
  readonly orderId: string;
  readonly schemaVersion: typeof ORDER_COMMAND_SCHEMA_VERSION;
  readonly scope: BranchScope;
  readonly tableId: string | null;
  readonly timeZone: string;
}

/**
 * Additive mobile command: v1 remains valid for existing clients, while v2 binds a new order to an
 * operational shift. `shiftId: null` (tables-board) means the operator never picks a shift: the
 * server resolves the branch's single open operational shift and rejects with a conflict if none
 * is open, instead of trusting a client-supplied id.
 */
export interface CreateOrderCommandV2 extends Omit<CreateOrderCommandV1, "schemaVersion"> {
  readonly schemaVersion: typeof CREATE_ORDER_COMMAND_V2_SCHEMA_VERSION;
  readonly shiftId: string | null;
}

export interface ActiveTableOrderSummaryV1 {
  readonly itemCount: number;
  readonly orderId: string;
  readonly shiftId: string | null;
  readonly status: (typeof ACTIVE_TABLE_ORDER_STATUSES)[number];
  readonly tableId: string;
  readonly updatedAt: string;
  readonly version: number;
}

export interface ActiveTableOrderListV1 {
  readonly orders: readonly ActiveTableOrderSummaryV1[];
  readonly schemaVersion: typeof ORDER_COMMAND_SCHEMA_VERSION;
  readonly scope: BranchScope;
  readonly tableId: string;
}

export interface ActiveTableOrderMoneyV1 {
  readonly amountMinor: number;
  readonly currency: string;
}

export interface ActiveTableOrderModifierV1 {
  readonly groupId: string | null;
  readonly groupName: string | null;
  readonly optionId: string;
  readonly optionName: string;
  readonly quantity: number;
  readonly unitPrice: ActiveTableOrderMoneyV1;
}

export interface ActiveTableOrderItemV1 {
  readonly modifiers: readonly ActiveTableOrderModifierV1[];
  readonly orderItemId: string;
  readonly productId: string;
  readonly productName: string;
  readonly quantity: number;
  readonly status: (typeof ORDER_ITEM_STATUSES)[number];
  readonly unit: string;
  readonly unitPrice: ActiveTableOrderMoneyV1;
}

export interface ActiveTableOrderSummaryV2 extends ActiveTableOrderSummaryV1 {
  readonly currency: string;
  readonly items: readonly ActiveTableOrderItemV1[];
}

export interface ActiveTableOrderListV2 {
  readonly orders: readonly ActiveTableOrderSummaryV2[];
  readonly schemaVersion: typeof ACTIVE_TABLE_ORDER_LIST_V2_SCHEMA_VERSION;
  readonly scope: BranchScope;
  readonly tableId: string;
}

export const TABLE_BOARD_SCHEMA_VERSION = 1 as const;
export const MAX_TABLE_BOARD_TABLES = 50_000 as const;
export const TABLE_BOARD_ORDER_STATUSES = Object.freeze(["draft", "open", "partially_paid"] as const);

export interface TableBoardActiveOrderV1 {
  readonly accountLabel: string | null;
  readonly openedAt: string;
  readonly orderId: string;
  readonly status: (typeof TABLE_BOARD_ORDER_STATUSES)[number];
  readonly version: number;
  readonly waiterUserId: string | null;
}

export interface TableBoardTableV1 {
  readonly activeOrders: readonly TableBoardActiveOrderV1[];
  readonly status: "free" | "occupied";
  readonly tableId: string;
}

/** An active order whose table is no longer in the layout (soft-deleted): it must stay visible. */
export interface TableBoardUnassignedOrderV1 extends TableBoardActiveOrderV1 {
  readonly tableId: string;
}

export interface TableBoardV1 {
  readonly schemaVersion: typeof TABLE_BOARD_SCHEMA_VERSION;
  readonly scope: BranchScope;
  readonly tables: readonly TableBoardTableV1[];
  readonly unassignedOrders: readonly TableBoardUnassignedOrderV1[];
}

export function parseTableBoardV1(value: unknown): TableBoardV1 | undefined {
  const record = exactRecord(value, ["schemaVersion", "scope", "tables", "unassignedOrders"]);
  if (record === undefined || own(record, "schemaVersion") !== TABLE_BOARD_SCHEMA_VERSION) return undefined;
  const scope = parseScope(own(record, "scope"));
  // Same ceiling the dining layout contract allows: 100 zones x 500 tables per zone.
  const rawTables = exactDenseArray(own(record, "tables"), MAX_TABLE_BOARD_TABLES);
  const rawUnassigned = exactDenseArray(own(record, "unassignedOrders"), 500);
  if (scope === undefined || rawTables === undefined || rawUnassigned === undefined) return undefined;
  const unassignedOrders: TableBoardUnassignedOrderV1[] = [];
  const unassignedIds = new Set<string>();
  for (const raw of rawUnassigned) {
    const order = parseTableBoardUnassignedOrderV1(raw);
    if (order === undefined || unassignedIds.has(order.orderId)) return undefined;
    unassignedIds.add(order.orderId);
    unassignedOrders.push(order);
  }
  const tables: TableBoardTableV1[] = [];
  const tableIds = new Set<string>();
  for (const raw of rawTables) {
    const table = parseTableBoardTableV1(raw);
    if (table === undefined || tableIds.has(table.tableId)) return undefined;
    tableIds.add(table.tableId);
    tables.push(table);
  }
  return Object.freeze({
    schemaVersion: TABLE_BOARD_SCHEMA_VERSION, scope, tables: Object.freeze(tables),
    unassignedOrders: Object.freeze(unassignedOrders),
  });
}

function parseTableBoardTableV1(value: unknown): TableBoardTableV1 | undefined {
  const record = exactRecord(value, ["tableId", "status", "activeOrders"]);
  if (record === undefined) return undefined;
  const tableId = uuid(own(record, "tableId"));
  const status = own(record, "status");
  const rawOrders = exactDenseArray(own(record, "activeOrders"), 500);
  if (
    tableId === undefined || (status !== "free" && status !== "occupied") || rawOrders === undefined
    || (status === "free") !== (rawOrders.length === 0)
  ) return undefined;
  const activeOrders: TableBoardActiveOrderV1[] = [];
  const orderIds = new Set<string>();
  for (const raw of rawOrders) {
    const order = parseTableBoardActiveOrderV1(raw);
    if (order === undefined || orderIds.has(order.orderId)) return undefined;
    orderIds.add(order.orderId);
    activeOrders.push(order);
  }
  return Object.freeze({ activeOrders: Object.freeze(activeOrders), status, tableId });
}

function parseTableBoardUnassignedOrderV1(value: unknown): TableBoardUnassignedOrderV1 | undefined {
  const record = exactRecordWithOptional(value, ["tableId", "orderId", "status", "version", "waiterUserId", "openedAt"], ["accountLabel"]);
  if (record === undefined) return undefined;
  const tableId = uuid(own(record, "tableId"));
  const { tableId: _ignored, ...rest } = record as Record<string, unknown>;
  void _ignored;
  const order = parseTableBoardActiveOrderV1(rest);
  return tableId === undefined || order === undefined ? undefined : Object.freeze({ ...order, tableId });
}

function parseTableBoardActiveOrderV1(value: unknown): TableBoardActiveOrderV1 | undefined {
  const record = exactRecordWithOptional(value, ["orderId", "status", "version", "waiterUserId", "openedAt"], ["accountLabel"]);
  if (record === undefined) return undefined;
  const orderId = uuid(own(record, "orderId"));
  const status = own(record, "status");
  const version = integer(own(record, "version"), 1, Number.MAX_SAFE_INTEGER);
  const rawWaiterUserId = own(record, "waiterUserId");
  const waiterUserId = rawWaiterUserId === null ? null : uuid(rawWaiterUserId);
  const openedAt = timestamp(own(record, "openedAt"));
  const rawAccountLabel = Object.hasOwn(record, "accountLabel") ? own(record, "accountLabel") : null;
  const accountLabel = rawAccountLabel === null ? null : text(rawAccountLabel, 1, 60);
  return orderId === undefined || typeof status !== "string"
    || !(TABLE_BOARD_ORDER_STATUSES as readonly string[]).includes(status)
    || version === undefined || waiterUserId === undefined || openedAt === undefined || accountLabel === undefined
    ? undefined
    : Object.freeze({
      accountLabel, openedAt, orderId, status: status as TableBoardActiveOrderV1["status"], version, waiterUserId,
    });
}

export interface ModifierOptionSelectionV1 {
  readonly optionId: string;
  readonly quantity: number;
}

export interface ModifierGroupSelectionV1 {
  readonly groupId: string;
  readonly selections: readonly ModifierOptionSelectionV1[];
}

export interface AddOrderItemCommandV1 extends OrderAuditInputV1 {
  readonly expectedVersion: number;
  readonly modifierGroups: readonly ModifierGroupSelectionV1[];
  readonly orderId: string;
  readonly orderItemId: string;
  readonly productId: string;
  readonly quantity: number;
  readonly schemaVersion: typeof ORDER_COMMAND_SCHEMA_VERSION;
  readonly scope: BranchScope;
  /** Optional on input; the parsed output always carries it (`null` when absent). Required by the server for sized products. */
  readonly variantId?: string | null;
  /** Optional preparation note frozen with the line (<= 500, no control characters). */
  readonly note?: string | null;
  /** Optional half-and-half split of a sized product; the parsed output always carries it (`null` when absent). */
  readonly fraction?: LineFractionV1 | null;
}

export interface OpenOrderCommandV1 extends OrderAuditInputV1 {
  readonly expectedVersion: number;
  readonly orderId: string;
  readonly schemaVersion: typeof ORDER_COMMAND_SCHEMA_VERSION;
  readonly scope: BranchScope;
}

/**
 * S9.1 web-order-actions: opens a draft order (if still draft) and transitions every currently
 * pending line to "sent" in one operator-facing command, instead of the client sequencing "open"
 * then one "transition" request per line itself -- which cannot resume cleanly after a lost
 * response mid-batch.
 */
export interface SendOrderToKitchenCommandV1 extends OrderAuditInputV1 {
  readonly expectedVersion: number;
  readonly orderId: string;
  readonly orderItemIds: readonly string[];
  readonly schemaVersion: typeof ORDER_COMMAND_SCHEMA_VERSION;
  readonly scope: BranchScope;
}

export interface TransitionOrderItemCommandV1 extends OrderAuditInputV1 {
  readonly expectedVersion: number;
  readonly orderId: string;
  readonly orderItemId: string;
  readonly schemaVersion: typeof ORDER_COMMAND_SCHEMA_VERSION;
  readonly scope: BranchScope;
  readonly to: OrderItemForwardStatusV1;
}

export interface CancelOrderItemCommandV1 extends OrderAuditInputV1 {
  readonly expectedVersion: number;
  readonly orderId: string;
  readonly orderItemId: string;
  readonly reason: string;
  readonly schemaVersion: typeof ORDER_COMMAND_SCHEMA_VERSION;
  readonly scope: BranchScope;
}

/** tables-board: assigns or clears (`waiterUserId: null`) an order's waiter; the server validates
 * the waiter's own active membership at this exact branch and audits the change. */
export interface AssignOrderWaiterCommandV1 extends OrderAuditInputV1 {
  readonly expectedVersion: number;
  readonly orderId: string;
  readonly schemaVersion: typeof ORDER_COMMAND_SCHEMA_VERSION;
  readonly scope: BranchScope;
  readonly waiterUserId: string | null;
}

export interface AssignOrderWaiterResultV1 {
  readonly orderId: string;
  readonly replayed: boolean;
  readonly schemaVersion: typeof ORDER_COMMAND_SCHEMA_VERSION;
  readonly scope: BranchScope;
  readonly version: number;
  readonly waiterUserId: string | null;
}

/** Sets or clears the optional operator-facing name of a table account. An omitted label clears it. */
export interface SetOrderAccountLabelCommandV1 extends OrderAuditInputV1 {
  readonly accountLabel?: string | null;
  readonly expectedVersion: number;
  readonly orderId: string;
  readonly schemaVersion: typeof ORDER_COMMAND_SCHEMA_VERSION;
  readonly scope: BranchScope;
}

export interface SetOrderAccountLabelResultV1 {
  readonly accountLabel: string | null;
  readonly orderId: string;
  readonly replayed: boolean;
  readonly schemaVersion: typeof ORDER_COMMAND_SCHEMA_VERSION;
  readonly scope: BranchScope;
  readonly version: number;
}

export interface OrderMutationSummaryV1 {
  readonly kdsEvent: import("./realtime.js").KdsEventV1 | null;
  readonly orderId: string;
  readonly orderStatus: "draft" | "open" | "partially_paid" | "paid" | "closed" | "cancelled";
  readonly replayed: boolean;
  readonly schemaVersion: typeof ORDER_COMMAND_SCHEMA_VERSION;
  readonly scope: BranchScope;
  readonly version: number;
}

export const ORDER_DETAIL_SCHEMA_VERSION = 1 as const;
export const ORDER_DETAIL_ACTIONS = Object.freeze([
  "open", "sendToKitchen", "markReady", "markDelivered", "cancelItem", "checkout", "addItem", "cancelOrder",
] as const);

export type OrderDetailActionV1 = (typeof ORDER_DETAIL_ACTIONS)[number];

export interface OrderDetailRequestV1 {
  readonly schemaVersion: typeof ORDER_DETAIL_SCHEMA_VERSION;
  readonly scope: BranchScope;
  readonly orderId: string;
}

export interface OrderDetailModifierV1 {
  readonly modifierId: string;
  /** Additive. `modifierId` of the package component choice of this line that owns this modifier; omitted otherwise. */
  readonly parentModifierId?: string;
  readonly name: string;
  readonly quantity: number;
  readonly unitPriceMinor: number;
}

export interface OrderDetailItemV1 {
  readonly orderItemId: string;
  readonly status: (typeof ORDER_ITEM_STATUSES)[number];
  readonly name: string;
  /** Frozen station of the line (price snapshot); additive, `null` when an older server omits it. */
  readonly stationId?: string | null;
  /** Frozen size name for sized products; optional on input (older servers), `null` in normalized output. */
  readonly variantName?: string | null;
  /** `"halves"` for a half-and-half line; optional on input (older servers), `null` in normalized output. */
  readonly geometry?: "halves" | null;
  /** Frozen per-half flavor, price and modifiers for a half-and-half line; empty otherwise. */
  readonly fractionBreakdown?: readonly FractionHalfProjectionV1[];
  readonly quantity: number;
  readonly unitPriceMinor: number;
  readonly lineTotalMinor: number;
  readonly note: string | null;
  readonly modifiers: readonly OrderDetailModifierV1[];
  /**
   * Server-computed per line, from this line's own status plus the caller's granted roles --
   * `orders.cancel.pending` for a still-pending line vs. `orders.cancel.sent` once it reached KDS.
   * The order-level `OrderDetailV1.availableActions` only covers order-wide actions (open, send to
   * kitchen, checkout); a per-line action (cancelItem, markReady, markDelivered) is only ever read
   * from here, never inferred from the order-level list.
   */
  readonly availableActions: readonly OrderDetailActionV1[];
}

export interface OrderDetailTotalsV1 {
  readonly currency: string;
  /** Items after line/order discount and tax -- never delivery or tip. */
  readonly itemsTotalMinor: number;
  /**
   * Additive. Tax of the lines before any order-level discount (domain `taxTotal`); informational for printing,
   * never added to the total, and may exceed `itemsTotalMinor` when a large order discount applies.
   */
  readonly taxMinor?: number;
  readonly deliveryChargeMinor: number;
  readonly tipMinor: number;
  readonly totalMinor: number;
}

export interface OrderDetailPaymentIntentV1 {
  readonly method: "cash" | "card_manual" | "transfer";
  readonly tenderedAmountMinor: number | null;
  readonly tipMinor: number;
}

/** The delivery quote frozen when the capture was confirmed; never recomputed from current zones. */
export interface OrderDetailDeliveryQuoteV1 {
  readonly feeMinor: number;
  readonly promiseEnd: string | null;
  readonly promiseStart: string | null;
  readonly zoneId: string | null;
}

/**
 * Projected from the frozen fulfillment snapshot. `customerLabel`/`addressLabel` are `null` unless
 * the caller holds `customers.read` (server-decided). `paymentIntent`/`quote` are `null` when the
 * Order has no V2 snapshot. `quote` is additive and optional for older producers.
 */
export interface OrderDetailFulfillmentV1 {
  readonly quote?: OrderDetailDeliveryQuoteV1 | null;
  /** Additive. Only for `customers.read` roles or the courier assigned to the delivery. */
  readonly deliveryInstructions?: string | null;
  readonly channel: OrderChannelV1;
  readonly tableId: string | null;
  readonly customerLabel: string | null;
  readonly addressLabel: string | null;
  readonly paymentIntent: OrderDetailPaymentIntentV1 | null;
}

export interface OrderDetailV1 {
  readonly accountLabel: string | null;
  readonly schemaVersion: typeof ORDER_DETAIL_SCHEMA_VERSION;
  readonly scope: BranchScope;
  readonly orderId: string;
  readonly status: (typeof ORDER_STATUSES)[number];
  readonly channel: OrderChannelV1;
  readonly tableId: string | null;
  readonly currency: string;
  readonly timeZone: string;
  /**
   * `createdAt` is the Order row's own timestamp (server-read for the printed ticket); `null` only when the
   * receipt facts were unavailable. `updatedAt` is still `null`. Never invented client-side.
   */
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
  readonly version: number;
  readonly items: readonly OrderDetailItemV1[];
  readonly totals: OrderDetailTotalsV1;
  readonly fulfillment: OrderDetailFulfillmentV1;
  /** Additive: dispatch/settlement facts of a delivery Order; `null` for other channels or before assignment. */
  readonly delivery?: OrderDeliveryV1 | null;
  readonly availableActions: readonly OrderDetailActionV1[];
  /** Additive. Server-derived reading aid (first 8 characters of the Order id, upper case); not a unique key. `null` when absent. */
  readonly shortFolio: string | null;
  /** Additive. Captured payments of the Order, oldest first, for the printed ticket; `[]` when absent or none. */
  readonly payments: readonly OrderPaymentV1[];
}

/** One captured payment as printed on the ticket. Minor units only; `transferReference` only for a transfer. */
export interface OrderPaymentV1 {
  readonly paymentId: string;
  readonly method: SimplePaymentMethodV1;
  readonly amountMinor: number;
  readonly tipMinor: number;
  readonly tenderedAmountMinor: number | null;
  readonly changeMinor: number | null;
  readonly transferReference: string | null;
  readonly capturedAt: string;
  readonly capturedBy?: string | null;
}

export const ORDER_RECEIPT_DATA_SCHEMA_VERSION = 1 as const;
export const MAX_ORDER_RECEIPT_PAYMENTS = 200 as const;

/** The SQL `read_order_receipt_data` result. */
export interface OrderReceiptDataV1 {
  readonly schemaVersion: typeof ORDER_RECEIPT_DATA_SCHEMA_VERSION;
  readonly createdAt: string;
  readonly shortFolio: string;
  readonly payments: readonly OrderPaymentV1[];
}

export function parseOrderPaymentV1(value: unknown): OrderPaymentV1 | undefined {
  const record = exactRecordWithOptional(value, [
    "paymentId", "method", "amountMinor", "tipMinor", "tenderedAmountMinor", "changeMinor", "transferReference", "capturedAt",
  ], ["capturedBy"]);
  if (record === undefined) return undefined;
  const paymentId = uuid(own(record, "paymentId"));
  const method = own(record, "method");
  const amountMinor = integer(own(record, "amountMinor"), 1, Number.MAX_SAFE_INTEGER);
  const tipMinor = integer(own(record, "tipMinor"), 0, Number.MAX_SAFE_INTEGER);
  const rawTendered = own(record, "tenderedAmountMinor");
  const tenderedAmountMinor = rawTendered === null ? null : integer(rawTendered, 1, Number.MAX_SAFE_INTEGER);
  const rawChange = own(record, "changeMinor");
  const changeMinor = rawChange === null ? null : integer(rawChange, 0, Number.MAX_SAFE_INTEGER);
  const rawReference = own(record, "transferReference");
  const transferReference = rawReference === null ? null : text(rawReference, 1, 64);
  const capturedAt = timestamp(own(record, "capturedAt"));
  const rawCapturedBy = Object.hasOwn(record, "capturedBy") ? own(record, "capturedBy") : null;
  const capturedBy = rawCapturedBy === null ? null : uuid(rawCapturedBy);
  if (
    paymentId === undefined || typeof method !== "string" || !(SIMPLE_PAYMENT_METHODS as readonly string[]).includes(method)
    || amountMinor === undefined || tipMinor === undefined || tenderedAmountMinor === undefined || changeMinor === undefined
    || transferReference === undefined || capturedAt === undefined || capturedBy === undefined
    || (transferReference !== null && method !== "transfer")
    || (tenderedAmountMinor === null) !== (changeMinor === null)
    || (tenderedAmountMinor !== null && method !== "cash")
  ) return undefined;
  return Object.freeze({
    amountMinor, capturedAt, capturedBy, changeMinor, method: method as SimplePaymentMethodV1, paymentId, tenderedAmountMinor,
    tipMinor, transferReference,
  });
}

export function parseOrderReceiptDataV1(value: unknown): OrderReceiptDataV1 | undefined {
  const record = exactRecord(value, ["schemaVersion", "createdAt", "shortFolio", "payments"]);
  if (record === undefined || own(record, "schemaVersion") !== ORDER_RECEIPT_DATA_SCHEMA_VERSION) return undefined;
  const createdAt = timestamp(own(record, "createdAt"));
  const shortFolio = text(own(record, "shortFolio"), 1, 16);
  const raw = exactDenseArray(own(record, "payments"), MAX_ORDER_RECEIPT_PAYMENTS);
  if (createdAt === undefined || shortFolio === undefined || raw === undefined) return undefined;
  const payments: OrderPaymentV1[] = [];
  for (const entry of raw) {
    const payment = parseOrderPaymentV1(entry);
    if (payment === undefined) return undefined;
    payments.push(payment);
  }
  return Object.freeze({ createdAt, payments: Object.freeze(payments), schemaVersion: ORDER_RECEIPT_DATA_SCHEMA_VERSION, shortFolio });
}

export function parseOrderDetailRequestV1(value: unknown): OrderDetailRequestV1 | undefined {
  const record = exactRecord(value, ["schemaVersion", "scope", "orderId"]);
  if (record === undefined || own(record, "schemaVersion") !== ORDER_DETAIL_SCHEMA_VERSION) return undefined;
  const scope = parseScope(own(record, "scope"));
  const orderId = uuid(own(record, "orderId"));
  return scope === undefined || orderId === undefined
    ? undefined
    : Object.freeze({ orderId, schemaVersion: ORDER_DETAIL_SCHEMA_VERSION, scope });
}

export function parseOrderDetailV1(value: unknown): OrderDetailV1 | undefined {
  const record = exactRecordWithOptional(value, [
    "schemaVersion", "scope", "orderId", "status", "channel", "tableId", "currency", "timeZone",
    "createdAt", "updatedAt", "version", "items", "totals", "fulfillment", "availableActions",
  ], ["delivery", "shortFolio", "payments", "accountLabel"]);
  if (record === undefined || own(record, "schemaVersion") !== ORDER_DETAIL_SCHEMA_VERSION) return undefined;
  const scope = parseScope(own(record, "scope"));
  const orderId = uuid(own(record, "orderId"));
  const rawAccountLabel = Object.hasOwn(record, "accountLabel") ? own(record, "accountLabel") : null;
  const accountLabel = rawAccountLabel === null ? null : text(rawAccountLabel, 1, 60);
  const rawShortFolio = Object.hasOwn(record, "shortFolio") ? own(record, "shortFolio") : null;
  const shortFolio = rawShortFolio === null ? null : text(rawShortFolio, 1, 16);
  const rawPayments = Object.hasOwn(record, "payments") ? exactDenseArray(own(record, "payments"), MAX_ORDER_RECEIPT_PAYMENTS) : [];
  const parsedPayments = rawPayments?.map(parseOrderPaymentV1);
  const status = own(record, "status");
  const channel = own(record, "channel");
  const rawTableId = own(record, "tableId");
  const tableId = rawTableId === null ? null : uuid(rawTableId);
  const currency = text(own(record, "currency"), 3, 3);
  const timeZone = text(own(record, "timeZone"), 1, 100);
  const rawCreatedAt = own(record, "createdAt");
  const createdAt = rawCreatedAt === null ? null : timestamp(rawCreatedAt);
  const rawUpdatedAt = own(record, "updatedAt");
  const updatedAt = rawUpdatedAt === null ? null : timestamp(rawUpdatedAt);
  const version = integer(own(record, "version"), 1, Number.MAX_SAFE_INTEGER);
  const rawItems = exactDenseArray(own(record, "items"), 1_000);
  const totals = parseDetailTotals(own(record, "totals"));
  const fulfillment = parseDetailFulfillment(own(record, "fulfillment"), channel);
  const rawActions = exactDenseArray(own(record, "availableActions"), ORDER_DETAIL_ACTIONS.length);
  const hasDelivery = Object.hasOwn(record, "delivery");
  const rawDelivery = own(record, "delivery");
  const delivery = !hasDelivery || rawDelivery === null ? null : parseOrderDeliveryV1(rawDelivery);
  if (
    delivery === undefined
    || (delivery !== null && (scope === undefined || orderId === undefined || delivery.orderId !== orderId
      || delivery.scope.restaurantId !== scope.restaurantId || delivery.scope.branchId !== scope.branchId
      || channel !== "delivery"))
    || accountLabel === undefined || scope === undefined || orderId === undefined || typeof status !== "string"
    || !(ORDER_STATUSES as readonly string[]).includes(status) || typeof channel !== "string"
    || !(ORDER_CHANNELS as readonly string[]).includes(channel) || tableId === undefined
    || (channel === "table") !== (tableId !== null) || currency === undefined || timeZone === undefined
    || shortFolio === undefined || parsedPayments === undefined || parsedPayments.some((payment) => payment === undefined)
    || createdAt === undefined || updatedAt === undefined || version === undefined || rawItems === undefined
    || totals === undefined || fulfillment === undefined || rawActions === undefined
  ) return undefined;
  try { new Intl.DateTimeFormat("en", { timeZone }).format(); } catch { return undefined; }
  const items: OrderDetailItemV1[] = [];
  const itemIds = new Set<string>();
  for (const raw of rawItems) {
    const item = parseDetailItem(raw, currency);
    if (item === undefined || itemIds.has(item.orderItemId)) return undefined;
    itemIds.add(item.orderItemId);
    items.push(item);
  }
  const actions: OrderDetailActionV1[] = [];
  for (const raw of rawActions) {
    if (typeof raw !== "string" || !(ORDER_DETAIL_ACTIONS as readonly string[]).includes(raw) || actions.includes(raw as OrderDetailActionV1)) {
      return undefined;
    }
    actions.push(raw as OrderDetailActionV1);
  }
  return Object.freeze({
    accountLabel,
    availableActions: Object.freeze(actions),
    channel: channel as OrderChannelV1,
    createdAt,
    currency,
    ...(hasDelivery ? { delivery } : {}),
    fulfillment,
    items: Object.freeze(items),
    orderId,
    payments: Object.freeze(parsedPayments as OrderPaymentV1[]),
    schemaVersion: ORDER_DETAIL_SCHEMA_VERSION,
    scope,
    shortFolio,
    status: status as OrderDetailV1["status"],
    tableId,
    timeZone,
    totals,
    updatedAt,
    version,
  });
}

function parseDetailItem(value: unknown, currency: string): OrderDetailItemV1 | undefined {
  const required = [
    "orderItemId", "status", "name", "quantity", "unitPriceMinor", "lineTotalMinor", "note", "modifiers", "availableActions",
  ];
  const record = exactRecordWithOptional(value, required, ["variantName", "geometry", "fractionBreakdown", "stationId"]);
  if (record === undefined) return undefined;
  const rawStationId = Object.hasOwn(record, "stationId") ? own(record, "stationId") : null;
  const stationId = rawStationId === null ? null : text(rawStationId, 1, 200);
  if (stationId === undefined) return undefined;
  const rawVariantName = Object.hasOwn(record, "variantName") ? own(record, "variantName") : null;
  const variantName = rawVariantName === null ? null : text(rawVariantName, 1, 200);
  const rawGeometry = Object.hasOwn(record, "geometry") ? own(record, "geometry") : null;
  const geometry = rawGeometry === null || rawGeometry === "halves" ? rawGeometry : undefined;
  const rawHalves = Object.hasOwn(record, "fractionBreakdown") ? exactDenseArray(own(record, "fractionBreakdown"), 2) : [];
  const halves = rawHalves?.map(parseFractionHalfProjectionV1);
  if (geometry === undefined || halves === undefined || halves.some((half) => half === undefined)) return undefined;
  if ((geometry === "halves") !== (halves.length === 2)) return undefined;
  const orderItemId = uuid(own(record, "orderItemId"));
  const status = own(record, "status");
  const name = text(own(record, "name"), 1, 200);
  const quantity = integer(own(record, "quantity"), 1, 1_000);
  const unitPriceMinor = integer(own(record, "unitPriceMinor"), 0, Number.MAX_SAFE_INTEGER);
  const lineTotalMinor = integer(own(record, "lineTotalMinor"), 0, Number.MAX_SAFE_INTEGER);
  const rawNote = own(record, "note");
  const note = rawNote === null ? null : text(rawNote, 1, 500);
  const rawModifiers = exactDenseArray(own(record, "modifiers"), 5_000);
  const rawActions = exactDenseArray(own(record, "availableActions"), ORDER_DETAIL_ACTIONS.length);
  if (
    orderItemId === undefined || typeof status !== "string" || !(ORDER_ITEM_STATUSES as readonly string[]).includes(status)
    || name === undefined || quantity === undefined || unitPriceMinor === undefined || lineTotalMinor === undefined
    || note === undefined || rawModifiers === undefined || rawActions === undefined || variantName === undefined
  ) return undefined;
  const modifiers: OrderDetailModifierV1[] = [];
  for (const raw of rawModifiers) {
    const modifier = parseDetailModifier(raw);
    if (modifier === undefined) return undefined;
    modifiers.push(modifier);
  }
  const availableActions: OrderDetailActionV1[] = [];
  for (const raw of rawActions) {
    if (typeof raw !== "string" || !(ORDER_DETAIL_ACTIONS as readonly string[]).includes(raw) || availableActions.includes(raw as OrderDetailActionV1)) {
      return undefined;
    }
    availableActions.push(raw as OrderDetailActionV1);
  }
  void currency;
  return Object.freeze({
    availableActions: Object.freeze(availableActions), fractionBreakdown: Object.freeze(halves as FractionHalfProjectionV1[]),
    geometry, lineTotalMinor, modifiers: Object.freeze(modifiers),
    name, note, orderItemId, quantity, stationId, status: status as OrderDetailItemV1["status"], unitPriceMinor, variantName,
  });
}

function parseDetailModifier(value: unknown): OrderDetailModifierV1 | undefined {
  const record = exactRecordWithOptional(value, ["modifierId", "name", "quantity", "unitPriceMinor"], ["parentModifierId"]);
  if (record === undefined) return undefined;
  const hasParent = Object.hasOwn(record, "parentModifierId");
  const parentModifierId = hasParent ? uuid(own(record, "parentModifierId")) : undefined;
  if (hasParent && parentModifierId === undefined) return undefined;
  const modifierId = uuid(own(record, "modifierId"));
  const name = text(own(record, "name"), 1, 200);
  const quantity = integer(own(record, "quantity"), 1, 1_000);
  const unitPriceMinor = integer(own(record, "unitPriceMinor"), 0, Number.MAX_SAFE_INTEGER);
  return modifierId === undefined || name === undefined || quantity === undefined || unitPriceMinor === undefined
    ? undefined
    : Object.freeze({ modifierId, name, quantity, unitPriceMinor, ...(parentModifierId === undefined ? {} : { parentModifierId }) });
}

function parseDetailTotals(value: unknown): OrderDetailTotalsV1 | undefined {
  const record = exactRecordWithOptional(value, ["currency", "itemsTotalMinor", "deliveryChargeMinor", "tipMinor", "totalMinor"], ["taxMinor"]);
  if (record === undefined) return undefined;
  const hasTax = Object.hasOwn(record, "taxMinor");
  const taxMinor = hasTax ? integer(own(record, "taxMinor"), 0, Number.MAX_SAFE_INTEGER) : undefined;
  if (hasTax && taxMinor === undefined) return undefined;
  const currency = text(own(record, "currency"), 3, 3);
  const itemsTotalMinor = integer(own(record, "itemsTotalMinor"), 0, Number.MAX_SAFE_INTEGER);
  const deliveryChargeMinor = integer(own(record, "deliveryChargeMinor"), 0, Number.MAX_SAFE_INTEGER);
  const tipMinor = integer(own(record, "tipMinor"), 0, Number.MAX_SAFE_INTEGER);
  const totalMinor = integer(own(record, "totalMinor"), 0, Number.MAX_SAFE_INTEGER);
  if (
    currency === undefined || !/^[A-Z]{3}$/u.test(currency) || itemsTotalMinor === undefined
    || deliveryChargeMinor === undefined || tipMinor === undefined || totalMinor === undefined
    || itemsTotalMinor + deliveryChargeMinor + tipMinor !== totalMinor
  ) return undefined;
  return Object.freeze({ currency, deliveryChargeMinor, itemsTotalMinor, ...(taxMinor === undefined ? {} : { taxMinor }), tipMinor, totalMinor });
}

function parseDetailFulfillment(value: unknown, channel: unknown): OrderDetailFulfillmentV1 | undefined {
  const record = exactRecordWithOptional(
    value, ["channel", "tableId", "customerLabel", "addressLabel", "paymentIntent"], ["quote", "deliveryInstructions"],
  );
  if (record === undefined || own(record, "channel") !== channel) return undefined;
  const hasQuote = Object.hasOwn(record, "quote");
  const rawQuote = own(record, "quote");
  const quote = !hasQuote || rawQuote === null ? null : parseDetailQuote(rawQuote);
  if (quote === undefined) return undefined;
  const hasInstructions = Object.hasOwn(record, "deliveryInstructions");
  const rawInstructions = own(record, "deliveryInstructions");
  const deliveryInstructions = !hasInstructions || rawInstructions === null ? null : text(rawInstructions, 1, 500);
  if (deliveryInstructions === undefined) return undefined;
  const rawTableId = own(record, "tableId");
  const tableId = rawTableId === null ? null : uuid(rawTableId);
  const rawCustomerLabel = own(record, "customerLabel");
  const customerLabel = rawCustomerLabel === null ? null : text(rawCustomerLabel, 1, 160);
  const rawAddressLabel = own(record, "addressLabel");
  const addressLabel = rawAddressLabel === null ? null : text(rawAddressLabel, 1, 200);
  const rawPaymentIntent = own(record, "paymentIntent");
  const paymentIntent = rawPaymentIntent === null ? null : parseDetailPaymentIntent(rawPaymentIntent);
  if (
    typeof channel !== "string" || !(ORDER_CHANNELS as readonly string[]).includes(channel)
    || tableId === undefined || customerLabel === undefined || addressLabel === undefined || paymentIntent === undefined
  ) return undefined;
  return Object.freeze({
    addressLabel, channel: channel as OrderChannelV1, customerLabel, paymentIntent,
    ...(hasInstructions ? { deliveryInstructions } : {}), ...(hasQuote ? { quote } : {}), tableId,
  });
}

function parseDetailQuote(value: unknown): OrderDetailDeliveryQuoteV1 | undefined {
  const record = exactRecord(value, ["zoneId", "feeMinor", "promiseStart", "promiseEnd"]);
  if (record === undefined) return undefined;
  const rawZone = own(record, "zoneId");
  const zoneId = rawZone === null ? null : uuid(rawZone);
  const feeMinor = integer(own(record, "feeMinor"), 0, Number.MAX_SAFE_INTEGER);
  const rawStart = own(record, "promiseStart");
  const promiseStart = rawStart === null ? null : timestamp(rawStart);
  const rawEnd = own(record, "promiseEnd");
  const promiseEnd = rawEnd === null ? null : timestamp(rawEnd);
  return zoneId === undefined || feeMinor === undefined || promiseStart === undefined || promiseEnd === undefined
    ? undefined : Object.freeze({ feeMinor, promiseEnd, promiseStart, zoneId });
}

function exactRecordWithOptional(
  value: unknown,
  required: readonly string[],
  optional: readonly string[],
): Readonly<Record<string, unknown>> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  try {
    const present = optional.filter((key) => Object.hasOwn(value, key));
    return exactRecord(value, [...required, ...present]);
  } catch { return undefined; }
}

function parseDetailPaymentIntent(value: unknown): OrderDetailPaymentIntentV1 | undefined {
  const record = exactRecord(value, ["method", "tenderedAmountMinor", "tipMinor"]);
  if (record === undefined) return undefined;
  const method = own(record, "method");
  const rawTendered = own(record, "tenderedAmountMinor");
  const tenderedAmountMinor = rawTendered === null ? null : integer(rawTendered, 0, Number.MAX_SAFE_INTEGER);
  const tipMinor = integer(own(record, "tipMinor"), 0, Number.MAX_SAFE_INTEGER);
  return typeof method !== "string" || !["cash", "card_manual", "transfer"].includes(method)
    || tenderedAmountMinor === undefined || tipMinor === undefined
    ? undefined
    : Object.freeze({ method: method as OrderDetailPaymentIntentV1["method"], tenderedAmountMinor, tipMinor });
}

export function parseOrderMutationSummaryV1(value: unknown): OrderMutationSummaryV1 | undefined {
  const record = exactRecord(value, ["schemaVersion","scope","orderId","version","orderStatus","replayed","kdsEvent"]);
  if (record === undefined || own(record,"schemaVersion") !== ORDER_COMMAND_SCHEMA_VERSION) return undefined;
  const scope = parseScope(own(record,"scope"));
  const orderId = uuid(own(record,"orderId"));
  const version = integer(own(record,"version"), 1, Number.MAX_SAFE_INTEGER);
  const orderStatus = own(record,"orderStatus");
  const replayed = own(record,"replayed");
  const rawKdsEvent = own(record,"kdsEvent");
  const kdsEvent = rawKdsEvent === null ? null : parseKdsEventV1(rawKdsEvent);
  if (scope === undefined || orderId === undefined || version === undefined
    || typeof orderStatus !== "string" || !(ORDER_STATUSES as readonly string[]).includes(orderStatus)
    || typeof replayed !== "boolean" || kdsEvent === undefined) return undefined;
  if (kdsEvent !== null && (kdsEvent.scope.restaurantId !== scope.restaurantId
    || kdsEvent.scope.branchId !== scope.branchId || kdsEvent.orderId !== orderId)) return undefined;
  return Object.freeze({
    kdsEvent,
    orderId,
    orderStatus: orderStatus as OrderMutationSummaryV1["orderStatus"],
    replayed,
    schemaVersion: ORDER_COMMAND_SCHEMA_VERSION,
    scope,
    version,
  });
}

export function parseActiveTableOrderListV1(value: unknown): ActiveTableOrderListV1 | undefined {
  const record = exactRecord(value, ["schemaVersion", "scope", "tableId", "orders"]);
  if (record === undefined || own(record, "schemaVersion") !== ORDER_COMMAND_SCHEMA_VERSION) return undefined;
  const scope = parseScope(own(record, "scope"));
  const tableId = uuid(own(record, "tableId"));
  const rawOrders = exactDenseArray(own(record, "orders"), 100);
  if (scope === undefined || tableId === undefined || rawOrders === undefined) return undefined;
  const orders: ActiveTableOrderSummaryV1[] = [];
  const ids = new Set<string>();
  for (const value of rawOrders) {
    const order = parseActiveTableOrderSummaryV1(value, tableId);
    if (order === undefined || ids.has(order.orderId)) return undefined;
    ids.add(order.orderId);
    orders.push(order);
  }
  return Object.freeze({ orders: Object.freeze(orders), schemaVersion: ORDER_COMMAND_SCHEMA_VERSION, scope, tableId });
}

export function parseActiveTableOrderListV2(value: unknown): ActiveTableOrderListV2 | undefined {
  const record = exactRecord(value, ["schemaVersion", "scope", "tableId", "orders"]);
  if (record === undefined || own(record, "schemaVersion") !== ACTIVE_TABLE_ORDER_LIST_V2_SCHEMA_VERSION) return undefined;
  const scope = parseScope(own(record, "scope"));
  const tableId = uuid(own(record, "tableId"));
  const rawOrders = exactDenseArray(own(record, "orders"), 100);
  if (scope === undefined || tableId === undefined || rawOrders === undefined) return undefined;
  const orders: ActiveTableOrderSummaryV2[] = [];
  const ids = new Set<string>();
  for (const value of rawOrders) {
    const order = parseActiveTableOrderSummaryV2(value, tableId);
    if (order === undefined || ids.has(order.orderId)) return undefined;
    ids.add(order.orderId);
    orders.push(order);
  }
  return Object.freeze({
    orders: Object.freeze(orders),
    schemaVersion: ACTIVE_TABLE_ORDER_LIST_V2_SCHEMA_VERSION,
    scope,
    tableId,
  });
}

export function parseCreateOrderCommandV2(value: unknown): CreateOrderCommandV2 | undefined {
  const record = exactRecord(value, ["schemaVersion","scope","orderId","shiftId","channel","tableId","currency","timeZone","eventId","idempotencyKey","deviceId","occurredAt"]);
  if (record === undefined || own(record,"schemaVersion") !== CREATE_ORDER_COMMAND_V2_SCHEMA_VERSION) return undefined;
  const common = parseCommon(record);
  const scope = parseScope(own(record,"scope"));
  const orderId = uuid(own(record,"orderId"));
  const rawShiftId = own(record,"shiftId");
  const shiftId = rawShiftId === null ? null : uuid(rawShiftId);
  const channel = own(record,"channel");
  const tableValue = own(record,"tableId");
  const tableId = tableValue === null ? null : uuid(tableValue);
  const currency = text(own(record,"currency"),3,3);
  const timeZone = text(own(record,"timeZone"),1,100);
  if (common === undefined || scope === undefined || orderId === undefined || shiftId === undefined
    || typeof channel !== "string" || !(ORDER_CHANNELS as readonly string[]).includes(channel)
    || tableId === undefined || (channel === "table") !== (tableId !== null)
    || currency === undefined || !/^[A-Z]{3}$/u.test(currency) || timeZone === undefined) return undefined;
  try { new Intl.DateTimeFormat("en", { timeZone }).format(); } catch { return undefined; }
  return Object.freeze({
    ...common,
    channel: channel as OrderChannelV1,
    currency,
    orderId,
    schemaVersion: CREATE_ORDER_COMMAND_V2_SCHEMA_VERSION,
    scope,
    shiftId,
    tableId,
    timeZone,
  });
}

export function parseCreateOrderCommandV1(value: unknown): CreateOrderCommandV1 | undefined {
  const record = exactRecord(value, ["schemaVersion","scope","orderId","channel","tableId","currency","timeZone","eventId","idempotencyKey","deviceId","occurredAt"]);
  if (record === undefined || own(record,"schemaVersion") !== ORDER_COMMAND_SCHEMA_VERSION) return undefined;
  const common = parseCommon(record);
  const scope = parseScope(own(record,"scope"));
  const orderId = uuid(own(record,"orderId"));
  const channel = own(record,"channel");
  const tableValue = own(record,"tableId");
  const tableId = tableValue === null ? null : uuid(tableValue);
  const currency = text(own(record,"currency"),3,3);
  const timeZone = text(own(record,"timeZone"),1,100);
  if (common === undefined || scope === undefined || orderId === undefined || typeof channel !== "string"
    || !(ORDER_CHANNELS as readonly string[]).includes(channel) || tableId === undefined
    || (channel === "table") !== (tableId !== null) || currency === undefined || !/^[A-Z]{3}$/u.test(currency)
    || timeZone === undefined) return undefined;
  try { new Intl.DateTimeFormat("en", { timeZone }).format(); } catch { return undefined; }
  return Object.freeze({ ...common, channel: channel as OrderChannelV1, currency, orderId, schemaVersion: 1, scope, tableId, timeZone });
}

export function parseAddOrderItemCommandV1(value: unknown): AddOrderItemCommandV1 | undefined {
  const addKeys = ["schemaVersion","scope","orderId","expectedVersion","orderItemId","productId","quantity","modifierGroups","eventId","idempotencyKey","deviceId","occurredAt"];
  const record = exactRecordWithOptional(value, addKeys, ["variantId", "note", "fraction"]);
  if (record === undefined || own(record,"schemaVersion") !== 1) return undefined;
  const rawFraction = Object.hasOwn(record, "fraction") ? own(record, "fraction") : null;
  const fraction = rawFraction === null ? null : parseLineFractionV1(rawFraction);
  const rawVariantId = Object.hasOwn(record, "variantId") ? own(record, "variantId") : null;
  const variantId = rawVariantId === null ? null : uuid(rawVariantId);
  const rawNote = Object.hasOwn(record, "note") ? own(record, "note") : null;
  const note = rawNote === null ? null : text(rawNote, 1, 500);
  const common = parseCommon(record);
  const scope = parseScope(own(record,"scope"));
  const orderId = uuid(own(record,"orderId"));
  const orderItemId = uuid(own(record,"orderItemId"));
  const productId = uuid(own(record,"productId"));
  const expectedVersion = integer(own(record,"expectedVersion"),1,Number.MAX_SAFE_INTEGER);
  const quantity = integer(own(record,"quantity"),1,1_000);
  const modifierGroups = parseGroups(own(record,"modifierGroups"));
  return common === undefined || scope === undefined || orderId === undefined || orderItemId === undefined
    || productId === undefined || expectedVersion === undefined || quantity === undefined || modifierGroups === undefined
    || variantId === undefined || note === undefined || fraction === undefined
    ? undefined
    : Object.freeze({ ...common, expectedVersion, fraction, modifierGroups, note, orderId, orderItemId, productId, quantity, schemaVersion: 1, scope, variantId });
}

export function parseOpenOrderCommandV1(value: unknown): OpenOrderCommandV1 | undefined {
  const record = exactRecord(value, ["schemaVersion","scope","orderId","expectedVersion","eventId","idempotencyKey","deviceId","occurredAt"]);
  if (record === undefined || own(record,"schemaVersion") !== 1) return undefined;
  const common = parseCommon(record);
  const scope = parseScope(own(record,"scope"));
  const orderId = uuid(own(record,"orderId"));
  const expectedVersion = integer(own(record,"expectedVersion"),1,Number.MAX_SAFE_INTEGER);
  return common === undefined || scope === undefined || orderId === undefined || expectedVersion === undefined
    ? undefined : Object.freeze({ ...common, expectedVersion, orderId, schemaVersion: 1, scope });
}

export function parseSendOrderToKitchenCommandV1(value: unknown): SendOrderToKitchenCommandV1 | undefined {
  const record = exactRecord(value, ["schemaVersion","scope","orderId","orderItemIds","expectedVersion","eventId","idempotencyKey","deviceId","occurredAt"]);
  if (record === undefined || own(record,"schemaVersion") !== ORDER_COMMAND_SCHEMA_VERSION) return undefined;
  const common = parseCommon(record);
  const scope = parseScope(own(record,"scope"));
  const orderId = uuid(own(record,"orderId"));
  const orderItemIds = parseOrderItemIds(own(record,"orderItemIds"));
  const expectedVersion = integer(own(record,"expectedVersion"),1,Number.MAX_SAFE_INTEGER);
  return common === undefined || scope === undefined || orderId === undefined || orderItemIds === undefined || expectedVersion === undefined
    ? undefined : Object.freeze({ ...common, expectedVersion, orderId, orderItemIds, schemaVersion: ORDER_COMMAND_SCHEMA_VERSION, scope });
}

function parseOrderItemIds(value: unknown): readonly string[] | undefined {
  const array = exactDenseArray(value, MAX_SEND_ORDER_TO_KITCHEN_ITEM_IDS);
  if (array === undefined || array.length === 0) return undefined;
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const entry of array) {
    const id = uuid(entry);
    if (id === undefined || seen.has(id)) return undefined;
    seen.add(id);
    ids.push(id);
  }
  return Object.freeze(ids);
}

export function parseAssignOrderWaiterCommandV1(value: unknown): AssignOrderWaiterCommandV1 | undefined {
  const record = exactRecord(value, ["schemaVersion","scope","orderId","expectedVersion","waiterUserId","eventId","idempotencyKey","deviceId","occurredAt"]);
  if (record === undefined || own(record,"schemaVersion") !== ORDER_COMMAND_SCHEMA_VERSION) return undefined;
  const common = parseCommon(record);
  const scope = parseScope(own(record,"scope"));
  const orderId = uuid(own(record,"orderId"));
  const expectedVersion = integer(own(record,"expectedVersion"),1,Number.MAX_SAFE_INTEGER);
  const rawWaiterUserId = own(record,"waiterUserId");
  const waiterUserId = rawWaiterUserId === null ? null : uuid(rawWaiterUserId);
  return common === undefined || scope === undefined || orderId === undefined || expectedVersion === undefined
    || waiterUserId === undefined
    ? undefined
    : Object.freeze({ ...common, expectedVersion, orderId, schemaVersion: ORDER_COMMAND_SCHEMA_VERSION, scope, waiterUserId });
}

export function parseAssignOrderWaiterResultV1(value: unknown): AssignOrderWaiterResultV1 | undefined {
  const record = exactRecord(value, ["schemaVersion","scope","orderId","version","waiterUserId","replayed"]);
  if (record === undefined || own(record,"schemaVersion") !== ORDER_COMMAND_SCHEMA_VERSION) return undefined;
  const scope = parseScope(own(record,"scope"));
  const orderId = uuid(own(record,"orderId"));
  const version = integer(own(record,"version"), 1, Number.MAX_SAFE_INTEGER);
  const rawWaiterUserId = own(record,"waiterUserId");
  const waiterUserId = rawWaiterUserId === null ? null : uuid(rawWaiterUserId);
  const replayed = own(record,"replayed");
  return scope === undefined || orderId === undefined || version === undefined || waiterUserId === undefined
    || typeof replayed !== "boolean"
    ? undefined
    : Object.freeze({ orderId, replayed, schemaVersion: ORDER_COMMAND_SCHEMA_VERSION, scope, version, waiterUserId });
}

export function parseSetOrderAccountLabelCommandV1(value: unknown): SetOrderAccountLabelCommandV1 | undefined {
  const record = exactRecordWithOptional(value, [
    "schemaVersion", "scope", "orderId", "expectedVersion", "eventId", "idempotencyKey", "deviceId", "occurredAt",
  ], ["accountLabel"]);
  if (record === undefined || own(record, "schemaVersion") !== ORDER_COMMAND_SCHEMA_VERSION) return undefined;
  const common = parseCommon(record);
  const scope = parseScope(own(record, "scope"));
  const orderId = uuid(own(record, "orderId"));
  const expectedVersion = integer(own(record, "expectedVersion"), 1, Number.MAX_SAFE_INTEGER);
  const rawAccountLabel = Object.hasOwn(record, "accountLabel") ? own(record, "accountLabel") : null;
  const accountLabel = rawAccountLabel === null ? null : text(rawAccountLabel, 1, 60);
  return common === undefined || scope === undefined || orderId === undefined || expectedVersion === undefined
    || accountLabel === undefined
    ? undefined
    : Object.freeze({ ...common, accountLabel, expectedVersion, orderId, schemaVersion: ORDER_COMMAND_SCHEMA_VERSION, scope });
}

export function parseSetOrderAccountLabelResultV1(value: unknown): SetOrderAccountLabelResultV1 | undefined {
  const record = exactRecord(value, ["schemaVersion", "scope", "orderId", "version", "accountLabel", "replayed"]);
  if (record === undefined || own(record, "schemaVersion") !== ORDER_COMMAND_SCHEMA_VERSION) return undefined;
  const scope = parseScope(own(record, "scope"));
  const orderId = uuid(own(record, "orderId"));
  const version = integer(own(record, "version"), 1, Number.MAX_SAFE_INTEGER);
  const rawAccountLabel = own(record, "accountLabel");
  const accountLabel = rawAccountLabel === null ? null : text(rawAccountLabel, 1, 60);
  const replayed = own(record, "replayed");
  return scope === undefined || orderId === undefined || version === undefined || accountLabel === undefined
    || typeof replayed !== "boolean"
    ? undefined
    : Object.freeze({ accountLabel, orderId, replayed, schemaVersion: ORDER_COMMAND_SCHEMA_VERSION, scope, version });
}

export function parseTransitionOrderItemCommandV1(value: unknown): TransitionOrderItemCommandV1 | undefined {
  const record = exactRecord(value, ["schemaVersion","scope","orderId","expectedVersion","orderItemId","to","eventId","idempotencyKey","deviceId","occurredAt"]);
  if (record === undefined || own(record,"schemaVersion") !== 1) return undefined;
  const common = parseCommon(record);
  const scope = parseScope(own(record,"scope"));
  const orderId = uuid(own(record,"orderId"));
  const orderItemId = uuid(own(record,"orderItemId"));
  const expectedVersion = integer(own(record,"expectedVersion"),1,Number.MAX_SAFE_INTEGER);
  const to = own(record,"to");
  return common === undefined || scope === undefined || orderId === undefined || orderItemId === undefined
    || expectedVersion === undefined || typeof to !== "string" || !(ORDER_ITEM_FORWARD_STATUSES as readonly string[]).includes(to)
    ? undefined : Object.freeze({ ...common, expectedVersion, orderId, orderItemId, schemaVersion: 1, scope, to: to as OrderItemForwardStatusV1 });
}

export function parseCancelOrderItemCommandV1(value: unknown): CancelOrderItemCommandV1 | undefined {
  const record = exactRecord(value, ["schemaVersion","scope","orderId","expectedVersion","orderItemId","reason","eventId","idempotencyKey","deviceId","occurredAt"]);
  if (record === undefined || own(record,"schemaVersion") !== ORDER_COMMAND_SCHEMA_VERSION) return undefined;
  const common = parseCommon(record);
  const scope = parseScope(own(record,"scope"));
  const orderId = uuid(own(record,"orderId"));
  const orderItemId = uuid(own(record,"orderItemId"));
  const expectedVersion = integer(own(record,"expectedVersion"),1,Number.MAX_SAFE_INTEGER);
  const reason = text(own(record,"reason"),1,500);
  return common === undefined || scope === undefined || orderId === undefined || orderItemId === undefined
    || expectedVersion === undefined || reason === undefined
    ? undefined
    : Object.freeze({ ...common, expectedVersion, orderId, orderItemId, reason, schemaVersion: ORDER_COMMAND_SCHEMA_VERSION, scope });
}

function parseCommon(record: Readonly<Record<string, unknown>>): OrderAuditInputV1 | undefined {
  const eventId = uuid(own(record,"eventId"));
  const deviceId = uuid(own(record,"deviceId"));
  const idempotencyKey = text(own(record,"idempotencyKey"),1,200);
  const occurredAt = timestamp(own(record,"occurredAt"));
  return eventId === undefined || deviceId === undefined || idempotencyKey === undefined || occurredAt === undefined
    ? undefined : Object.freeze({ deviceId, eventId, idempotencyKey, occurredAt });
}

function parseActiveTableOrderSummaryV1(value: unknown, expectedTableId: string): ActiveTableOrderSummaryV1 | undefined {
  const record = exactRecord(value, ["orderId", "tableId", "shiftId", "status", "version", "itemCount", "updatedAt"]);
  if (record === undefined) return undefined;
  const orderId = uuid(own(record, "orderId"));
  const tableId = uuid(own(record, "tableId"));
  const rawShiftId = own(record, "shiftId");
  const shiftId = rawShiftId === null ? null : uuid(rawShiftId);
  const status = own(record, "status");
  const version = integer(own(record, "version"), 1, Number.MAX_SAFE_INTEGER);
  const itemCount = integer(own(record, "itemCount"), 0, 100_000);
  const updatedAt = timestamp(own(record, "updatedAt"));
  if (orderId === undefined || tableId === undefined || tableId !== expectedTableId || shiftId === undefined
    || typeof status !== "string" || !(ACTIVE_TABLE_ORDER_STATUSES as readonly string[]).includes(status)
    || version === undefined || itemCount === undefined || updatedAt === undefined) return undefined;
  return Object.freeze({
    itemCount,
    orderId,
    shiftId,
    status: status as ActiveTableOrderSummaryV1["status"],
    tableId,
    updatedAt,
    version,
  });
}

function parseActiveTableOrderSummaryV2(value: unknown, expectedTableId: string): ActiveTableOrderSummaryV2 | undefined {
  const record = exactRecord(value, [
    "orderId", "tableId", "shiftId", "status", "version", "itemCount", "currency", "items", "updatedAt",
  ]);
  if (record === undefined) return undefined;
  const orderId = uuid(own(record, "orderId"));
  const tableId = uuid(own(record, "tableId"));
  const rawShiftId = own(record, "shiftId");
  const shiftId = rawShiftId === null ? null : uuid(rawShiftId);
  const status = own(record, "status");
  const version = integer(own(record, "version"), 1, Number.MAX_SAFE_INTEGER);
  const itemCount = integer(own(record, "itemCount"), 0, 100);
  const currency = text(own(record, "currency"), 3, 3);
  const rawItems = exactDenseArray(own(record, "items"), 100);
  const updatedAt = timestamp(own(record, "updatedAt"));
  if (orderId === undefined || tableId === undefined || tableId !== expectedTableId || shiftId === undefined
    || typeof status !== "string" || !(ACTIVE_TABLE_ORDER_STATUSES as readonly string[]).includes(status)
    || version === undefined || itemCount === undefined || currency === undefined || !/^[A-Z]{3}$/u.test(currency)
    || rawItems === undefined || itemCount !== rawItems.length || updatedAt === undefined) return undefined;
  const items: ActiveTableOrderItemV1[] = [];
  const itemIds = new Set<string>();
  for (const value of rawItems) {
    const item = parseActiveTableOrderItemV1(value, currency);
    if (item === undefined || itemIds.has(item.orderItemId)) return undefined;
    itemIds.add(item.orderItemId);
    items.push(item);
  }
  return Object.freeze({
    currency,
    itemCount,
    items: Object.freeze(items),
    orderId,
    shiftId,
    status: status as ActiveTableOrderSummaryV2["status"],
    tableId,
    updatedAt,
    version,
  });
}

function parseActiveTableOrderItemV1(value: unknown, currency: string): ActiveTableOrderItemV1 | undefined {
  const record = exactRecord(value, [
    "orderItemId", "productId", "productName", "quantity", "status", "unit", "unitPrice", "modifiers",
  ]);
  if (record === undefined) return undefined;
  const orderItemId = uuid(own(record, "orderItemId"));
  const productId = uuid(own(record, "productId"));
  const productName = text(own(record, "productName"), 1, 200);
  const quantity = integer(own(record, "quantity"), 1, 1_000);
  const status = own(record, "status");
  const unit = text(own(record, "unit"), 1, 50);
  const unitPrice = parseActiveTableOrderMoneyV1(own(record, "unitPrice"), currency);
  const rawModifiers = exactDenseArray(own(record, "modifiers"), 5_000);
  if (orderItemId === undefined || productId === undefined || productName === undefined || quantity === undefined
    || typeof status !== "string" || !(ORDER_ITEM_STATUSES as readonly string[]).includes(status)
    || unit === undefined || unitPrice === undefined || rawModifiers === undefined) return undefined;
  const modifiers: ActiveTableOrderModifierV1[] = [];
  for (const value of rawModifiers) {
    const modifier = parseActiveTableOrderModifierV1(value, currency);
    if (modifier === undefined) return undefined;
    modifiers.push(modifier);
  }
  return Object.freeze({
    modifiers: Object.freeze(modifiers),
    orderItemId,
    productId,
    productName,
    quantity,
    status: status as ActiveTableOrderItemV1["status"],
    unit,
    unitPrice,
  });
}

function parseActiveTableOrderModifierV1(value: unknown, currency: string): ActiveTableOrderModifierV1 | undefined {
  const record = exactRecord(value, [
    "groupId", "groupName", "optionId", "optionName", "quantity", "unitPrice",
  ]);
  if (record === undefined) return undefined;
  const rawGroupId = own(record, "groupId");
  const groupId = rawGroupId === null ? null : uuid(rawGroupId);
  const rawGroupName = own(record, "groupName");
  const groupName = rawGroupName === null ? null : text(rawGroupName, 1, 200);
  const optionId = uuid(own(record, "optionId"));
  const optionName = text(own(record, "optionName"), 1, 200);
  const quantity = integer(own(record, "quantity"), 1, 1_000);
  const unitPrice = parseActiveTableOrderMoneyV1(own(record, "unitPrice"), currency);
  return groupId === undefined || groupName === undefined || optionId === undefined || optionName === undefined
    || quantity === undefined || unitPrice === undefined
    ? undefined
    : Object.freeze({ groupId, groupName, optionId, optionName, quantity, unitPrice });
}

function parseActiveTableOrderMoneyV1(value: unknown, expectedCurrency: string): ActiveTableOrderMoneyV1 | undefined {
  const record = exactRecord(value, ["amountMinor", "currency"]);
  if (record === undefined) return undefined;
  const amountMinor = integer(own(record, "amountMinor"), 0, Number.MAX_SAFE_INTEGER);
  const currency = text(own(record, "currency"), 3, 3);
  return amountMinor === undefined || currency === undefined || !/^[A-Z]{3}$/u.test(currency) || currency !== expectedCurrency
    ? undefined
    : Object.freeze({ amountMinor, currency });
}

function parseGroups(value: unknown): readonly ModifierGroupSelectionV1[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_ORDER_ITEM_MODIFIER_GROUPS) return undefined;
  const groups: ModifierGroupSelectionV1[] = [];
  const groupIds = new Set<string>();
  for (const entry of value as readonly unknown[]) {
    const record = exactRecord(entry,["groupId","selections"]);
    const groupId = record === undefined ? undefined : uuid(own(record,"groupId"));
    const rawSelections = record === undefined ? undefined : own(record,"selections");
    if (groupId === undefined || groupIds.has(groupId) || !Array.isArray(rawSelections) || rawSelections.length > 100) return undefined;
    groupIds.add(groupId);
    const selections: ModifierOptionSelectionV1[] = [];
    const optionIds = new Set<string>();
    for (const rawSelection of rawSelections as readonly unknown[]) {
      const selection = exactRecord(rawSelection,["optionId","quantity"]);
      const optionId = selection === undefined ? undefined : uuid(own(selection,"optionId"));
      const quantity = selection === undefined ? undefined : integer(own(selection,"quantity"),1,1_000);
      if (optionId === undefined || quantity === undefined || optionIds.has(optionId)) return undefined;
      optionIds.add(optionId);
      selections.push(Object.freeze({ optionId, quantity }));
    }
    groups.push(Object.freeze({ groupId, selections: Object.freeze(selections) }));
  }
  return Object.freeze(groups);
}

function parseScope(value: unknown): BranchScope | undefined {
  const record = exactRecord(value,["restaurantId","branchId"]);
  const restaurantId = record === undefined ? undefined : uuid(own(record,"restaurantId"));
  const branchId = record === undefined ? undefined : uuid(own(record,"branchId"));
  return restaurantId === undefined || branchId === undefined ? undefined : Object.freeze({restaurantId,branchId}) as BranchScope;
}

function exactRecord(value: unknown, keys: readonly string[]): Readonly<Record<string,unknown>> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  try {
    if (![Object.prototype,null].includes(Object.getPrototypeOf(value))) return undefined;
    const ownKeys=Reflect.ownKeys(value);
    if (ownKeys.length!==keys.length || keys.some(key=>!ownKeys.includes(key))) return undefined;
    for (const key of keys) { const descriptor=Object.getOwnPropertyDescriptor(value,key); if (descriptor===undefined || !("value" in descriptor) || !descriptor.enumerable) return undefined; }
    return value as Readonly<Record<string,unknown>>;
  } catch { return undefined; }
}
function exactDenseArray(value: unknown, maximum: number): readonly unknown[] | undefined {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > maximum) return undefined;
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) return undefined;
  }
  return value;
}

function own(record: Readonly<Record<string,unknown>>, key: string): unknown { const descriptor=Object.getOwnPropertyDescriptor(record,key); return descriptor!==undefined && "value" in descriptor ? descriptor.value : undefined; }
function uuid(value: unknown): string | undefined { return typeof value==="string" && UUID_PATTERN.test(value) ? value.toLowerCase() : undefined; }
function integer(value: unknown,min:number,max:number): number | undefined { return typeof value==="number" && Number.isSafeInteger(value) && value>=min && value<=max ? value : undefined; }
function text(value: unknown,min:number,max:number): string | undefined { return typeof value==="string" && value.length>=min && value.length<=max && value===value.trim() && !/[\p{Cc}\p{Cf}]/u.test(value) ? value : undefined; }
function timestamp(value: unknown): string | undefined { if(typeof value!=="string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)) return undefined; try{return new Date(value).toISOString()===value?value:undefined;}catch{return undefined;} }
const UUID_PATTERN=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
