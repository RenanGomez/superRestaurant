/**
 * One-shot hand-off of the customer chosen in the customer view when opening a new capture.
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
}

function normalizeDisplayName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  return trimmed.slice(0, MAX_NAME_LENGTH);
}

export function rememberPendingCaptureCustomer(customerId: string, displayName?: string): void {
  if (!UUID_PATTERN.test(customerId) || typeof window === "undefined") return;
  const name = normalizeDisplayName(displayName);
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
      at: Date.now(), customerId, ...(name === undefined ? {} : { displayName: name }),
    }));
  } catch {
    // Storage unavailable: the capture page still receives the URL query parameter.
  }
}

/** Remembers the customer embedded in a capture URL (for keyboard/shortcut navigation). */
export function rememberPendingCaptureCustomerFromHref(href: string, displayName?: string): void {
  try {
    const customerId = new URL(href, "http://localhost").searchParams.get("customerId");
    if (customerId !== null) rememberPendingCaptureCustomer(customerId, displayName);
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
    const parsed = JSON.parse(raw) as { readonly at?: unknown; readonly customerId?: unknown; readonly displayName?: unknown };
    if (typeof parsed.at !== "number" || typeof parsed.customerId !== "string"
      || Date.now() - parsed.at > MAX_AGE_MS || !UUID_PATTERN.test(parsed.customerId)) return undefined;
    const displayName = normalizeDisplayName(parsed.displayName);
    return { customerId: parsed.customerId, ...(displayName === undefined ? {} : { displayName }) };
  } catch {
    return undefined;
  }
}
