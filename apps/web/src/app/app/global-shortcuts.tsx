"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { ariaKeyShortcut, dispatchShortcut, type ShortcutTable } from "../../lib/shortcut-dispatch";
import { getCaptureTargetCustomerDetail, getCaptureTargetCustomerName, getCaptureTargetHref, hasUnsavedChanges } from "../../lib/unsaved-changes";
import { rememberPendingCaptureCustomerFromHref } from "../../lib/pending-capture";
import { uiButton } from "../../lib/ui-classes";
import { useNavigationTrail } from "./navigation-trail";
import type { CustomerDirectoryDetailV1 } from "@super-restaurant/shared-types";

const button = uiButton();
const shortcuts: ShortcutTable = { capture: ariaKeyShortcut("capture") };

/**
 * App-wide Alt+N: from any page it opens Capture with the customer search focused; already in
 * Capture it only moves the focus there. When the current page reports unsaved edits, its own
 * in-app dialog asks first — never `window.confirm`.
 */
export function GlobalShortcuts(): ReactNode {
  const pathname = usePathname();
  const { pushWithTrail } = useNavigationTrail();
  const [pendingTarget, setPendingTarget] = useState<{
    readonly href: string;
    readonly customerName?: string | undefined;
    readonly customerDetail?: CustomerDirectoryDetailV1 | undefined;
  }>();
  const stayRef = useRef<HTMLButtonElement>(null);
  const inCapture = pathname === "/app/capture" || pathname.startsWith("/app/capture/");

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented || event.repeat) return;
      const target = event.target instanceof Element ? event.target : null;
      const id = dispatchShortcut({ key: event.key, code: event.code, ctrlKey: event.ctrlKey,
        metaKey: event.metaKey, altKey: event.altKey, shiftKey: event.shiftKey, targetTag: target?.tagName,
        targetIsEditable: target instanceof HTMLElement && target.isContentEditable }, shortcuts);
      if (id !== "capture") return;
      event.preventDefault();
      if (inCapture) {
        // Never pull the caret out of an open modal or product sheet.
        if (document.querySelector('[role="dialog"][aria-modal="true"]') !== null) return;
        document.querySelector<HTMLInputElement>("[data-capture-customer-search]")?.focus();
        return;
      }
      const captureHref = getCaptureTargetHref();
      const customerName = getCaptureTargetCustomerName();
      const customerDetail = getCaptureTargetCustomerDetail();
      if (hasUnsavedChanges()) { setPendingTarget({ href: captureHref, customerName, customerDetail }); return; }
      rememberPendingCaptureCustomerFromHref(captureHref, customerName, customerDetail);
      pushWithTrail(captureHref);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inCapture, pushWithTrail]);

  useEffect(() => {
    function onBeforeUnload(event: BeforeUnloadEvent): void {
      if (!hasUnsavedChanges()) return;
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  useEffect(() => {
    if (pendingTarget === undefined) return;
    stayRef.current?.focus();
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape") { event.preventDefault(); setPendingTarget(undefined); }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pendingTarget]);

  useEffect(() => { setPendingTarget(undefined); }, [pathname]);

  if (pendingTarget === undefined) return null;
  return <div className="fixed inset-0 z-[60] flex items-end justify-center bg-[oklch(10%_0.02_250_/_.45)] sm:items-center"
    role="dialog" aria-modal="true" aria-labelledby="unsaved-changes-title"
    onClick={(event) => { if (event.target === event.currentTarget) setPendingTarget(undefined); }}>
    <div className="grid w-full max-w-md gap-3 rounded-t-2xl bg-surface p-4 sm:rounded-2xl">
      <h2 id="unsaved-changes-title" className="font-heading text-lg font-semibold">Hay cambios sin guardar</h2>
      <p className="text-sm text-text-muted">Si sales ahora, se perderán los cambios de esta página. Guarda o cancela primero.</p>
      <div className="flex justify-end gap-2">
        <button ref={stayRef} type="button" className={button} onClick={() => setPendingTarget(undefined)}>Quedarme</button>
        <button type="button" className={button} onClick={() => {
          const { href, customerName, customerDetail } = pendingTarget;
          setPendingTarget(undefined);
          rememberPendingCaptureCustomerFromHref(href, customerName, customerDetail);
          pushWithTrail(href);
        }}>Salir</button>
      </div>
    </div>
  </div>;
}
