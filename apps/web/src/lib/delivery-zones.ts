import { parseDeliveryQuoteV1, parseDeliveryZoneListV1, parseDeliveryZoneMatchRequestV1, parseDeliveryZoneMatchResultV1, parseListDeliveryZonesQueryV1,
  parseDeliveryCoverageSettingV1, parseReadDeliveryCoverageSettingQueryV1, parseRequestDeliveryQuoteCommandV1, parseSetDeliveryCoverageSettingCommandV1,
  parseSetDeliveryCoverageSettingResultV1, parseSettlementSearchRequestV1, parseSettlementSearchResultV1, parseUpsertDeliveryZoneCommandV1,
  parseUpsertDeliveryZoneResultV1,
  type DeliveryCoverageSettingV1, type DeliveryQuoteV1, type DeliveryZoneListV1, type DeliveryZoneMatchResultV1, type DeliveryZoneV1,
  type SetDeliveryCoverageSettingResultV1, type SettlementSearchResultV1, type UpsertDeliveryZoneResultV1 } from "@super-restaurant/shared-types";

export type DeliveryRequestResult<T> = { readonly ok: true; readonly value: T } |
  { readonly ok: false; readonly error: "invalid" | "denied" | "missing" | "conflict" | "unavailable" };
export type DeliveryOperation = "list" | "upsert" | "quote" | "settlements/search" | "coverage-setting/read" | "coverage-setting/set";

export function formatDeliveryMatch(match: DeliveryZoneMatchResultV1, locale: string): string {
  // The server composes the exact reason; show it verbatim instead of inventing copy.
  if (match.coverageStatus === "not_covered") return match.reason?.message ?? "Fuera de cobertura";
  const fee = new Intl.NumberFormat(locale, { style: "currency", currency: match.currency }).format(match.feeMinor / 100);
  const startMinutes = Math.round((Date.parse(match.promiseStart) - Date.parse(match.evaluatedAt)) / 60_000);
  const endMinutes = Math.round((Date.parse(match.promiseEnd) - Date.parse(match.evaluatedAt)) / 60_000);
  const reason = match.reason?.message;
  return `Zona ${match.zoneName} · Envío ${fee} · ${startMinutes}-${endMinutes} min${reason === undefined ? "" : `. ${reason}`}`;
}

function canonicalize(input: string, maxLength: number): string[] {
  if (typeof input !== "string") return [];
  const entries = input.split(/[,\n]/u).map((value) => value.trim()).filter(Boolean);
  if (entries.length > 500 || entries.some((value) => value.length > maxLength || /[\p{Cc}\p{Cf}]/u.test(value))) return [];
  return [...new Set(entries)].sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
}

export function canonicalizePostalCodes(input: string): string[] { return canonicalize(input, 32); }
export function canonicalizeLocalities(input: string): string[] { return canonicalize(input, 200); }

/** The display facts a chip needs; the server includes readable settlement summaries, with a safe fallback for legacy rows. */
export interface SettlementChoiceV1 {
  readonly settlementId: string;
  readonly name: string;
  readonly postalCode: string;
}

export function mergeSettlementChoices(current: readonly SettlementChoiceV1[], added: readonly SettlementChoiceV1[]): readonly SettlementChoiceV1[] {
  const byId = new Map(current.map((choice) => [choice.settlementId, choice] as const));
  for (const choice of added) byId.set(choice.settlementId, { settlementId: choice.settlementId, name: choice.name, postalCode: choice.postalCode });
  return [...byId.values()];
}

export function removeSettlementChoice(current: readonly SettlementChoiceV1[], settlementId: string): readonly SettlementChoiceV1[] {
  return current.filter((choice) => choice.settlementId !== settlementId);
}

/** Sends exactly the chips shown, deduplicated and ordered so equivalent selections serialize alike. */
export function settlementIdsOf(choices: readonly SettlementChoiceV1[]): readonly string[] {
  return [...new Set(choices.map((choice) => choice.settlementId))].sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
}

export interface SettlementClaimConflictV1 {
  readonly settlementId: string;
  readonly zoneId: string;
  readonly zoneName: string;
}

/** A settlement can only be claimed by one active zone per Branch; the server rejects the rest as conflict. */
export function settlementClaimConflicts(
  settlementIds: readonly string[],
  zones: readonly Pick<DeliveryZoneV1, "zoneId" | "name" | "active" | "settlementIds">[],
  editingZoneId?: string,
): readonly SettlementClaimConflictV1[] {
  const wanted = new Set(settlementIds);
  const conflicts: SettlementClaimConflictV1[] = [];
  for (const zone of zones) {
    if (!zone.active || zone.zoneId === editingZoneId) continue;
    for (const settlementId of zone.settlementIds) {
      if (wanted.has(settlementId)) conflicts.push({ settlementId, zoneId: zone.zoneId, zoneName: zone.name });
    }
  }
  return conflicts;
}

/** Converts a decimal field to minor units without floating point arithmetic. */
export function parseDeliveryFeeMinor(input: string): number | undefined {
  if (!/^\d+(?:\.\d{1,2})?$/u.test(input)) return undefined;
  const [whole = "", fractional = ""] = input.split(".");
  const amount = BigInt(whole) * 100n + BigInt(fractional.padEnd(2, "0"));
  return amount <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(amount) : undefined;
}

export function formatDeliveryQuote(quote: DeliveryQuoteV1, locale: string): { status: string; fee: string; window: string; expiry: string } {
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: quote.timeZone });
  const fee = new Intl.NumberFormat(locale, { style: "currency", currency: quote.currency }).format((quote.override?.feeMinor ?? quote.feeMinor) / 100);
  return {
    status: quote.coverageStatus === "covered" ? "Con cobertura" : "Fuera de cobertura",
    fee,
    window: `${date.format(new Date(quote.override?.promiseStart ?? quote.promiseStart))} – ${date.format(new Date(quote.override?.promiseEnd ?? quote.promiseEnd))}`,
    expiry: date.format(new Date(quote.expiresAt)),
  };
}

/** A quote belongs only to the currently displayed Capture address snapshot. */
export function quoteMatchesDeliverySnapshot(
  quote: DeliveryQuoteV1,
  captureDraftId: string | undefined,
  fulfillmentSnapshotRef: string | null | undefined,
): boolean {
  return captureDraftId !== undefined && fulfillmentSnapshotRef != null
    && quote.captureDraftId === captureDraftId && quote.addressSnapshotRef === fulfillmentSnapshotRef;
}

export function requestDelivery(token: string, baseUrl: string, operation: "match", input: unknown): Promise<DeliveryRequestResult<DeliveryZoneMatchResultV1>>;
export function requestDelivery(token: string, baseUrl: string, operation: "settlements/search", input: unknown): Promise<DeliveryRequestResult<SettlementSearchResultV1>>;
export function requestDelivery(token: string, baseUrl: string, operation: "coverage-setting/read", input: unknown): Promise<DeliveryRequestResult<DeliveryCoverageSettingV1>>;
export function requestDelivery(token: string, baseUrl: string, operation: "coverage-setting/set", input: unknown): Promise<DeliveryRequestResult<SetDeliveryCoverageSettingResultV1>>;
export function requestDelivery(token: string, baseUrl: string, operation: DeliveryOperation, input: unknown): Promise<DeliveryRequestResult<DeliveryZoneListV1 | UpsertDeliveryZoneResultV1 | DeliveryQuoteV1 | DeliveryCoverageSettingV1 | SetDeliveryCoverageSettingResultV1>>;
export async function requestDelivery(token: string, baseUrl: string, operation: DeliveryOperation | "match", input: unknown):
  Promise<DeliveryRequestResult<DeliveryZoneListV1 | UpsertDeliveryZoneResultV1 | DeliveryQuoteV1 | DeliveryZoneMatchResultV1 | SettlementSearchResultV1 | DeliveryCoverageSettingV1 | SetDeliveryCoverageSettingResultV1>> {
  const listCommand = operation === "list" ? parseListDeliveryZonesQueryV1(input) : undefined;
  const upsertCommand = operation === "upsert" ? parseUpsertDeliveryZoneCommandV1(input) : undefined;
  const quoteCommand = operation === "quote" ? parseRequestDeliveryQuoteCommandV1(input) : undefined;
  const matchCommand = operation === "match" ? parseDeliveryZoneMatchRequestV1(input) : undefined;
  const searchCommand = operation === "settlements/search" ? parseSettlementSearchRequestV1(input) : undefined;
  const readSettingCommand = operation === "coverage-setting/read" ? parseReadDeliveryCoverageSettingQueryV1(input) : undefined;
  const setSettingCommand = operation === "coverage-setting/set" ? parseSetDeliveryCoverageSettingCommandV1(input) : undefined;
  const command = listCommand ?? upsertCommand ?? quoteCommand ?? matchCommand ?? searchCommand ?? readSettingCommand ?? setSettingCommand;
  if (command === undefined) return { ok: false, error: "invalid" };
  try {
    const response = await fetch(`${baseUrl}/api/v1/delivery-zones/${operation}`, {
      method: "POST", cache: "no-store", signal: AbortSignal.timeout(10_000),
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(command),
    });
    if (!response.ok) return { ok: false, error: response.status === 400 ? "invalid"
      : response.status === 401 || response.status === 403 ? "denied" : response.status === 404 ? "missing"
        : response.status === 409 ? "conflict" : "unavailable" };
    const body: unknown = await response.json();
    if (operation === "list") {
      const value = parseDeliveryZoneListV1(body);
      if (value === undefined || listCommand === undefined || listCommand.scope.restaurantId !== value.scope.restaurantId
        || listCommand.scope.kind !== value.scope.kind || (listCommand.scope.kind === "branch"
          && (value.scope.kind !== "branch" || listCommand.scope.branchId !== value.scope.branchId))) return { ok: false, error: "unavailable" };
      return { ok: true, value };
    }
    if (operation === "upsert") {
      const value = parseUpsertDeliveryZoneResultV1(body);
      if (value === undefined || upsertCommand === undefined || value.zone.zoneId !== upsertCommand.zoneId
        || value.zone.restaurantId !== upsertCommand.scope.restaurantId || value.zone.branchId !== upsertCommand.scope.branchId
        || value.zone.version !== upsertCommand.expectedVersion + 1) return { ok: false, error: "unavailable" };
      return { ok: true, value };
    }
    if (operation === "match") {
      const value = parseDeliveryZoneMatchResultV1(body);
      return value === undefined ? { ok: false, error: "unavailable" } : { ok: true, value };
    }
    if (operation === "settlements/search") {
      const value = parseSettlementSearchResultV1(body);
      if (value === undefined || searchCommand === undefined
        || value.scope.restaurantId !== searchCommand.scope.restaurantId
        || value.scope.branchId !== searchCommand.scope.branchId) return { ok: false, error: "unavailable" };
      return { ok: true, value };
    }
    if (operation === "coverage-setting/read") {
      const value = parseDeliveryCoverageSettingV1(body);
      if (value === undefined || readSettingCommand === undefined
        || value.scope.restaurantId !== readSettingCommand.scope.restaurantId
        || value.scope.branchId !== readSettingCommand.scope.branchId) return { ok: false, error: "unavailable" };
      return { ok: true, value };
    }
    if (operation === "coverage-setting/set") {
      const value = parseSetDeliveryCoverageSettingResultV1(body);
      if (value === undefined || setSettingCommand === undefined
        || value.scope.restaurantId !== setSettingCommand.scope.restaurantId
        || value.scope.branchId !== setSettingCommand.scope.branchId
        || value.enabled !== setSettingCommand.enabled) return { ok: false, error: "unavailable" };
      return { ok: true, value };
    }
    const value = parseDeliveryQuoteV1(body);
    if (value === undefined || quoteCommand === undefined || value.restaurantId !== quoteCommand.scope.restaurantId
      || value.branchId !== quoteCommand.scope.branchId || value.captureDraftId !== quoteCommand.captureDraftId
      || value.scheduledFor !== quoteCommand.scheduledFor) return { ok: false, error: "unavailable" };
    return { ok: true, value };
  } catch { return { ok: false, error: "unavailable" }; }
}
