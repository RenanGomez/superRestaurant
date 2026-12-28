"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { BranchScope, SyncConnectivityStateV1 } from "@super-restaurant/shared-types";

import { checkSyncConnectivityAction } from "../app/app/sync/actions";
import { getSyncFollowerNotice } from "../lib/offline/runtime-sync-runner";
import {
  deriveConnectivityState,
  EMPTY_WEB_SYNC_SNAPSHOT,
  getWebSyncBridge,
  normalizeScopedSyncSnapshot,
  summarizeSyncEvents,
  WEB_SYNC_STATE_CHANGED_EVENT,
  type WebSyncUiSnapshot,
} from "../lib/sync-ui";

const PROBE_THROTTLE_MS = 30_000;

export interface UseSyncStatusOptions {
  readonly scope?: BranchScope | undefined;
  readonly initialServerReachable?: boolean | null | undefined;
  readonly initialConfirmedAt: string | null;
}

export interface SyncStatus {
  readonly connectivityState: SyncConnectivityStateV1;
  /** `null` until the server has been probed (or assumed reachable by the caller). */
  readonly serverReachable: boolean | null;
  readonly pendingCount: number;
  /** Rejected, conflicting and manual-review items. */
  readonly attentionTotal: number;
  readonly confirmedAt: string | null;
  readonly followerNotice: string | null;
}

/**
 * Live connectivity and outbox state of the active branch: throttled server probe, browser
 * online/offline and visibility events, and the offline bridge snapshot.
 */
export function useSyncStatus({ scope, initialServerReachable, initialConfirmedAt }: UseSyncStatusOptions): SyncStatus {
  const [browserOnline, setBrowserOnline] = useState(true);
  const [serverReachable, setServerReachable] = useState<boolean | null>(
    initialServerReachable ?? (initialConfirmedAt !== null ? true : null),
  );
  const [reconnecting, setReconnecting] = useState(false);
  const [confirmedAt, setConfirmedAt] = useState<string | null>(initialConfirmedAt);
  const [openReviewCount, setOpenReviewCount] = useState<number>(0);
  const [snapshot, setSnapshot] = useState<WebSyncUiSnapshot>(EMPTY_WEB_SYNC_SNAPSHOT);
  const [followerNotice, setFollowerNotice] = useState<string | null>(() => getSyncFollowerNotice());

  const lastProbeAtRef = useRef(0);
  const probingRef = useRef(false);

  const readBridgeSnapshot = useCallback((): void => {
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
      const normalized = normalizeScopedSyncSnapshot(bridge.getSnapshot(scope), scope);
      setSnapshot(normalized);
      if (normalized.lastConfirmedSyncAt !== null) {
        setConfirmedAt(normalized.lastConfirmedSyncAt);
      }
    } catch {
      setSnapshot(EMPTY_WEB_SYNC_SNAPSHOT);
    }
  }, [scope]);

  const runServerProbe = useCallback(async (force: boolean): Promise<void> => {
    if (scope === undefined || probingRef.current) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setBrowserOnline(false);
      setServerReachable(false);
      setReconnecting(false);
      return;
    }
    const now = Date.now();
    if (!force && now - lastProbeAtRef.current < PROBE_THROTTLE_MS) return;

    probingRef.current = true;
    lastProbeAtRef.current = now;
    try {
      const result = await checkSyncConnectivityAction();
      if (result.ok) {
        setServerReachable(true);
        if (result.syncConfirmedAt !== null) {
          setConfirmedAt(result.syncConfirmedAt);
        }
        if (result.openManualReviewCount !== null) {
          setOpenReviewCount(result.openManualReviewCount);
        }
      } else if (result.reason === "unavailable") {
        setServerReachable(false);
      }
    } catch {
      setServerReachable(false);
    } finally {
      probingRef.current = false;
      setReconnecting(false);
    }
  }, [scope]);

  useEffect(() => {
    if (typeof navigator !== "undefined") {
      setBrowserOnline(navigator.onLine);
    }
    readBridgeSnapshot();
    void runServerProbe(false);

    const bridge = getWebSyncBridge();
    const unsubscribeBridge = bridge?.subscribe?.(() => {
      readBridgeSnapshot();
    });

    const handleBridgeEvent = (): void => {
      readBridgeSnapshot();
    };
    const handleOffline = (): void => {
      setBrowserOnline(false);
      setServerReachable(false);
      setReconnecting(false);
    };
    const handleOnline = (): void => {
      setBrowserOnline(true);
      setReconnecting(true);
      void runServerProbe(true);
    };
    const handleVisibility = (): void => {
      if (document.visibilityState === "visible") {
        readBridgeSnapshot();
        void runServerProbe(false);
      }
    };

    window.addEventListener(WEB_SYNC_STATE_CHANGED_EVENT, handleBridgeEvent);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      unsubscribeBridge?.();
      window.removeEventListener(WEB_SYNC_STATE_CHANGED_EVENT, handleBridgeEvent);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [readBridgeSnapshot, runServerProbe]);

  const counts = summarizeSyncEvents(snapshot.events);
  const localOpenReviews = (snapshot.localManualReviewCases ?? []).filter((item) => item.status === "open").length;
  const totalOpenReviews = Math.max(openReviewCount, localOpenReviews);

  const connectivityState = deriveConnectivityState({
    blockedEventCount: counts.blockedCount,
    browserOnline,
    openManualReviewCount: totalOpenReviews,
    reconnecting: reconnecting || snapshot.syncing,
    resyncRequired: snapshot.resyncRequired,
    retryWaitCount: counts.retryWaitCount,
    schemaOutdated: snapshot.schemaOutdated || counts.hasSchemaOutdated,
    scopeRevoked: snapshot.scopeRevoked,
    serverReachable,
    storageQuarantined: snapshot.storageQuarantined,
  });

  const effectiveConfirmedAt = snapshot.lastConfirmedSyncAt ?? confirmedAt;
  const attentionTotal =
    counts.rejectedCount + counts.conflictCount + Math.max(counts.manualReviewCount, totalOpenReviews);

  return {
    connectivityState,
    serverReachable,
    pendingCount: counts.pendingCount,
    attentionTotal,
    confirmedAt: effectiveConfirmedAt,
    followerNotice,
  };
}
