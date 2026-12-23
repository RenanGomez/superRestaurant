"use client";

import { useEffect, useTransition, type DragEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";

export type BoardDragForms = Readonly<Partial<Record<string, string>>>;

interface DragPayload {
  readonly canFail: boolean;
  readonly forms: BoardDragForms;
  readonly fromState: string;
  readonly orderId: string;
}

export function DragCard({ canFail = false, children, forms, fromState, orderId }: {
  readonly canFail?: boolean;
  readonly children: ReactNode;
  readonly forms: BoardDragForms;
  readonly fromState: string;
  readonly orderId: string;
}) {
  function onDragStart(event: DragEvent<HTMLDivElement>): void {
    const payload: DragPayload = { canFail, forms, fromState, orderId };
    event.dataTransfer.setData("text/plain", JSON.stringify(payload));
    event.dataTransfer.effectAllowed = "move";
  }
  return <div draggable onDragStart={onDragStart}>{children}</div>;
}

export function DropColumn({ children, targetState }: { readonly children: ReactNode; readonly targetState: string }) {
  return <div className="min-w-0" onDragOver={(event) => { if (event.dataTransfer.types.includes("text/plain")) event.preventDefault(); }} onDrop={(event) => {
    event.preventDefault();
    let payload: unknown;
    try { payload = JSON.parse(event.dataTransfer.getData("text/plain")); } catch { return; }
    if (typeof payload !== "object" || payload === null) return;
    const { canFail, forms, fromState, orderId } = payload as Partial<DragPayload>;
    if (typeof fromState !== "string" || typeof orderId !== "string"
      || typeof forms !== "object" || forms === null) return;
    if (targetState === fromState) return;
    if (targetState === "assigned" && fromState === "pending") return;
    if (targetState === "failed") {
      if (canFail === true) window.location.assign(`/app/deliveries?fail=${encodeURIComponent(orderId)}`);
      return;
    }
    const formId = forms[targetState];
    if (typeof formId !== "string" || formId === "") return;
    const form = document.getElementById(formId);
    if (form instanceof HTMLFormElement) form.requestSubmit();
  }}>{children}</div>;
}

export function BoardRefresh() {
  const router = useRouter();
  const [, startTransition] = useTransition();
  useEffect(() => {
    function refreshWhenVisible(): void {
      if (document.visibilityState === "visible") startTransition(() => router.refresh());
    }
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => document.removeEventListener("visibilitychange", refreshWhenVisible);
  }, [router]);
  return null;
}
