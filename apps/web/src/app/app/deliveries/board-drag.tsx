"use client";

import type { ReactNode } from "react";

export function DragCard({ children, formId, destination }: { readonly children: ReactNode; readonly formId: string; readonly destination: string }) {
  return <div draggable onDragStart={(event) => { event.dataTransfer.setData("text/plain", `${destination}:${formId}`); event.dataTransfer.effectAllowed = "move"; }}>{children}</div>;
}

export function DropColumn({ children, destination }: { readonly children: ReactNode; readonly destination: string }) {
  return <div className="min-w-0" onDragOver={(event) => { if (event.dataTransfer.types.includes("text/plain")) event.preventDefault(); }} onDrop={(event) => {
    event.preventDefault();
    const [target, formId] = event.dataTransfer.getData("text/plain").split(":");
    if (target !== destination || !formId) return;
    const form = document.getElementById(formId);
    if (form instanceof HTMLFormElement) form.requestSubmit();
  }}>{children}</div>;
}
