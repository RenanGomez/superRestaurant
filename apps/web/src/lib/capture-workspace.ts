import {
  parseAutosaveCaptureDraftCommandV1,
  parseCaptureMutationResultV1,
  parseCaptureAssignmentDirectoryRequestV1,
  parseCaptureAssignmentDirectoryV1,
  parseCaptureDeliveryInstructionSuggestionsRequestV1,
  parseCaptureDeliveryInstructionSuggestionsV1,
  parseCaptureWorkspaceRequestV3,
  parseCaptureWorkspaceV3,
  parseCaptureWorkspaceV4,
  parseCaptureWorkspaceV5,
  parseCaptureWorkTrayRequestV1,
  parseCaptureWorkTrayResultV1,
  parseCaptureWorkTrayRequestV2,
  parseCaptureWorkTrayResultV2,
  parseRenewCaptureLeaseCommandV1,
  parseRenewCaptureLeaseResultV1,
  parseClaimCaptureDraftCommandV1,
  parseConfirmCaptureDraftCommandV2,
  parseCloseCaptureNoSaleCommandV1,
  parseCreateCaptureDraftCommandV1,
  parseHoldCaptureDraftCommandV1,
  parseReplaceCaptureSelectionPlanCommandV1,
  parseRequestCaptureDeliveryQuoteCommandV1,
  parseSetCaptureCustomerCommandV1,
  parseSetCaptureFulfillmentCommandV1,
  parseSetCaptureDeliveryInstructionsCommandV1,
  parseSetCaptureDeliveryInstructionsResultV1,
  parseSetCapturePaymentIntentCommandV1,
  parseTakeoverCaptureDraftCommandV1,
  parseTransferCaptureDraftCommandV1,
  type CaptureCustomerSnapshotV1,
  type CaptureDraftDetailV2,
  type CaptureDraftSummaryV1,
  type CaptureTrayItemV2,
  type AutosaveCaptureDraftCommandV1,
  type BranchScope,
  type CapturePaymentBasisV1,
  type CapturePaymentIntentProjectionV1,
  type CapturePaymentIntentV1,
  type CaptureFulfillmentChannelV1,
  type CaptureFulfillmentSnapshotV1,
  type CaptureRepeatOrderPlanSummaryV1,
  type CaptureSelectionPlanProjectionV1,
  type CaptureSelectionPlanSummaryV1,
  type CaptureSourceChannelV1,
  type DeliveryQuoteV1,
} from "@super-restaurant/shared-types";
import { splitPlanPizza, withPlanPizza } from "./pizza-capture";
export type CaptureRequestResult<T> = { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: "invalid" | "denied" | "conflict" | "missing" | "unavailable"; readonly code?: string };
export type CaptureOperation = "autosave" | "confirm" | "create" | "claim" | "customer" | "deliveryInstructions" | "hold"
  | "deliveryInstructionSuggestions" | "deliveryQuote" | "fulfillment" | "assignmentCandidates" | "noSale"
  | "paymentIntent" | "selectionPlan" | "takeover" | "transfer" | "tray" | "renew" | "workspace";
export interface CaptureKeyValueStore {
  readonly getItem: (key: string) => string | null;
  readonly removeItem: (key: string) => void;
  readonly setItem: (key: string, value: string) => void;
}

/**
 * Whether the landing page may open a new draft for the chosen fulfillment: delivery needs an
 * identified customer (a draft is never created for it without one), pickup needs a name to call,
 * and counter/dine-in start directly.
 */
export function canStartCapture(channel: CaptureFulfillmentChannelV1 | null, hasCustomer: boolean,
  pickupName: string): boolean {
  switch (channel) {
    case "delivery": return hasCustomer;
    case "pickup": return pickupName.trim().length > 0;
    case "counter": case "dine_in": return true;
    default: return false;
  }
}

/** Compact identifier for a tray row until its customer label is available. */
export function shortCaptureDraftId(captureDraftId: string): string {
  return captureDraftId.slice(-6).toUpperCase();
}

/**
 * No current tray summary proves a draft is empty: V1 carries no content facts at all, and in V2 a
 * null customer only means none was frozen while `totalMinor === null` only means the server could
 * not price the selection (no plan, stale catalog, or missing `catalog.read`). Hide a row only when
 * the server explicitly reports zero lines and no customer; otherwise keeping it is the safe choice.
 */
export function isRecoverableCaptureDraft(item: CaptureDraftSummaryV1 | CaptureTrayItemV2): boolean {
  return (item as { readonly lineCount?: unknown }).lineCount !== 0
    || !("customer" in item) || item.customer !== null;
}
export function shouldRenewLease(now: number, lastInteractionAt: number, visible: boolean, expiresAt: string): boolean {
  const expiry = Date.parse(expiresAt);
  // Keep the attention lease alive while the workspace is visible, even during idle pauses; an
  // expired lease can still be renewed by its own holder if no other station took it over.
  return visible && Number.isFinite(expiry) && lastInteractionAt <= now;
}
const deviceKey = "superrestaurant.capture.device.v1";
const canonicalUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const pendingKey = (scope: BranchScope) => `superrestaurant.capture.pending-autosave.v1:${scope.restaurantId}:${scope.branchId}`;

/** Accepts only a single UUID query parameter for `/app/capture?draftId=` and canonicalizes its case. */
export function parseInitialDraftId(value: string | readonly string[] | undefined): string | undefined {
  return typeof value === "string" && uuidPattern.test(value) ? value.toLowerCase() : undefined;
}

export type LinkedCaptureDraftResult =
  | { readonly ok: true; readonly workspace: RehydratedCaptureWorkspace }
  | { readonly ok: false; readonly error: "invalid" | "denied" | "conflict" | "missing" | "unavailable" };

/**
 * Resolves a read-only workspace response for a deep-linked draft without claiming it; an absent
 * detail is surfaced explicitly as `missing` rather than silently ignored.
 */
export function resolveLinkedCaptureDraft(reply: CaptureRequestResult<unknown>): LinkedCaptureDraftResult {
  if (!reply.ok) return { ok: false, error: reply.error };
  if (typeof reply.value !== "object" || reply.value === null || !("detail" in reply.value)
    || reply.value.detail === null || reply.value.detail === undefined) {
    return { ok: false, error: "missing" };
  }
  const workspace = rehydrateCaptureWorkspace(reply.value);
  return workspace === undefined ? { ok: false, error: "unavailable" } : { ok: true, workspace };
}

export function captureDeviceId(store: CaptureKeyValueStore | undefined, create: () => string): string {
  const stored = store?.getItem(deviceKey);
  if (stored !== null && stored !== undefined && canonicalUuid.test(stored)) return stored;
  const generated = create();
  if (!canonicalUuid.test(generated)) throw new Error("CAPTURE_DEVICE_ID_REJECTED");
  store?.setItem(deviceKey, generated);
  return generated;
}

export function persistPendingCaptureAutosave(store: CaptureKeyValueStore | undefined, input: unknown): AutosaveCaptureDraftCommandV1 | undefined {
  const command = parseAutosaveCaptureDraftCommandV1(input);
  if (store === undefined || command === undefined) return command;
  store.setItem(pendingKey(command.scope), JSON.stringify(command));
  return command;
}

export function readPendingCaptureAutosave(store: CaptureKeyValueStore | undefined, scope: BranchScope): AutosaveCaptureDraftCommandV1 | undefined {
  if (store === undefined) return undefined;
  try {
    const raw = store.getItem(pendingKey(scope));
    if (raw === null) return undefined;
    const command = parseAutosaveCaptureDraftCommandV1(JSON.parse(raw));
    return command?.scope.restaurantId === scope.restaurantId && command.scope.branchId === scope.branchId ? command : undefined;
  } catch { return undefined; }
}

export function clearPendingCaptureAutosave(
  store: CaptureKeyValueStore | undefined,
  command: AutosaveCaptureDraftCommandV1,
): void {
  if (store === undefined) return;
  const current = readPendingCaptureAutosave(store, command.scope);
  if (current?.idempotencyKey === command.idempotencyKey) store.removeItem(pendingKey(command.scope));
}
const paths = { autosave: "/autosave", confirm: "/confirm", create: "", claim: "/claim", customer: "/customer", hold: "/hold",
  assignmentCandidates: "/assignment-candidates",
  deliveryInstructions: "/delivery-instructions", deliveryInstructionSuggestions: "/delivery-instruction-suggestions",
  deliveryQuote: "/delivery-quote", fulfillment: "/fulfillment", noSale: "/no-sale",
  paymentIntent: "/payment-intent", selectionPlan: "/selection-plan",
  takeover: "/takeover", transfer: "/transfer", tray: "/tray", renew: "/lease/renew", workspace: "/workspace" } as const;
const parsers = {
  autosave: parseAutosaveCaptureDraftCommandV1,
  confirm: parseConfirmCaptureDraftCommandV2,
  create: parseCreateCaptureDraftCommandV1,
  claim: parseClaimCaptureDraftCommandV1,
  customer: parseSetCaptureCustomerCommandV1,
  deliveryInstructions: parseSetCaptureDeliveryInstructionsCommandV1,
  fulfillment: parseSetCaptureFulfillmentCommandV1,
  hold: parseHoldCaptureDraftCommandV1,
  noSale: parseCloseCaptureNoSaleCommandV1,
  takeover: parseTakeoverCaptureDraftCommandV1,
  transfer: parseTransferCaptureDraftCommandV1,
} as const;
type CaptureResponse = NonNullable<ReturnType<typeof parseCaptureMutationResultV1>>
  | NonNullable<ReturnType<typeof parseCaptureAssignmentDirectoryV1>>
  | NonNullable<ReturnType<typeof parseCaptureDeliveryInstructionSuggestionsV1>>
  | NonNullable<ReturnType<typeof parseCaptureWorkTrayResultV1>>
  | NonNullable<ReturnType<typeof parseCaptureWorkTrayResultV2>>
  | NonNullable<ReturnType<typeof parseRenewCaptureLeaseResultV1>>
  | NonNullable<ReturnType<typeof parseCaptureWorkspaceV3>>
  | NonNullable<ReturnType<typeof parseCaptureWorkspaceV4>>
  | NonNullable<ReturnType<typeof parseCaptureWorkspaceV5>>
  | NonNullable<ReturnType<typeof parseSetCaptureDeliveryInstructionsResultV1>>;
export async function requestCapture(token: string, baseUrl: string, operation: CaptureOperation, input: unknown): Promise<CaptureRequestResult<CaptureResponse>> {
  if (operation === "assignmentCandidates") return requestCaptureAssignmentCandidates(token, baseUrl, input);
  if (operation === "tray") return requestCaptureTray(token, baseUrl, input);
  if (operation === "renew") return requestCaptureLeaseRenew(token, baseUrl, input);
  if (operation === "workspace") return requestCaptureWorkspace(token, baseUrl, input);
  if (operation === "selectionPlan") return requestCaptureSelectionPlan(token, baseUrl, input);
  if (operation === "deliveryQuote") return requestCaptureDeliveryQuote(token, baseUrl, input);
  if (operation === "paymentIntent") return requestCapturePaymentIntent(token, baseUrl, input);
  if (operation === "deliveryInstructionSuggestions") {
    return requestCaptureDeliveryInstructionSuggestions(token, baseUrl, input);
  }
  const command = parsers[operation](input as never);
  if (command === undefined) return { ok: false, error: "invalid" };
  try {
    const response = await fetch(`${baseUrl}/api/v1/captures${paths[operation]}`, { method: "POST", cache: "no-store",
      signal: AbortSignal.timeout(10_000), headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(command) });
    if (!response.ok) {
      if (response.status === 409) {
        const code = await conflictResponseCode(response);
        return { ok: false, error: "conflict", ...(code === undefined ? {} : { code }) };
      }
      return { ok: false, error: response.status === 401 || response.status === 403 ? "denied"
        : response.status === 404 ? "missing" : response.status === 400 ? "invalid" : "unavailable" };
    }
    const body = await response.json();
    const value = operation === "deliveryInstructions"
      ? parseSetCaptureDeliveryInstructionsResultV1(body)
      : parseCaptureMutationResultV1(body);
    if (value === undefined || value.detail.scope.restaurantId !== command.scope.restaurantId
      || value.detail.scope.branchId !== command.scope.branchId || value.detail.captureDraftId !== command.captureDraftId
      || value.detail.version !== command.expectedVersion + 1) return { ok: false, error: "unavailable" };
    return { ok: true, value };
  } catch { return { ok: false, error: "unavailable" }; }
}

async function requestCaptureAssignmentCandidates(
  token: string,
  baseUrl: string,
  input: unknown,
): Promise<CaptureRequestResult<CaptureResponse>> {
  const request = parseCaptureAssignmentDirectoryRequestV1(input);
  if (request === undefined) return { ok: false, error: "invalid" };
  try {
    const response = await fetch(`${baseUrl}/api/v1/captures${paths.assignmentCandidates}`, {
      method: "POST", cache: "no-store", signal: AbortSignal.timeout(10_000),
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(request),
    });
    if (!response.ok) return { ok: false, error: response.status === 409 ? "conflict"
      : response.status === 401 || response.status === 403 ? "denied" : response.status === 404 ? "missing"
        : response.status === 400 ? "invalid" : "unavailable" };
    const value = parseCaptureAssignmentDirectoryV1(await response.json());
    if (value === undefined || value.scope.restaurantId !== request.scope.restaurantId
      || value.scope.branchId !== request.scope.branchId) return { ok: false, error: "unavailable" };
    return { ok: true, value };
  } catch { return { ok: false, error: "unavailable" }; }
}

async function requestCaptureDeliveryInstructionSuggestions(
  token: string,
  baseUrl: string,
  input: unknown,
): Promise<CaptureRequestResult<CaptureResponse>> {
  const request = parseCaptureDeliveryInstructionSuggestionsRequestV1(input);
  if (request === undefined) return { ok: false, error: "invalid" };
  try {
    const response = await fetch(`${baseUrl}/api/v1/captures${paths.deliveryInstructionSuggestions}`, {
      method: "POST", cache: "no-store", signal: AbortSignal.timeout(10_000),
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(request),
    });
    if (!response.ok) return { ok: false, error: response.status === 409 ? "conflict"
      : response.status === 401 || response.status === 403 ? "denied" : response.status === 404 ? "missing"
        : response.status === 400 ? "invalid" : "unavailable" };
    const value = parseCaptureDeliveryInstructionSuggestionsV1(await response.json());
    if (value === undefined || value.captureDraftId !== request.captureDraftId) {
      return { ok: false, error: "unavailable" };
    }
    return { ok: true, value };
  } catch { return { ok: false, error: "unavailable" }; }
}

export interface RehydratedCaptureWorkspace {
  readonly customerSnapshot: CaptureCustomerSnapshotV1 | null;
  readonly deliveryInstructions: string | null;
  readonly deliveryQuote: DeliveryQuoteV1 | null;
  readonly detail: CaptureDraftDetailV2;
  readonly fulfillmentChannel: CaptureFulfillmentChannelV1 | null;
  readonly fulfillmentSnapshot: CaptureFulfillmentSnapshotV1 | null;
  readonly paymentBasis: CapturePaymentBasisV1 | null;
  readonly paymentIntent: CapturePaymentIntentV1 | null;
  readonly paymentProjection: CapturePaymentIntentProjectionV1 | null;
  readonly repeatOrderPlan: CaptureRepeatOrderPlanSummaryV1 | null;
  readonly selectionPlan: CaptureSelectionPlanSummaryV1 | null;
  readonly selectionProjection: CaptureSelectionPlanProjectionV1 | null;
  readonly sourceChannel: CaptureSourceChannelV1;
}

/**
 * Rehydrates only immutable snapshot facts returned for the Capture; it never accepts a live
 * Customer record. Accepts either `CaptureWorkspaceV5` (preferred; every operation now serves it)
 * or, for backward compatibility, a bare `CaptureWorkspaceV4` -- which carries no payment fields
 * at all, so those are surfaced as `null` rather than treated as an unavailable response.
 */
export function rehydrateCaptureWorkspace(value: unknown): RehydratedCaptureWorkspace | undefined {
  const v5 = parseCaptureWorkspaceV5(value);
  if (v5 !== undefined) return Object.freeze({
    customerSnapshot: v5.customerSnapshot,
    deliveryInstructions: v5.detail.deliveryInstructions,
    deliveryQuote: v5.deliveryQuote,
    detail: v5.detail,
    fulfillmentChannel: v5.detail.fulfillmentChannel,
    fulfillmentSnapshot: v5.fulfillmentSnapshot,
    paymentBasis: v5.paymentBasis,
    paymentIntent: v5.paymentIntent,
    paymentProjection: v5.paymentProjection,
    repeatOrderPlan: v5.repeatOrderPlan,
    selectionPlan: v5.selectionPlan,
    selectionProjection: v5.selectionProjection,
    sourceChannel: v5.detail.sourceChannel,
  });
  const v4 = parseCaptureWorkspaceV4(value);
  return v4 === undefined ? undefined : Object.freeze({
    customerSnapshot: v4.customerSnapshot,
    deliveryInstructions: v4.detail.deliveryInstructions,
    deliveryQuote: null,
    detail: v4.detail,
    fulfillmentChannel: v4.detail.fulfillmentChannel,
    fulfillmentSnapshot: v4.fulfillmentSnapshot,
    paymentBasis: null,
    paymentIntent: null,
    paymentProjection: null,
    repeatOrderPlan: v4.repeatOrderPlan,
    selectionPlan: v4.selectionPlan,
    selectionProjection: v4.selectionProjection,
    sourceChannel: v4.detail.sourceChannel,
  });
}

async function requestCaptureTray(token: string, baseUrl: string, input: unknown): Promise<CaptureRequestResult<CaptureResponse>> {
  const command = parseCaptureWorkTrayRequestV2(input) ?? parseCaptureWorkTrayRequestV1(input);
  if (command === undefined) return { ok: false, error: "invalid" };
  try {
    const response = await fetch(`${baseUrl}/api/v1/captures${paths.tray}`, { method: "POST", cache: "no-store",
      signal: AbortSignal.timeout(10_000), headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(command) });
    if (!response.ok) return { ok: false, error: response.status === 409 ? "conflict"
      : response.status === 401 || response.status === 403 ? "denied" : response.status === 404 ? "missing"
        : response.status === 400 ? "invalid" : "unavailable" };
    const body: unknown = await response.json();
    const value = parseCaptureWorkTrayResultV2(body) ?? parseCaptureWorkTrayResultV1(body);
    if (value === undefined || value.items.length > command.limit || value.items.some((item) =>
      item.scope.restaurantId !== command.scope.restaurantId || item.scope.branchId !== command.scope.branchId)) {
      return { ok: false, error: "unavailable" };
    }
    return { ok: true, value };
  } catch { return { ok: false, error: "unavailable" }; }
}

async function requestCaptureLeaseRenew(token: string, baseUrl: string, input: unknown): Promise<CaptureRequestResult<CaptureResponse>> {
  const command = parseRenewCaptureLeaseCommandV1(input);
  if (command === undefined) return { ok: false, error: "invalid" };
  try {
    const response = await fetch(`${baseUrl}/api/v1/captures${paths.renew}`, { method: "POST", cache: "no-store",
      signal: AbortSignal.timeout(10_000), headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(command) });
    if (!response.ok) {
      if (response.status === 409) {
        const code = await conflictResponseCode(response);
        return { ok: false, error: "conflict", ...(code === undefined ? {} : { code }) };
      }
      return { ok: false, error: response.status === 401 || response.status === 403 ? "denied"
        : response.status === 404 ? "missing" : response.status === 400 ? "invalid" : "unavailable" };
    }
    const value = parseRenewCaptureLeaseResultV1(await response.json());
    if (value === undefined || value.captureDraftId !== command.captureDraftId
      || value.attentionLeaseId !== command.attentionLeaseId) return { ok: false, error: "unavailable" };
    return { ok: true, value };
  } catch { return { ok: false, error: "unavailable" }; }
}

/**
 * Always requests CaptureWorkspaceV5 (server-priced `selectionProjection` plus the frozen
 * `deliveryQuote`/`paymentIntent` and its server-computed `paymentProjection` included) so a
 * saved catalog selection and any stated payment intent survive a reload; the API still serves
 * V1-V4 for older clients, but this client accepts only the accepted-scope/captureDraftId-matching
 * V5 shape.
 */
async function requestCaptureWorkspace(token: string, baseUrl: string, input: unknown): Promise<CaptureRequestResult<CaptureResponse>> {
  const commandV3 = parseCaptureWorkspaceRequestV3(input);
  const command = commandV3 === undefined ? undefined
    : { schemaVersion: 5 as const, scope: commandV3.scope, captureDraftId: commandV3.captureDraftId };
  if (command === undefined) return { ok: false, error: "invalid" };
  try {
    const response = await fetch(`${baseUrl}/api/v1/captures${paths.workspace}`, { method: "POST", cache: "no-store",
      signal: AbortSignal.timeout(10_000), headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(command) });
    if (!response.ok) return { ok: false, error: response.status === 409 ? "conflict"
      : response.status === 401 || response.status === 403 ? "denied" : response.status === 404 ? "missing"
        : response.status === 400 ? "invalid" : "unavailable" };
    const value = parseCaptureWorkspaceV5(await response.json());
    if (value === undefined || value.detail.scope.restaurantId !== command.scope.restaurantId
      || value.detail.scope.branchId !== command.scope.branchId || value.detail.captureDraftId !== command.captureDraftId) {
      return { ok: false, error: "unavailable" };
    }
    return { ok: true, value };
  } catch { return { ok: false, error: "unavailable" }; }
}

/**
 * Requests a fresh, API-computed delivery quote be frozen against a held, delivery-channel
 * capture, and returns the refreshed CaptureWorkspaceV5. The client never supplies a fee or zone.
 */
async function requestCaptureDeliveryQuote(token: string, baseUrl: string, input: unknown): Promise<CaptureRequestResult<CaptureResponse>> {
  const command = parseRequestCaptureDeliveryQuoteCommandV1(input);
  if (command === undefined) return { ok: false, error: "invalid" };
  try {
    const response = await fetch(`${baseUrl}/api/v1/captures${paths.deliveryQuote}`, { method: "POST", cache: "no-store",
      signal: AbortSignal.timeout(10_000), headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(command) });
    if (!response.ok) return { ok: false, error: response.status === 409 ? "conflict"
      : response.status === 401 || response.status === 403 ? "denied" : response.status === 404 ? "missing"
        : response.status === 400 ? "invalid" : "unavailable" };
    const value = parseCaptureWorkspaceV5(await response.json());
    if (value === undefined || value.detail.scope.restaurantId !== command.scope.restaurantId
      || value.detail.scope.branchId !== command.scope.branchId || value.detail.captureDraftId !== command.captureDraftId) {
      return { ok: false, error: "unavailable" };
    }
    return { ok: true, value };
  } catch { return { ok: false, error: "unavailable" }; }
}

/** Best-effort read of a 409 body's `code` (e.g. `CAPTURE_PAYMENT_INTENT_INSUFFICIENT`,
 * `CAPTURE_DELIVERY_QUOTE_INVALID`), so the caller can tell a specific typed conflict apart from a
 * generic version/lease conflict without ever trusting the body for anything else. */
async function conflictResponseCode(response: Response): Promise<string | undefined> {
  try {
    const body: unknown = await response.json();
    return typeof body === "object" && body !== null && "code" in body && typeof (body as { code: unknown }).code === "string"
      ? (body as { code: string }).code
      : undefined;
  } catch { return undefined; }
}

/**
 * Sets or replaces the capture's stated payment intent (method, an optional cash tender, and a
 * tip) and returns the refreshed CaptureWorkspaceV5; totals, change and timing are always
 * server-derived (`paymentProjection`), never computed or trusted from the client.
 */
async function requestCapturePaymentIntent(token: string, baseUrl: string, input: unknown): Promise<CaptureRequestResult<CaptureResponse>> {
  const command = parseSetCapturePaymentIntentCommandV1(input);
  if (command === undefined) return { ok: false, error: "invalid" };
  try {
    const response = await fetch(`${baseUrl}/api/v1/captures${paths.paymentIntent}`, { method: "POST", cache: "no-store",
      signal: AbortSignal.timeout(10_000), headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(command) });
    if (!response.ok) {
      if (response.status === 409) {
        const code = await conflictResponseCode(response);
        return { ok: false, error: "conflict", ...(code === undefined ? {} : { code }) };
      }
      return { ok: false, error: response.status === 401 || response.status === 403 ? "denied"
        : response.status === 404 ? "missing" : response.status === 400 ? "invalid" : "unavailable" };
    }
    const value = parseCaptureWorkspaceV5(await response.json());
    if (value === undefined || value.detail.scope.restaurantId !== command.scope.restaurantId
      || value.detail.scope.branchId !== command.scope.branchId || value.detail.captureDraftId !== command.captureDraftId) {
      return { ok: false, error: "unavailable" };
    }
    return { ok: true, value };
  } catch { return { ok: false, error: "unavailable" }; }
}

/**
 * Replaces the catalog-derived selection plan on a claimed draft and returns the refreshed
 * CaptureWorkspaceV5 (server-priced `selectionProjection` plus the recomputed `paymentProjection`
 * included, so a stale payment intent surfaces immediately after the menu changes); the client
 * only ever sends ids and quantities via `ReplaceCaptureSelectionPlanCommandV1`, never a price or
 * product name.
 */
async function requestCaptureSelectionPlan(token: string, baseUrl: string, input: unknown): Promise<CaptureRequestResult<CaptureResponse>> {
  // A schemaVersion 2 plan carries optional pizza V2 lines: validate the shared V1 shape without them and re-attach.
  const split = splitPlanPizza(input);
  const command = split === undefined ? undefined : parseReplaceCaptureSelectionPlanCommandV1(split.v1Input);
  if (split === undefined || command === undefined) return { ok: false, error: "invalid" };
  const body = split.schemaVersion === 2 ? withPlanPizza(command, split.pizzaByLineId) : command;
  try {
    const response = await fetch(`${baseUrl}/api/v1/captures${paths.selectionPlan}`, { method: "POST", cache: "no-store",
      signal: AbortSignal.timeout(10_000), headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!response.ok) return { ok: false, error: response.status === 409 ? "conflict"
      : response.status === 401 || response.status === 403 ? "denied" : response.status === 404 ? "missing"
        : response.status === 400 ? "invalid" : "unavailable" };
    const value = parseCaptureWorkspaceV5(await response.json());
    // The server accepts a replay whose draft has since advanced past expectedVersion+1 through
    // an unrelated mutation (see CaptureSelectionPlanService.replace), so the client must not
    // demand an exact match here either: a genuinely successful write is never older than that.
    if (value === undefined || value.detail.scope.restaurantId !== command.scope.restaurantId
      || value.detail.scope.branchId !== command.scope.branchId || value.detail.captureDraftId !== command.captureDraftId
      || value.detail.version < command.expectedVersion + 1) {
      return { ok: false, error: "unavailable" };
    }
    return { ok: true, value };
  } catch { return { ok: false, error: "unavailable" }; }
}
