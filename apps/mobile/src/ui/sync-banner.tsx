import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { randomUUID } from "expo-crypto";
import type { MobileConfig } from "../config.js";
import type { MobileSession } from "../session.js";
import type { OrderDeliveryPlanV1 } from "../order-plan.js";
import {
  describeSyncBanner,
  EMPTY_MOBILE_SYNC_SNAPSHOT,
  type MobileSyncQueueItem,
  type MobileSyncSnapshot,
} from "../mobile-state.js";
import {
  enqueueCashCollectOffline,
  enqueueOrderPlanOffline,
  type MobileOfflineQueueResult,
  type OfflineCashCollectInput,
  type OfflineCashPreconditions,
} from "../order-submission.js";
import { createMobileOfflineTransport, openMobileOfflineRuntime } from "../offline/expo-offline.js";
import type { MobileOfflineRuntime } from "../offline/expo-offline.js";
import { DeviceSyncEngine, type OutboxEntry } from "@super-restaurant/sync-engine";
import {
  isSyncFinancialEntityTypeV1,
  type BranchScope,
  type SyncConnectivityStateV1,
} from "@super-restaurant/shared-types";

import { Badge, Button } from "./components.js";
import { createSyncBannerLifecycle } from "./sync-banner-lifecycle.js";
import { colors, radius, spacing, typography } from "./theme.js";

/**
 * Persistent connectivity bar of the mobile workspace.
 *
 * It stays visible in every tab so the operator always knows the device's
 * connectivity, the active branch and whether anything still has to reach the
 * server. The queue itself lives in `PendingSyncScreen`; this bar only opens it.
 */
export function SyncBanner({
  branchName,
  onOpenQueue,
  snapshot,
}: {
  readonly branchName: string | undefined;
  readonly onOpenQueue: () => void;
  readonly snapshot: MobileSyncSnapshot;
}): React.JSX.Element {
  const model = describeSyncBanner(snapshot, branchName);
  const offlineTone = snapshot.connectivity === "offline" && model.tone === "info";
  const toneStyle = model.tone === "error"
    ? styles.bannerError
    : model.tone === "success"
      ? styles.bannerSuccess
      : offlineTone
        ? styles.bannerWarning
        : styles.bannerInfo;
  const toneText = model.tone === "error"
    ? styles.textError
    : model.tone === "success"
      ? styles.textSuccess
      : offlineTone
        ? styles.textWarning
        : styles.textInfo;
  const dotColor = model.tone === "error"
    ? colors.danger
    : model.tone === "success"
      ? colors.success
      : offlineTone
        ? colors.warning
        : colors.info;

  return <View
    accessibilityLabel={model.message}
    accessibilityLiveRegion="polite"
    accessibilityRole="alert"
    style={[styles.banner, toneStyle]}
  >
    <View style={styles.bannerText}>
      <View style={styles.statusLine}>
        <View style={[styles.statusDot, { backgroundColor: dotColor }]} />
        <Text style={[styles.connectivity, toneText]}>{model.connectivityLabel}</Text>
      </View>
      {model.attentionLabel === undefined
        ? null
        : <Badge label={model.attentionLabel} tone="danger" />}
      <Text style={[styles.detail, toneText]}>{model.message}</Text>
    </View>
    <View style={styles.bannerActions}>
      <Button label="Ver pendientes" onPress={onOpenQueue} size="sm" variant="secondary" />
    </View>
  </View>;
}

/**
 * Runtime bridge between the mobile UI and the durable sync engine.
 *
 * The engine is opened from `src/offline` (the only module that touches
 * SQLCipher). If that is unavailable on this runtime — Expo web, Expo Go or a
 * build without the SQLCipher plugin — the bar says so and every offline action
 * is refused instead of pretending the change was saved.
 */
export interface MobileSyncBridge {
  readonly snapshot: MobileSyncSnapshot;
  readonly refresh: () => void;
  readonly retryAll: () => void;
  /**
   * Sign-out hook of the durable store. It closes the push gate synchronously and
   * then purges read caches, or locks the store while keeping pending evidence
   * encrypted (ADR-005 §5). Never wipes what the engine has not reconciled.
   */
  readonly releaseLocalData: () => Promise<void>;
  readonly queueOrder: (plan: OrderDeliveryPlanV1) => Promise<MobileOfflineQueueResult>;
  readonly queueCash: (
    cash: OfflineCashCollectInput,
    preconditions: OfflineCashPreconditions,
  ) => Promise<MobileOfflineQueueResult>;
}

function deviceConnectivity(): SyncConnectivityStateV1 {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return "offline";
  return "online";
}

function toQueueItem(entry: OutboxEntry): MobileSyncQueueItem {
  return Object.freeze({
    entityType: entry.entityType,
    errorCode: entry.lastErrorCode,
    eventId: entry.eventId,
    financial: isSyncFinancialEntityTypeV1(entry.entityType),
    localState: entry.localState,
    occurredAt: entry.occurredAt,
    operation: entry.operation,
    retryCount: entry.retryCount,
  });
}

export function useMobileSyncBridge(options: {
  readonly config: MobileConfig;
  readonly deviceId: string | undefined;
  readonly scope: { readonly branchId: string; readonly restaurantId: string } | undefined;
  readonly session: MobileSession | undefined;
}): MobileSyncBridge {
  const branchId = options.scope?.branchId;
  const restaurantId = options.scope?.restaurantId;
  const userId = options.session?.userId;
  const apiBaseUrl = options.config.apiBaseUrl;

  const [snapshot, setSnapshot] = useState<MobileSyncSnapshot>(EMPTY_MOBILE_SYNC_SNAPSHOT);
  const engineRef = useRef<DeviceSyncEngine | undefined>(undefined);
  const runtimeRef = useRef<MobileOfflineRuntime | undefined>(undefined);
  /** Deduplicates the sign-out purge so the local and provider paths share one run. */
  const releasePromiseRef = useRef<Promise<void> | undefined>(undefined);
  /** Guards against closing the same runtime twice (release owns the close). */
  const closedRef = useRef(false);
  const scopeRef = useRef<BranchScope | undefined>(undefined);
  const tokenRef = useRef<string | undefined>(options.session?.accessToken);
  const actorRef = useRef<string | undefined>(userId);
  const connectivityRef = useRef<SyncConnectivityStateV1>(deviceConnectivity());
  const storageRef = useRef(false);
  const syncingRef = useRef(false);
  const lastConfirmedRef = useRef<string | null>(null);

  useEffect(() => {
    tokenRef.current = options.session?.accessToken;
    actorRef.current = userId;
  }, [options.session?.accessToken, userId]);

  const refresh = useCallback(async (): Promise<void> => {
    const engine = engineRef.current;
    const active = scopeRef.current;
    if (engine === undefined || active === undefined) {
      setSnapshot((previous) => Object.freeze({
        ...previous,
        connectivity: connectivityRef.current,
        storageAvailable: storageRef.current,
      }));
      return;
    }
    try {
      const [entries] = await Promise.all([engine.getOutbox(active), engine.getStatusSummary(active)]);
      if (scopeRef.current !== active) return;
      setSnapshot(Object.freeze({
        connectivity: connectivityRef.current,
        items: Object.freeze(entries.map(toQueueItem)),
        lastConfirmedSyncAt: lastConfirmedRef.current,
        scope: Object.freeze({ branchId: active.branchId, restaurantId: active.restaurantId }),
        storageAvailable: true,
        syncing: syncingRef.current,
      }));
    } catch (error) {
      const code = typeof error === "object" && error !== null && "code" in error
        ? String((error as { readonly code?: unknown }).code)
        : error instanceof Error ? error.message : String(error);
      console.error(`[sync] refresh falló: ${code} ${error instanceof Error ? error.message : ""}`.trim());
      storageRef.current = false;
      setSnapshot((previous) => Object.freeze({ ...previous, storageAvailable: false }));
    }
  }, []);

  const syncNow = useCallback(async (): Promise<void> => {
    const engine = engineRef.current;
    const active = scopeRef.current;
    if (engine === undefined || active === undefined) return;
    syncingRef.current = true;
    void refresh();
    try {
      const result = await engine.sync(active);
      const revoked = result.push.revoked || result.pull.status === "revoked";
      const failed = result.push.failureCode !== null || result.pull.status === "failed";
      if (revoked) {
        connectivityRef.current = "sync_blocked";
        // AUTH_REVOKED / UNAUTHORIZED_SCOPE: lock the store and drop the revoked
        // read replica, but keep every pending event encrypted for reconciliation.
        // A failure here is surfaced (the outer catch marks the bridge offline),
        // never silently swallowed.
        const runtime = runtimeRef.current;
        if (runtime !== undefined) {
          await runtime.session.handleScopeRevocation(active);
        }
      } else if (failed) {
        connectivityRef.current = "offline";
      } else {
        connectivityRef.current = "online";
        lastConfirmedRef.current = new Date().toISOString();
      }
    } catch {
      connectivityRef.current = "offline";
    } finally {
      syncingRef.current = false;
      await refresh();
    }
  }, [refresh]);

  useEffect(() => {
    scopeRef.current = branchId !== undefined && restaurantId !== undefined
      ? Object.freeze({ branchId, restaurantId } as BranchScope)
      : undefined;
    const active = scopeRef.current;
    engineRef.current = undefined;
    storageRef.current = false;
    if (active === undefined || options.deviceId === undefined || userId === undefined) {
      setSnapshot(Object.freeze({ ...EMPTY_MOBILE_SYNC_SNAPSHOT, connectivity: connectivityRef.current }));
      return;
    }

    const emptySnapshot = (): MobileSyncSnapshot =>
      Object.freeze({ ...EMPTY_MOBILE_SYNC_SNAPSHOT, connectivity: connectivityRef.current });
    let runtime: Awaited<ReturnType<typeof openMobileOfflineRuntime>> | undefined;

    const lifecycle = createSyncBannerLifecycle({
      loadHealth: (opened) => opened.storage.getStorageHealth(),
      onDiscard: async (opened) => {
        closedRef.current = true;
        opened.session.closePushGate();
        try {
          await opened.session.prepareSignOut();
        } finally {
          await opened.close();
        }
      },
      onOpened: (opened) => {
        runtime = opened;
        closedRef.current = false;
        releasePromiseRef.current = undefined;
        runtimeRef.current = opened;
      },
      onState: async (state, opened, isActive) => {
        if (state.status === "ready") {
          if (opened === undefined) return;
          const transport = createMobileOfflineTransport(opened, {
            accessToken: async (): Promise<string | undefined> => tokenRef.current,
            apiBaseUrl,
          });
          // El motor no llama a registerDevice: sin este alta previa el pull
          // responde 403 y la barra se queda en «Sin conexión».
          if (transport.registerDevice !== undefined) {
            try {
              await transport.registerDevice({ deviceId: opened.deviceId, scope: active });
            } catch (error) {
              const code = typeof error === "object" && error !== null && "code" in error
                ? String((error as { readonly code?: unknown }).code)
                : error instanceof Error ? error.message : String(error);
              console.error(`[sync] no se pudo registrar el dispositivo: ${code}`);
            }
          }
          if (!isActive()) return;
          const engine = new DeviceSyncEngine({
            clientType: "mobile",
            clock: { nowMs: () => Date.now() },
            connectivity: () => connectivityRef.current,
            deviceId: opened.deviceId,
            // Hermes no trae Web Crypto: el generador por defecto falla con
            // `ID_GENERATION_INVALID: Web Crypto unavailable` al encolar.
            ids: { uuid: () => randomUUID() },
            storage: opened.storage,
            transport,
          });
          await engine.init();
          if (!isActive()) return;
          engineRef.current = engine;
          storageRef.current = true;
          await refresh();
          await syncNow();
          return;
        }
        if (state.notice !== "storage-unavailable" && opened !== undefined) {
          closedRef.current = true;
          await opened.close();
          runtimeRef.current = undefined;
        }
        if (!isActive()) return;
        storageRef.current = false;
        setSnapshot(emptySnapshot());
      },
      openRuntime: async () => {
        try {
          return await openMobileOfflineRuntime();
        } catch (error) {
          // El lifecycle silencia el motivo; sin esto el APK sólo dice
          // «sin almacenamiento local» y no hay forma de diagnosticar en el teléfono.
          const code = typeof error === "object" && error !== null && "code" in error
            ? String((error as { readonly code?: unknown }).code)
            : error instanceof Error ? error.message : String(error);
          console.error(`[sync] no se pudo abrir el almacén local: ${code} ${error instanceof Error ? error.message : ""}`.trim());
          throw error;
        }
      },
      resumeSession: (opened) => opened.session.resumeSession(
        { branchId: active.branchId, restaurantId: active.restaurantId },
        userId,
      ),
    });
    lifecycle.start();

    // En React Native `navigator.onLine` no refleja el modo avión: sin esta sonda
    // la app se cree «En línea», intenta la red con cada operación y nunca encola.
    let probing = false;
    const probeConnectivity = async (): Promise<void> => {
      if (probing || scopeRef.current === undefined) return;
      probing = true;
      const controller = new AbortController();
      const timeout = setTimeout(() => { controller.abort(); }, 3000);
      let reachable = false;
      try {
        const response = await fetch(`${apiBaseUrl.replace(/\/+$/u, "")}/api/v1/health`, { signal: controller.signal });
        reachable = response.ok;
      } catch {
        reachable = false;
      } finally {
        clearTimeout(timeout);
        probing = false;
      }
      if (scopeRef.current === undefined) return;
      const next = reachable ? "online" : "offline";
      if (connectivityRef.current === next) return;
      connectivityRef.current = next;
      await refresh();
      if (next === "online" && engineRef.current !== undefined && storageRef.current) void syncNow();
    };
    void probeConnectivity();
    const probeTimer = setInterval(() => { void probeConnectivity(); }, 5000);

    const timer = setInterval(() => { void refresh(); }, 20_000);
    return () => {
      lifecycle.stop();
      clearInterval(timer);
      clearInterval(probeTimer);
      engineRef.current = undefined;
      storageRef.current = false;
      const current = runtime;
      runtimeRef.current = undefined;
      const releasing = releasePromiseRef.current;
      const closeOnce = (): void => {
        if (closedRef.current || current === undefined) return;
        closedRef.current = true;
        void current.close().catch(() => undefined);
      };
      if (releasing !== undefined) {
        // `releaseLocalData` owns the close; wait for the purge/lock so the
        // database is never closed mid-transaction.
        void releasing.catch(() => undefined).finally(closeOnce);
      } else {
        closeOnce();
      }
    };
  }, [apiBaseUrl, branchId, options.deviceId, refresh, restaurantId, syncNow, userId]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") return undefined;
    const update = (): void => {
      connectivityRef.current = deviceConnectivity();
      void refresh();
    };
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    update();
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, [refresh]);

  const queueOrder = useCallback(async (plan: OrderDeliveryPlanV1): Promise<MobileOfflineQueueResult> => {
    const engine = engineRef.current;
    const actorId = actorRef.current;
    if (engine === undefined || actorId === undefined) {
      return Object.freeze({ eventIds: [], queued: false, reasonCode: "SESSION_REQUIRED" });
    }
    const result = await enqueueOrderPlanOffline({
      actorId,
      plan,
      port: {
        canEnqueue: (input) => engine.canEnqueue(input),
        enqueue: (input) => engine.enqueue(input),
      },
    });
    if (result.queued) {
      await syncNow();
    } else {
      await refresh();
    }
    return result;
  }, [refresh, syncNow]);

  const queueCash = useCallback(async (
    cash: OfflineCashCollectInput,
    preconditions: OfflineCashPreconditions,
  ): Promise<MobileOfflineQueueResult> => {
    const engine = engineRef.current;
    const actorId = actorRef.current;
    const active = scopeRef.current;
    if (engine === undefined || actorId === undefined || active === undefined) {
      return Object.freeze({ eventIds: [], queued: false, reasonCode: "SESSION_REQUIRED" });
    }
    const result = await enqueueCashCollectOffline({
      actorId,
      cash,
      port: {
        canEnqueue: (input) => engine.canEnqueue(input),
        enqueue: (input) => engine.enqueue(input),
      },
      preconditions,
      scope: active,
    });
    if (result.queued) {
      await syncNow();
    } else {
      await refresh();
    }
    return result;
  }, [refresh, syncNow]);

  const releaseLocalData = useCallback(async (): Promise<void> => {
    const runtime = runtimeRef.current;
    if (runtime === undefined) return;
    // One run per runtime: the local and provider sign-out paths share it.
    const existing = releasePromiseRef.current;
    if (existing !== undefined) return existing;
    const promise = (async (): Promise<void> => {
      // Synchronous stop first, then the ADR-005 §5 policy: purge caches when
      // nothing is pending, otherwise lock and keep every pending event encrypted.
      runtime.session.closePushGate();
      // If the purge/lock fails this throws BEFORE closing or clearing the
      // runtime: the memoized promise is dropped below so a retry repeats the
      // purge on the same open runtime instead of finding it already closed.
      await runtime.session.prepareSignOut();
      closedRef.current = true;
      if (runtimeRef.current === runtime) runtimeRef.current = undefined;
      await runtime.close();
    })();
    releasePromiseRef.current = promise;
    // A failure stays visible to the caller; clear the memo so it can be retried.
    void promise.catch(() => {
      if (releasePromiseRef.current === promise) releasePromiseRef.current = undefined;
    });
    return promise;
  }, []);

  return Object.freeze({
    queueCash,
    queueOrder,
    refresh: (): void => { void refresh(); },
    releaseLocalData,
    retryAll: (): void => { void syncNow(); },
    snapshot,
  });
}

const styles = StyleSheet.create({
  banner: {
    alignItems: "center",
    borderBottomWidth: 1,
    borderLeftWidth: 4,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
    justifyContent: "space-between",
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  bannerActions: { flexShrink: 0 },
  bannerError: {
    backgroundColor: colors.dangerSurface,
    borderBottomColor: colors.dangerBorder,
    borderLeftColor: colors.danger,
  },
  bannerInfo: {
    backgroundColor: colors.infoSurface,
    borderBottomColor: colors.infoBorder,
    borderLeftColor: colors.info,
  },
  bannerSuccess: {
    backgroundColor: colors.successSurface,
    borderBottomColor: colors.successBorder,
    borderLeftColor: colors.success,
  },
  bannerText: { flexBasis: 190, flexGrow: 1, flexShrink: 1, gap: spacing.xxs, minWidth: 0 },
  bannerWarning: {
    backgroundColor: colors.warningSurface,
    borderBottomColor: colors.warningBorder,
    borderLeftColor: colors.warning,
  },
  connectivity: { ...typography.label, flexShrink: 1, fontWeight: "700" },
  detail: { fontSize: 13, lineHeight: 18 },
  statusDot: { borderRadius: radius.pill, flexShrink: 0, height: 8, marginTop: 6, width: 8 },
  statusLine: { alignItems: "flex-start", flexDirection: "row", flexWrap: "nowrap", gap: spacing.xs + 2 },
  textError: { color: colors.danger },
  textInfo: { color: colors.info },
  textSuccess: { color: colors.success },
  textWarning: { color: colors.warning },
});
