"use client";

import { useFormStatus } from "react-dom";

const base = "inline-flex min-h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-70 lg:min-h-9";

export function DeliverySubmitButton({ idle, pending, tone = "primary" }: {
  readonly idle: string;
  readonly pending: string;
  readonly tone?: "danger" | "primary" | "secondary";
}) {
  const { pending: isPending } = useFormStatus();
  const colors = tone === "danger"
    ? "border-error bg-error text-white hover:brightness-90"
    : tone === "secondary"
      ? "border-border bg-surface text-text hover:bg-bg"
      : "border-accent bg-accent text-white hover:border-accent-hover hover:bg-accent-hover";
  return (
    <button type="submit" disabled={isPending} className={`${base} ${colors}`}>
      {isPending ? pending : idle}
    </button>
  );
}
