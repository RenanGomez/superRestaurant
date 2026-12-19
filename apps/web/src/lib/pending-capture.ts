/**
 * One-shot hand-off of the customer chosen in the customer view when opening a new capture.
 * It survives the client-side route transition to /app/capture even if the server-rendered page
 * does not receive the query parameter, and expires quickly so a stale id never leaks later.
 */
const STORAGE_KEY = "superrestaurant.pending-capture-customer";
const MAX_AGE_MS = 60_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export function rememberPendingCaptureCustomer(customerId: string): void {
  if (!UUID_PATTERN.test(customerId) || typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ at: Date.now(), customerId }));
  } catch {
    // Storage unavailable: the capture page still receives the URL query parameter.
  }
}

/** Remembers the customer embedded in a capture URL (for keyboard/shortcut navigation). */
export function rememberPendingCaptureCustomerFromHref(href: string): void {
  try {
    const customerId = new URL(href, "http://localhost").searchParams.get("customerId");
    if (customerId !== null) rememberPendingCaptureCustomer(customerId);
  } catch {
    // Ignore malformed targets; normal navigation handles them.
  }
}

/** Consumes the remembered customer, ignoring expired or malformed entries. */
export function takePendingCaptureCustomer(): string | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    window.sessionStorage.removeItem(STORAGE_KEY);
    if (raw === null) return undefined;
    const parsed = JSON.parse(raw) as { readonly at?: unknown; readonly customerId?: unknown };
    if (typeof parsed.at !== "number" || typeof parsed.customerId !== "string"
      || Date.now() - parsed.at > MAX_AGE_MS || !UUID_PATTERN.test(parsed.customerId)) return undefined;
    return parsed.customerId;
  } catch {
    return undefined;
  }
}
