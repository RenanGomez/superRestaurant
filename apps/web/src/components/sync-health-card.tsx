"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { BranchScope } from "@super-restaurant/shared-types";

import { getSyncFollowerNotice } from "../lib/offline/runtime-sync-runner";
import { buildSyncHealth, type SyncHealthTone } from "../lib/sync-health";
import {
  EMPTY_WEB_SYNC_SNAPSHOT,
  getWebSyncBridge,
  normalizeScopedSyncSnapshot,
  summarizeSyncEvents,
  WEB_SYNC_STATE_CHANGED_EVENT,
  type WebSyncUiSnapshot,
} from "../lib/sync-ui";

const CARD_CLASSES: Readonly<Record<SyncHealthTone, string>> = {
  attention: "border-accent bg-accent-soft",
  neutral: "border-border bg-surface",
  offline: "border-border bg-bg",
};

export interface SyncHealthCardProps {
  readonly scope?: BranchScope | undefined;
  readonly initialConfirmedAt: string | null;
  readonly timeZone?: string | undefined;
}

/**
 * Dashboard summary of the sync state the shell already tracks. It listens to the same event and
 * runtime as `SyncStatusBar` and delegates the copy to `buildSyncHealth`; it never schedules work
 * or talks to the API, so it stays a read-only view.
 */
export function SyncHealthCard({ scope, initialConfirmedAt, timeZone }: SyncHealthCardProps): ReactNode {
  const [online, setOnline] = useState(true);
  const [snapshot, setSnapshot] = useState<WebSyncUiSnapshot>(EMPTY_WEB_SYNC_SNAPSHOT);
  const [followerNotice, setFollowerNotice] = useState<string | null>(() => getSyncFollowerNotice());

  const readState = useCallback((): void => {
    setFollowerNotice(getSyncFollowerNotice());
    if (scope === undefined) {
      setSnapshot(EMPTY_WEB_SYNC_SNAPSHOT);
      return;
    }
    const bridge = getWebSyncBridge();
    if (bridge === undefined) {
      setSnapshot(EMPTY_WEB_SYNC_SNAPSHOT);
      return;
    }
    try {
      setSnapshot(normalizeScopedSyncSnapshot(bridge.getSnapshot(scope), scope));
    } catch {
      setSnapshot(EMPTY_WEB_SYNC_SNAPSHOT);
    }
  }, [scope]);

  useEffect(() => {
    if (typeof navigator !== "undefined") {
      setOnline(navigator.onLine);
    }
    readState();

    const bridge = getWebSyncBridge();
    const unsubscribeBridge = bridge?.subscribe?.(readState);

    const handleStateChange = (): void => {
      readState();
    };
    const handleOffline = (): void => {
      setOnline(false);
    };
    const handleOnline = (): void => {
      setOnline(true);
      readState();
    };
    const handleVisibility = (): void => {
      if (document.visibilityState === "visible") readState();
    };

    window.addEventListener(WEB_SYNC_STATE_CHANGED_EVENT, handleStateChange);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      unsubscribeBridge?.();
      window.removeEventListener(WEB_SYNC_STATE_CHANGED_EVENT, handleStateChange);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [readState]);

  const counts = summarizeSyncEvents(snapshot.events);
  const pendingReviewCount = (snapshot.localManualReviewCases ?? []).filter(
    (item) => item.status === "open",
  ).length;
  const health = buildSyncHealth({
    followerNotice,
    lastConfirmedAt: snapshot.lastConfirmedSyncAt ?? initialConfirmedAt,
    online,
    pendingCount: counts.pendingCount,
    pendingReviewCount,
    timeZone,
  });
  const hasAction = health.tone !== "neutral";

  return (
    <section
      aria-label="Salud de sincronización"
      data-sync-health-tone={health.tone}
      className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-lg border px-3 py-2 ${CARD_CLASSES[health.tone]}`}
    >
      <div role="status" aria-live="polite" className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <p className="text-[13px] font-semibold text-text">{health.headline}</p>
        <p className="min-w-0 break-words text-[12px] text-text-muted">{health.detail}</p>
      </div>

      {hasAction && (
        <Link
          href="/app/sync"
          className="link-text inline-flex min-h-11 shrink-0 items-center rounded-lg border border-border bg-surface px-3 text-xs font-semibold transition-colors motion-reduce:transition-none hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Ver sincronización
        </Link>
      )}
    </section>
  );
}
