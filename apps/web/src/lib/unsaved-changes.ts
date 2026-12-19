/** Client-only registry of pages/layers with unsaved edits. Global shortcuts and navigation ask it
 *  before leaving; each editor registers itself and clears on unmount. */
const sources = new Set<string>();
let captureTargetHref: string | null = null;
let captureTargetCustomerName: string | undefined;

export function setUnsavedChanges(source: string, dirty: boolean): void {
  if (dirty) sources.add(source);
  else sources.delete(source);
}

export function hasUnsavedChanges(): boolean {
  return sources.size > 0;
}

/** Contextual capture target (for example the client view's «Nueva orden»), cleared on leaving it. */
export function setCaptureTargetHref(href: string | null, customerName?: string): void {
  captureTargetHref = href;
  captureTargetCustomerName = href === null ? undefined : customerName;
}

export function getCaptureTargetHref(): string {
  return captureTargetHref ?? "/app/capture?focus=customer";
}

export function getCaptureTargetCustomerName(): string | undefined {
  return captureTargetHref === null ? undefined : captureTargetCustomerName;
}
