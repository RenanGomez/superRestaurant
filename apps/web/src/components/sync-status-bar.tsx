"use client";

import Link from "next/link";
import type { MouseEvent, ReactNode } from "react";
import type { BranchScope, SyncConnectivityStateV1 } from "@super-restaurant/shared-types";

import { formatSyncTime, getConnectivityPresentation } from "../lib/sync-ui";
import { useSyncStatus } from "./use-sync-status";

const BADGE_CLASSES: Readonly<Record<SyncConnectivityStateV1, string>> = {
  degraded: "inline-flex items-center gap-2 rounded-full border border-selected bg-accent-soft px-2.5 py-1 text-xs font-semibold text-text",
  offline: "inline-flex items-center gap-2 rounded-full border border-border bg-bg px-2.5 py-1 text-xs font-semibold text-text",
  online: "inline-flex items-center gap-2 rounded-full border border-success bg-success-bg px-2.5 py-1 text-xs font-semibold text-text",
  reconnecting: "inline-flex items-center gap-2 rounded-full border border-accent bg-accent-soft px-2.5 py-1 text-xs font-semibold text-text",
  sync_blocked: "inline-flex items-center gap-2 rounded-full border border-error bg-error-bg px-2.5 py-1 text-xs font-semibold text-error",
};

const DOT_CLASSES: Readonly<Record<SyncConnectivityStateV1, string>> = {
  degraded: "h-2.5 w-2.5 shrink-0 rounded-full bg-selected",
  offline: "h-2.5 w-2.5 shrink-0 rounded-full bg-text-muted",
  online: "h-2.5 w-2.5 shrink-0 rounded-full bg-success",
  reconnecting: "h-2.5 w-2.5 shrink-0 rounded-full bg-accent motion-safe:animate-pulse",
  sync_blocked: "h-2.5 w-2.5 shrink-0 rounded-full bg-error",
};

export interface SyncStatusBarProps {
  readonly scope?: BranchScope | undefined;
  readonly initialServerReachable?: boolean | null | undefined;
  readonly initialConfirmedAt: string | null;
  readonly timeZone?: string | undefined;
  readonly onOpenSync?: ((event: MouseEvent<HTMLAnchorElement>) => void) | undefined;
}

/**
 * Bar displaying real connectivity state, pending sync count, and last confirmed sync time
 * without overlapping the operational area.
 */
export function SyncStatusBar({
  scope,
  initialServerReachable,
  initialConfirmedAt,
  timeZone,
  onOpenSync,
}: SyncStatusBarProps): ReactNode {
  const { connectivityState, pendingCount, attentionTotal, confirmedAt, followerNotice } =
    useSyncStatus({ scope, initialServerReachable, initialConfirmedAt });
  const presentation = getConnectivityPresentation(connectivityState);
  const formattedTime = formatSyncTime(confirmedAt, timeZone);

  return (
    <section
      aria-label="Estado de conexión y sincronización"
      data-connectivity-state={connectivityState}
      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border bg-bg px-3 py-1.5 sm:px-8 lg:border-0 lg:bg-transparent lg:px-0 lg:py-0"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        <span
          role="status"
          aria-live="polite"
          className={BADGE_CLASSES[connectivityState]}
        >
          <span aria-hidden="true" className={DOT_CLASSES[connectivityState]} />
          <span>{presentation.label}</span>
        </span>

        <span className="text-xs text-text-muted">
          {pendingCount > 0 ? (
            <span className="font-semibold text-text">Pendientes: {pendingCount}</span>
          ) : (
            <span>Sin pendientes</span>
          )}
        </span>

        {attentionTotal > 0 && (
          <span className="rounded-full border border-error bg-error-bg px-2 py-0.5 text-xs font-semibold text-error">
            Requiere revisión: {attentionTotal}
          </span>
        )}

        <span className="text-xs text-text-muted">
          {formattedTime !== null ? `Última confirmación: ${formattedTime}` : "Última confirmación: sin confirmar"}
        </span>

        {followerNotice !== null && (
          <span role="note" className="text-xs text-text-muted">
            {followerNotice}
          </span>
        )}
      </div>

      <Link
        href="/app/sync"
        {...(onOpenSync === undefined ? {} : { onClick: onOpenSync })}
        className="link-text inline-flex min-h-11 shrink-0 items-center rounded-lg border border-border bg-surface px-3 text-xs font-semibold transition-colors motion-reduce:transition-none hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        Ver sincronización
      </Link>
    </section>
  );
}
