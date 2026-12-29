import type { CustomerDirectoryDetailV1 } from "@super-restaurant/shared-types";

/** Client-only registry of pages/layers with unsaved edits. Global shortcuts and navigation ask it
 *  before leaving; each editor registers itself and clears on unmount. */
const sources = new Set<string>();
let captureTargetHref: string | null = null;
let captureTargetCustomerName: string | undefined;
let captureTargetCustomerDetail: CustomerDirectoryDetailV1 | undefined;

export function setUnsavedChanges(source: string, dirty: boolean): void {
  if (dirty) sources.add(source);
  else sources.delete(source);
}

export function hasUnsavedChanges(): boolean {
  return sources.size > 0;
}

/** Contextual capture target (for example the client view's «Nueva orden»), cleared on leaving it. */
export function setCaptureTargetHref(href: string | null, customerName?: string,
  customerDetail?: CustomerDirectoryDetailV1): void {
  captureTargetHref = href;
  captureTargetCustomerName = href === null ? undefined : customerName;
  captureTargetCustomerDetail = href === null ? undefined : customerDetail;
}

export function getCaptureTargetHref(): string {
  return captureTargetHref ?? "/app/capture?focus=customer";
}

export function getCaptureTargetCustomerName(): string | undefined {
  return captureTargetHref === null ? undefined : captureTargetCustomerName;
}

export function getCaptureTargetCustomerDetail(): CustomerDirectoryDetailV1 | undefined {
  return captureTargetHref === null ? undefined : captureTargetCustomerDetail;
}
