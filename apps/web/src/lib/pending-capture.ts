import type { CustomerDirectoryDetailV1 } from "@super-restaurant/shared-types";

/**
 * One-shot hand-off of the customer chosen in the customer view/search when opening a new capture.
 * It survives the client-side route transition to /app/capture even if the server-rendered page
 * does not receive the query parameter, and expires quickly so a stale id never leaks later.
 */
const STORAGE_KEY = "superrestaurant.pending-capture-customer";
const MAX_AGE_MS = 60_000;
const MAX_NAME_LENGTH = 120;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export interface PendingCaptureCustomer {
  readonly customerId: string;
  readonly displayName?: string;
  /** Already-loaded directory detail; lets the capture open without fetching the customer again. */
  readonly detail?: CustomerDirectoryDetailV1;
}

function normalizeDisplayName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  return trimmed.slice(0, MAX_NAME_LENGTH);
}

function normalizeDetail(value: unknown, customerId: string): CustomerDirectoryDetailV1 | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const candidate = value as {
    readonly schemaVersion?: unknown;
    readonly customer?: { readonly customerId?: unknown; readonly displayName?: unknown; readonly phones?: unknown };
    readonly addresses?: unknown;
  };
  if (candidate.schemaVersion !== 1 || typeof candidate.customer !== "object" || candidate.customer === null
    || candidate.customer.customerId !== customerId || typeof candidate.customer.displayName !== "string"
    || !Array.isArray(candidate.customer.phones) || !Array.isArray(candidate.addresses)) return undefined;
  return value as CustomerDirectoryDetailV1;
}

export function rememberPendingCaptureCustomer(customerId: string, displayName?: string, detail?: CustomerDirectoryDetailV1): void {
  if (!UUID_PATTERN.test(customerId) || typeof window === "undefined") return;
  const name = normalizeDisplayName(displayName ?? detail?.customer.displayName);
  const storedDetail = detail !== undefined && detail.customer.customerId === customerId ? detail : undefined;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
      at: Date.now(),
      customerId,
      ...(name === undefined ? {} : { displayName: name }),
      ...(storedDetail === undefined ? {} : { detail: storedDetail }),
    }));
  } catch {
    // Storage unavailable/full: the capture page still receives the URL query parameter.
  }
}

/** Remembers the customer embedded in a capture URL (for keyboard/shortcut navigation). */
export function rememberPendingCaptureCustomerFromHref(href: string, displayName?: string,
  detail?: CustomerDirectoryDetailV1): void {
  try {
    const customerId = new URL(href, "http://localhost").searchParams.get("customerId");
    if (customerId !== null) rememberPendingCaptureCustomer(customerId, displayName, detail);
  } catch {
    // Ignore malformed targets; normal navigation handles them.
  }
}

/** Consumes the remembered customer, ignoring expired or malformed entries. */
export function takePendingCaptureCustomer(): PendingCaptureCustomer | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    window.sessionStorage.removeItem(STORAGE_KEY);
    if (raw === null) return undefined;
    const parsed = JSON.parse(raw) as {
      readonly at?: unknown;
      readonly customerId?: unknown;
      readonly displayName?: unknown;
      readonly detail?: unknown;
    };
    if (typeof parsed.at !== "number" || typeof parsed.customerId !== "string"
      || Date.now() - parsed.at > MAX_AGE_MS || !UUID_PATTERN.test(parsed.customerId)) return undefined;
    const displayName = normalizeDisplayName(parsed.displayName);
    const detail = normalizeDetail(parsed.detail, parsed.customerId);
    return {
      customerId: parsed.customerId,
      ...(displayName === undefined ? {} : { displayName }),
      ...(detail === undefined ? {} : { detail }),
    };
  } catch {
    return undefined;
  }
}
