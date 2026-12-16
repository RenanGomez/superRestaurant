import { randomUUID } from "node:crypto";

import { Inject, Injectable } from "@nestjs/common";
import {
  DuplicateOrderItemIdError,
  OrderDoesNotAcceptNewLinesError,
  addOrderItem,
  createMenuProductPriceSnapshot,
  createOrder,
  mergeOrderSyncEvent,
  transitionOrderStatus,
  type MergeOrderSyncEventInput,
  type OrderMutation,
} from "@super-restaurant/domain";
import {
  parseAddOrderItemCommandV1,
  parseBranchScope,
  type SyncEnvelopeV1,
  type SyncEventResultV1,
} from "@super-restaurant/shared-types";

import { AUTH_PRINCIPAL_VERIFIER, AccessTokenRejectedError, type AuthPrincipalVerifierPort } from "../auth/authentication.js";
import { DATABASE_CLIENT, type DatabaseClientPort, type TransactionalDatabaseClientPort } from "../database.js";
import { PostgresBranchOperationalContext } from "../branch-operational-context.js";
import { PostgresMenuCatalogAdapter } from "../menu-catalog.js";
import { toDomainMenuCatalog } from "../menu-catalog-domain.js";
import { PostgresOrderPersistenceAdapter } from "../orders.js";
import { syncLedgerResult } from "./sync-result.js";
import type { SyncEventExecutor } from "./sync-push.service.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

type RejectionReason = "AUTH_REVOKED" | "ACTOR_MISMATCH" | "INVALID_SCOPE" | "DEVICE_REVOKED" | "DEVICE_UNKNOWN";
type RejectionCode = "AUTH_REVOKED" | "DEVICE_REVOKED" | "DEVICE_UNKNOWN" | "ACTOR_MISMATCH" | "INVALID_SCOPE";
interface SyncRejection { readonly code: RejectionCode; readonly reason: RejectionReason; }

interface OrderCreatePayload {
  readonly channel: "counter" | "table";
  readonly currency: string;
  readonly tableId?: string;
  readonly timeZone: string;
}

/**
 * `AUTH_REVOKED`/`DEVICE_REVOKED` are the only codes `sync-engine` treats as credential
 * revocation (`SYNC_REVOCATION_CODES`). `DEVICE_UNKNOWN` (device not registered for this
 * actor) and `ACTOR_MISMATCH` (token actor ≠ envelope actor) are recoverable by the client:
 * they travel with their own code (`SYNC_RECOVERABLE_REJECTION_CODES`) and none of these
 * rejections is written to the ledger, so the device can register or re-authenticate and
 * retry the same evidence instead of sending pending financial movements to manual review.
 * `INVALID_SCOPE` is a terminal rejection of the event; the client scope stays active because
 * a malformed scope says nothing about the credentials or device.
 */
export function classifyRejection(reason: RejectionReason): SyncRejection {
  if (reason === "INVALID_SCOPE") return { code: "INVALID_SCOPE", reason };
  if (reason === "DEVICE_UNKNOWN" || reason === "ACTOR_MISMATCH") return { code: reason, reason };
  return reason === "DEVICE_REVOKED" ? { code: "DEVICE_REVOKED", reason } : { code: "AUTH_REVOKED", reason };
}

@Injectable()
export class SyncMergeExecutor implements SyncEventExecutor {
  public constructor(
    @Inject(DATABASE_CLIENT) private readonly database: TransactionalDatabaseClientPort,
    @Inject(AUTH_PRINCIPAL_VERIFIER) private readonly verifier: AuthPrincipalVerifierPort,
  ) {}

  public async execute(token: string, event: SyncEnvelopeV1): Promise<SyncEventResultV1 | null> {
    const correlationId = randomUUID();
    let actor: string;
    try { actor = (await this.verifier.verifyAccessToken(token)).actorId; }
    catch (error: unknown) {
      if (!(error instanceof AccessTokenRejectedError)) throw error;
      return reject(event, classifyRejection("AUTH_REVOKED"), correlationId);
    }
    if (actor !== event.actorId) return reject(event, classifyRejection("ACTOR_MISMATCH"), correlationId);
    if (!uuid.test(event.restaurantId) || !uuid.test(event.branchId)) return reject(event, classifyRejection("INVALID_SCOPE"), correlationId);
    return this.database.transaction(async (db) => {
      await db.query("SET LOCAL lock_timeout = '2s'", []);
      const auth = await db.query("select app_private.sync_authorized($1::uuid,$2::uuid,$3::uuid) as authorized, app_private.sync_device_state($2::uuid,$3::uuid,$4::text,$1::uuid) as device, app_private.sync_write_allowed($1::uuid,$2::uuid,$3::uuid,$5::text,$6::text) as allowed", [actor, event.restaurantId, event.branchId, event.deviceId, event.entityType, event.operation]);
      const row = auth.rows[0] as { authorized?: boolean; device?: string; allowed?: boolean } | undefined;
      if (row?.authorized !== true || row.allowed !== true) return reject(event, classifyRejection("AUTH_REVOKED"), correlationId);
      if (row.device !== "active") return reject(event, classifyRejection(row.device === "unknown" ? "DEVICE_UNKNOWN" : "DEVICE_REVOKED"), correlationId);
      const payload = event.payload;
      const createPayload = event.operation === "create" && event.baseVersion === null
        ? parseOrderCreatePayload(payload)
        : undefined;
      const opening = event.operation === "transition" && event.baseVersion !== null
        && Object.keys(payload).length === 1 && payload.targetStatus === "open";
      const creatingItem = event.entityType === "OrderItem" && event.operation === "create" && event.baseVersion === null;
      if (creatingItem) return this.executeOrderItemCreate(db, actor, event);
      if (event.entityType !== "Order" || (createPayload === undefined && !opening)) {
        return rejectEvent(db, actor, event, event.entityType === "Order" ? "UNSUPPORTED_OPERATION" : "UNSUPPORTED_ENTITY");
      }
      if (!uuid.test(event.entityId) || !uuid.test(event.eventId) || !uuid.test(event.deviceId)) return rejectEvent(db, actor, event, "INVALID_PAYLOAD");
      const scope = parseBranchScope({ restaurantId: event.restaurantId, branchId: event.branchId });
      if (scope === undefined) return rejectEvent(db, actor, event, "INVALID_PAYLOAD");
      const context = await new PostgresBranchOperationalContext(db).select(actor, scope);
      if (context === "forbidden") return rejectEvent(db, actor, event, "AUTH_REVOKED");
      if (createPayload !== undefined && context.timeZone !== createPayload.timeZone) return rejectEvent(db, actor, event, "TIMEZONE_MISMATCH");
      if (createPayload !== undefined) {
        const catalog = await new PostgresMenuCatalogAdapter(db).read(actor, scope);
        if (catalog === "forbidden") return rejectEvent(db, actor, event, "AUTH_REVOKED");
        if (catalog.catalog === null) return null;
        if (catalog.catalog.currency !== createPayload.currency) return rejectEvent(db, actor, event, "CURRENCY_MISMATCH");
      }
      const orders = new PostgresOrderPersistenceAdapter(db);
      const stored = await orders.read(actor, scope, event.entityId);
      const canonical = stored === "missing" ? null : { ...stored.order, version: stored.version };
      const meta = {
        eventId: event.eventId, idempotencyKey: event.idempotencyKey, deviceId: event.deviceId, actorId: actor,
        restaurantId: event.restaurantId, branchId: event.branchId, occurredAt: event.occurredAt, entityId: event.entityId,
      };
      const input: MergeOrderSyncEventInput = { canonical, event: createPayload !== undefined
        ? { ...meta, operation: "create", baseVersion: null, channel: createPayload.channel,
          ...(createPayload.tableId === undefined ? {} : { tableId: createPayload.tableId }),
          currency: createPayload.currency, timeZone: createPayload.timeZone }
        : { ...meta, operation: "transition", baseVersion: event.baseVersion as number, targetStatus: "open" } };
      const merged = mergeOrderSyncEvent(input);
      const stale = opening && stored !== "missing" && event.baseVersion !== stored.version;
      const candidate: SyncEventResultV1 = { eventId: event.eventId, idempotencyKey: event.idempotencyKey,
        status: stale ? "rejected" : merged.status, code: stale ? "STALE_BASE_VERSION" : merged.code,
        canonicalVersion: merged.canonicalVersion, auditId: merged.status === "accepted" && !stale ? event.eventId : null };
      const recorded = await db.query("select app_private.sync_record_event($1::uuid,$2::jsonb,$3::jsonb) as result", [actor, JSON.stringify(event), JSON.stringify(candidate)]);
      const reply = (recorded.rows[0] as { result?: unknown } | undefined)?.result;
      const result = syncLedgerResult(event, reply);
      if (result?.status === "accepted" && (reply as { status?: string }).status === "recorded") {
        const audit = { eventId: event.eventId, idempotencyKey: event.idempotencyKey, actorId: actor, deviceId: event.deviceId, occurredAt: event.occurredAt };
        const mutation = createPayload !== undefined
          ? createOrder({ orderId: event.entityId, restaurantId: event.restaurantId, branchId: event.branchId,
            channel: createPayload.channel,
            ...(createPayload.tableId === undefined ? {} : { tableId: createPayload.tableId }),
            currency: createPayload.currency, timeZone: createPayload.timeZone }, audit)
          : stored === "missing" ? null : transitionOrderStatus(stored.order, "open", audit);
        if (mutation === null) throw Object.assign(new Error("SYNC_CONCURRENT_RETRY"), { code: "CONCURRENT_RETRY" });
        const saved = await orders.persist(actor, stored === "missing" ? 0 : stored.version, mutation);
        if (saved.status !== "saved") throw Object.assign(new Error("SYNC_CONCURRENT_RETRY"), { code: "CONCURRENT_RETRY" });
      }
      return result;
    });
  }

  /**
   * Offline `OrderItem` create: the mobile outbox carries the operator's selection
   * (product, quantity, modifier groups, optional note) and never a price snapshot.
   * The server prices it from the published catalog with the very same helper as
   * `POST /orders/items`, then appends the line through the domain aggregate so
   * totals, audit and KDS remain in one place.
   */
  private async executeOrderItemCreate(db: DatabaseClientPort, actor: string, event: SyncEnvelopeV1): Promise<SyncEventResultV1 | null> {
    if (!uuid.test(event.entityId) || !uuid.test(event.eventId) || !uuid.test(event.deviceId)) {
      return rejectEvent(db, actor, event, "INVALID_PAYLOAD");
    }
    const scope = parseBranchScope({ restaurantId: event.restaurantId, branchId: event.branchId });
    if (scope === undefined) return rejectEvent(db, actor, event, "INVALID_PAYLOAD");
    const command = parseAddOrderItemCommandV1({
      ...event.payload,
      deviceId: event.deviceId,
      eventId: event.eventId,
      expectedVersion: 1,
      idempotencyKey: event.idempotencyKey,
      occurredAt: event.occurredAt,
      schemaVersion: 1,
      scope: { branchId: event.branchId, restaurantId: event.restaurantId },
    });
    if (command === undefined || command.orderItemId !== event.entityId) {
      return rejectEvent(db, actor, event, "INVALID_PAYLOAD");
    }
    if (command.orderId === event.entityId) return rejectEvent(db, actor, event, "INVALID_PAYLOAD");
    const catalog = await new PostgresMenuCatalogAdapter(db).read(actor, scope);
    if (catalog === "forbidden") return rejectEvent(db, actor, event, "AUTH_REVOKED");
    if (catalog.catalog === null) return null;
    const orders = new PostgresOrderPersistenceAdapter(db);
    const stored = await orders.read(actor, scope, command.orderId);
    if (stored === "missing") return rejectEvent(db, actor, event, "ENTITY_NOT_FOUND");
    if (stored.order.items.some((item) => item.orderItemId === command.orderItemId)) {
      return rejectEvent(db, actor, event, "DUPLICATE_ORDER_ITEM_ID");
    }
    if (catalog.catalog.currency !== stored.order.currency) {
      return rejectEvent(db, actor, event, "CURRENCY_MISMATCH");
    }
    let mutation: OrderMutation;
    try {
      const snapshot = createMenuProductPriceSnapshot(
        toDomainMenuCatalog(catalog.catalog, scope.restaurantId),
        {
          currency: stored.order.currency,
          fraction: command.fraction ?? null,
          productId: command.productId,
          restaurantId: scope.restaurantId,
          variantId: command.variantId ?? null,
        },
        command.modifierGroups,
      );
      mutation = addOrderItem(stored.order, {
        ...(command.note === null ? {} : { note: command.note }),
        orderItemId: command.orderItemId,
        quantity: command.quantity,
        snapshot,
      }, {
        actorId: actor,
        deviceId: event.deviceId,
        eventId: event.eventId,
        idempotencyKey: event.idempotencyKey,
        occurredAt: event.occurredAt,
      });
    } catch (error: unknown) {
      if (error instanceof OrderDoesNotAcceptNewLinesError) return rejectEvent(db, actor, event, "ORDER_DOES_NOT_ACCEPT_NEW_LINES");
      if (error instanceof DuplicateOrderItemIdError) return rejectEvent(db, actor, event, "DUPLICATE_ORDER_ITEM_ID");
      return rejectEvent(db, actor, event, "CATALOG_SELECTION_INVALID");
    }
    const candidate: SyncEventResultV1 = {
      auditId: event.eventId,
      canonicalVersion: stored.version + 1,
      code: "ACCEPTED",
      eventId: event.eventId,
      idempotencyKey: event.idempotencyKey,
      status: "accepted",
    };
    const recorded = await db.query("select app_private.sync_record_event($1::uuid,$2::jsonb,$3::jsonb) as result", [actor, JSON.stringify(event), JSON.stringify(candidate)]);
    const reply = (recorded.rows[0] as { result?: unknown } | undefined)?.result;
    const result = syncLedgerResult(event, reply);
    if (result?.status === "accepted" && (reply as { status?: string }).status === "recorded") {
      const saved = await orders.persist(actor, stored.version, mutation);
      if (saved.status !== "saved") throw Object.assign(new Error("SYNC_CONCURRENT_RETRY"), { code: "CONCURRENT_RETRY" });
    }
    return result;
  }
}

/**
 * The order-create envelope is the sandboxed offline form: channel, currency,
 * time zone and, for table orders, the table it belongs to. Anything else —
 * prices, totals, status, discounts — is refused here and revalidated by the
 * domain merge.
 */
function parseOrderCreatePayload(payload: Readonly<Record<string, unknown>>): OrderCreatePayload | undefined {
  if (Object.keys(payload).some((key) => !["channel", "currency", "tableId", "timeZone"].includes(key))) return undefined;
  const channel = payload.channel;
  const currency = payload.currency;
  const timeZone = payload.timeZone;
  if ((channel !== "counter" && channel !== "table") || typeof currency !== "string" || typeof timeZone !== "string") return undefined;
  if (channel === "table") {
    const tableId = payload.tableId;
    if (typeof tableId !== "string" || !uuid.test(tableId)) return undefined;
    return { channel, currency, tableId, timeZone };
  }
  if (Object.hasOwn(payload, "tableId")) return undefined;
  return { channel, currency, timeZone };
}

async function rejectEvent(db: DatabaseClientPort, actor: string, event: SyncEnvelopeV1, code: string): Promise<SyncEventResultV1 | null> {
  const candidate: SyncEventResultV1 = { eventId: event.eventId, idempotencyKey: event.idempotencyKey,
    status: "rejected", code, canonicalVersion: null, auditId: null };
  const recorded = await db.query("select app_private.sync_record_event($1::uuid,$2::jsonb,$3::jsonb) as result", [actor, JSON.stringify(event), JSON.stringify(candidate)]);
  const result = syncLedgerResult(event, (recorded.rows[0] as { result?: unknown } | undefined)?.result);
  return code === "INVALID_PAYLOAD" && result?.code === "SYNC_REJECTED" ? candidate : result;
}

function reject(event: SyncEnvelopeV1, rejection: SyncRejection, correlationId: string): SyncEventResultV1 {
  console.info(JSON.stringify({
    correlationId,
    eventId: event.eventId,
    deviceId: event.deviceId,
    restaurantId: event.restaurantId,
    branchId: event.branchId,
    code: rejection.code,
    reason: rejection.reason,
  }));
  return { eventId: event.eventId, idempotencyKey: event.idempotencyKey, status: "rejected", code: rejection.code, canonicalVersion: null, auditId: null };
}
