"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  kitchenReadyMatchesSubscription,
  parseKitchenReadyNotificationV1,
  type BranchScope,
} from "@super-restaurant/shared-types";
import { channelLabel } from "../../../../lib/branch-order-work-tray";
import { captureDeviceId } from "../../../../lib/capture-workspace";
import {
  isUnfinished,
  kitchenElapsed,
  kitchenUrgency,
  markKitchenOrderReady,
  type KitchenBoardResult,
  type KitchenLine,
  type KitchenOrder,
} from "../../../../lib/kitchen-board";
import type { OrderMutationRequestResult } from "../../../../lib/order-detail";
import { tableLabel } from "../../../../lib/orders-view";
import { uiButton } from "../../../../lib/ui-classes";

const POLL_MS = 10_000;
const UNDO_SECONDS = 5;

const bigButton = uiButton("secondary", "inline-flex h-14 min-w-14 items-center justify-center gap-2 px-5 text-base");
const readyButton = uiButton("primary", "flex h-16 w-full items-center justify-center gap-3 text-2xl");
const undoButton = uiButton("secondary", "flex h-16 w-full items-center justify-center gap-3 text-xl");

const URGENCY = {
  late: { card: "border-error border-4", header: "bg-error-bg text-error", icon: "alert", label: "Urgente" },
  normal: { card: "border-border border-2", header: "bg-accent-soft text-text", icon: "clock", label: "A tiempo" },
  warn: { card: "border-[oklch(0.7_0.14_75)] border-4", header: "bg-[oklch(0.94_0.08_85)] text-[oklch(0.35_0.08_65)]", icon: "warning", label: "Atención" },
} as const;

const LOAD_ERRORS = {
  denied: "Tu sesión o rol ya no permite ver los pedidos de esta sucursal.",
  invalid: "No se pudo leer la sucursal seleccionada.",
  unavailable: "No se pudo actualizar. Se reintenta automáticamente.",
} as const;

/** `undo`: waiting out the undo window, nothing sent yet. `saving`: transitions in flight. */
type ReadyState =
  | { readonly phase: "undo"; readonly secondsLeft: number }
  | { readonly phase: "saving" }
  | { readonly phase: "error"; readonly message: string };

interface Props {
  readonly scope: BranchScope;
  readonly branchName: string;
  readonly load: () => Promise<KitchenBoardResult>;
  readonly transitionItem: (
    orderId: string,
    orderItemId: string,
    expectedVersion: number,
    to: "sent" | "preparing" | "ready" | "delivered",
    eventId: string,
    idempotencyKey: string,
    occurredAt: string,
    deviceId: string,
  ) => Promise<OrderMutationRequestResult>;
  readonly tableNamesAction: () => Promise<readonly { readonly tableId: string; readonly name: string }[] | undefined>;
}

interface PendingReady {
  readonly order: KitchenOrder;
  readonly timer: ReturnType<typeof setInterval>;
}

function readyErrorMessage(error: Exclude<OrderMutationRequestResult, { readonly ok: true }>["error"]): string {
  if (error === "conflict") return "El pedido cambió. Revísalo y toca Listo otra vez.";
  if (error === "denied") return "Tu sesión o rol no permite marcar este pedido.";
  return "No se pudo confirmar. Revisa el pedido antes de repetir.";
}

export function KitchenBoard({ scope, branchName, load, transitionItem, tableNamesAction }: Props) {
  const [orders, setOrders] = useState<readonly KitchenOrder[]>();
  const [truncated, setTruncated] = useState(false);
  const [loadError, setLoadError] = useState<keyof typeof LOAD_ERRORS>();
  const [online, setOnline] = useState(true);
  const [now, setNow] = useState(Date.now());
  const [updatedAt, setUpdatedAt] = useState<number>();
  const [ready, setReady] = useState<ReadonlyMap<string, ReadyState>>(new Map());
  const [openId, setOpenId] = useState<string>();
  const [tableNames, setTableNames] = useState<ReadonlyMap<string, string>>();
  const [fullscreen, setFullscreen] = useState(false);
  const [canFullscreen, setCanFullscreen] = useState(false);
  /** Server clock minus device clock, so a tablet with a wrong time still shows real ages. */
  const clockOffsetRef = useRef(0);
  const inFlightRef = useRef(false);
  const againRef = useRef(false);
  const mountedRef = useRef(false);
  const pendingRef = useRef(new Map<string, PendingReady>());

  const refresh = useCallback(async (): Promise<void> => {
    if (inFlightRef.current) {
      againRef.current = true;
      return;
    }
    inFlightRef.current = true;
    try {
      do {
        againRef.current = false;
        let result: KitchenBoardResult;
        try {
          result = await load();
        } catch {
          result = { error: "unavailable", ok: false };
        }
        if (!mountedRef.current) continue;
        if (result.ok) {
          const serverNow = Date.parse(result.serverNow);
          clockOffsetRef.current = Number.isNaN(serverNow) ? 0 : serverNow - Date.now();
          setNow(Date.now() + clockOffsetRef.current);
          setUpdatedAt(Date.now() + clockOffsetRef.current);
          setOrders(result.orders);
          setTruncated(result.truncated);
          setLoadError(undefined);
        } else {
          setLoadError(result.error);
        }
      } while (againRef.current && mountedRef.current);
    } finally {
      inFlightRef.current = false;
    }
  }, [load]);

  const commit = useCallback(async (order: KitchenOrder): Promise<void> => {
    const pending = pendingRef.current.get(order.orderId);
    if (pending !== undefined) clearInterval(pending.timer);
    pendingRef.current.delete(order.orderId);
    if (mountedRef.current) setReady((current) => new Map(current).set(order.orderId, { phase: "saving" }));
    const deviceId = captureDeviceId(window.localStorage, () => crypto.randomUUID());
    let result: OrderMutationRequestResult;
    try {
      result = await markKitchenOrderReady(order, (orderItemId, expectedVersion, to) => transitionItem(
        order.orderId,
        orderItemId,
        expectedVersion,
        to,
        crypto.randomUUID(),
        crypto.randomUUID(),
        new Date().toISOString(),
        deviceId,
      ));
    } catch {
      result = { error: "unavailable", ok: false };
    }
    if (mountedRef.current) {
      setReady((current) => {
        const next = new Map(current);
        if (result.ok) next.delete(order.orderId);
        else next.set(order.orderId, { message: readyErrorMessage(result.error), phase: "error" });
        return next;
      });
      if (result.ok) setOrders((current) => current?.filter((entry) => entry.orderId !== order.orderId));
      void refresh();
    }
  }, [refresh, transitionItem]);

  function requestReady(order: KitchenOrder): void {
    if (pendingRef.current.has(order.orderId)) return;
    let secondsLeft = UNDO_SECONDS;
    const timer = setInterval(() => {
      secondsLeft -= 1;
      if (secondsLeft <= 0) {
        clearInterval(timer);
        pendingRef.current.delete(order.orderId);
        void commit(order);
        return;
      }
      if (mountedRef.current) setReady((current) => new Map(current).set(order.orderId, { phase: "undo", secondsLeft }));
    }, 1_000);
    pendingRef.current.set(order.orderId, { order, timer });
    setReady((current) => new Map(current).set(order.orderId, { phase: "undo", secondsLeft }));
  }

  function undoReady(orderId: string): void {
    const pending = pendingRef.current.get(orderId);
    if (pending !== undefined) clearInterval(pending.timer);
    pendingRef.current.delete(orderId);
    setReady((current) => {
      const next = new Map(current);
      next.delete(orderId);
      return next;
    });
  }

  useEffect(() => {
    mountedRef.current = true;
    setOnline(navigator.onLine);
    setCanFullscreen(document.fullscreenEnabled);
    setFullscreen(document.fullscreenElement !== null);
    void refresh();
    const poll = setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, POLL_MS);
    const tick = setInterval(() => setNow(Date.now() + clockOffsetRef.current), 1_000);
    const onFocus = (): void => { void refresh(); };
    const onVisibilityChange = (): void => { if (document.visibilityState === "visible") void refresh(); };
    const onOnline = (): void => { setOnline(true); void refresh(); };
    const onOffline = (): void => setOnline(false);
    const onFullscreenChange = (): void => setFullscreen(document.fullscreenElement !== null);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", onVisibilityChange);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => {
      mountedRef.current = false;
      clearInterval(poll);
      clearInterval(tick);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      for (const pending of pendingRef.current.values()) {
        clearInterval(pending.timer);
        void commit(pending.order);
      }
      pendingRef.current.clear();
    };
  }, [commit, refresh]);

  useEffect(() => {
    if (typeof EventSource === "undefined") return undefined;
    const source = new EventSource("/app/orders/ready-stream");
    const onReady = (event: MessageEvent<string>): void => {
      let raw: unknown;
      try {
        raw = JSON.parse(event.data);
      } catch {
        return;
      }
      const notification = parseKitchenReadyNotificationV1(raw);
      if (notification !== undefined
        && kitchenReadyMatchesSubscription({ schemaVersion: 1, scope, stationId: null }, notification)) void refresh();
    };
    source.addEventListener("ready", onReady as EventListener);
    return () => {
      source.removeEventListener("ready", onReady as EventListener);
      source.close();
    };
  }, [refresh, scope.branchId, scope.restaurantId]);

  useEffect(() => {
    let cancelled = false;
    void tableNamesAction().then((entries) => {
      if (!cancelled && entries !== undefined) setTableNames(new Map(entries.map((entry) => [entry.tableId, entry.name])));
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [tableNamesAction]);

  function originLabel(order: KitchenOrder): string {
    if (order.channel === "table") return tableLabel(order.tableId, tableNames, order.accountLabel);
    const account = order.accountLabel?.trim();
    return account === undefined || account === "" ? channelLabel(order.channel) : `${channelLabel(order.channel)} · ${account}`;
  }

  function readyControl(order: KitchenOrder): ReactNode {
    const state = ready.get(order.orderId);
    if (state?.phase === "saving") {
      return <button type="button" className={readyButton} disabled><Icon name="clock" />Guardando…</button>;
    }
    if (state?.phase === "undo") {
      return <button type="button" className={undoButton} onClick={() => undoReady(order.orderId)}>
        <Icon name="undo" />Deshacer {state.secondsLeft} s
      </button>;
    }
    const canMarkReady = order.lines.some((line) => isUnfinished(line) && line.canMarkReady);
    return <>
      {state?.phase === "error" && <p role="alert" className="mb-2 rounded-lg bg-error-bg p-3 text-base font-semibold text-error">{state.message}</p>}
      {canMarkReady
        ? <button type="button" className={readyButton} disabled={!online}
          aria-label={`Listo: ${originLabel(order)}, pedido ${order.folio}`} onClick={() => requestReady(order)}>
          <Icon name="check" />Listo
        </button>
        : <p className="rounded-lg bg-bg p-3 text-center text-base font-semibold text-text-muted">Tu rol no puede marcar este pedido como listo.</p>}
    </>;
  }

  const openOrder = orders?.find((order) => order.orderId === openId);
  const warning = !online ? "Sin conexión." : loadError === undefined ? undefined : LOAD_ERRORS[loadError];
  return <div className="fixed inset-0 z-[80] flex flex-col bg-bg text-text">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-3 py-2 sm:px-4">
      <div className="min-w-0">
        <h1 className="truncate font-heading text-2xl font-bold">Cocina · {branchName}</h1>
        <p className="text-base text-text-muted">{orders?.length ?? 0} {(orders?.length ?? 0) === 1 ? "pedido" : "pedidos"} en cola
          {updatedAt !== undefined && ` · actualizado ${new Date(updatedAt).toLocaleTimeString("es-MX")}`}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {canFullscreen && <button type="button" className={bigButton} aria-pressed={fullscreen} onClick={() => {
          const action = fullscreen ? document.exitFullscreen() : document.documentElement.requestFullscreen();
          void action.catch(() => undefined);
        }}><Icon name={fullscreen ? "shrink" : "expand"} />{fullscreen ? "Salir de pantalla completa" : "Pantalla completa"}</button>}
        <Link href="/app/orders" className={bigButton} onClick={() => {
          if (document.fullscreenElement !== null) void document.exitFullscreen().catch(() => undefined);
        }}><Icon name="close" />Salir</Link>
      </div>
    </header>

    {warning !== undefined && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 border-b border-error bg-error-bg px-4 py-3 text-lg font-semibold text-error">
      <span>{warning}{orders !== undefined && " Lo que ves puede estar desactualizado."}</span>
      <button type="button" className={bigButton} disabled={!online} onClick={() => void refresh()}>Reintentar</button>
    </div>}
    {truncated && <p role="status" className="border-b border-border bg-[oklch(0.94_0.08_85)] px-4 py-2 text-sm font-semibold text-[oklch(0.35_0.08_65)]">
      Hay más pedidos de los que se muestran aquí; revisa Órdenes.
    </p>}

    <main className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
      {orders === undefined
        ? <p role="status" className="text-lg text-text-muted">{loadError === undefined ? "Cargando pedidos…" : "Todavía no se han podido cargar los pedidos."}</p>
        : orders.length === 0
          ? <p role="status" className="text-lg text-text-muted">No hay pedidos en cola.</p>
          : <ol className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] items-start gap-3">
            {orders.map((order, index) => {
              const urgency = kitchenUrgency(order.queuedAt, now);
              const style = URGENCY[urgency];
              return <li key={order.orderId} className={`relative overflow-hidden rounded-xl bg-surface ${style.card}`}>
                <div className={`p-4 ${style.header}`}>
                  <button type="button" className="block min-h-14 w-full text-left text-2xl font-bold after:absolute after:inset-0 focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-accent"
                    aria-haspopup="dialog" onClick={() => setOpenId(order.orderId)}>{index + 1}. {originLabel(order)}</button>
                  <p className="mt-1 text-base font-semibold">Pedido {order.folio}</p>
                  <div className="mt-2 flex flex-wrap items-end justify-between gap-2">
                    <span className="font-heading text-3xl font-bold tabular-nums">{kitchenElapsed(order.queuedAt, now)}</span>
                    <span className="inline-flex items-center gap-2 font-semibold"><Icon name={style.icon} />{style.label}</span>
                  </div>
                  {order.queuedSource === "created" && <p className="mt-1 text-sm font-semibold">desde que se creó</p>}
                </div>
                <Lines lines={order.lines} />
                <div className="relative z-10 px-4 pb-3">{readyControl(order)}</div>
              </li>;
            })}
          </ol>}
    </main>
    {openOrder !== undefined && <DetailDialog order={openOrder} now={now} origin={originLabel(openOrder)}
      onClose={() => setOpenId(undefined)} readyControl={readyControl(openOrder)} />}
  </div>;
}

function Lines({ lines, large = false }: { readonly lines: readonly KitchenLine[]; readonly large?: boolean }) {
  return <ul className="divide-y divide-border px-4 py-2">
    {lines.map((line) => <li key={line.orderItemId} className="break-words py-3">
      <p className={`${large ? "text-3xl" : "text-xl"} font-bold ${line.status === "ready" ? "text-text-muted line-through" : ""}`}>
        {line.quantity} × {line.name}{line.variantName === null ? "" : ` · ${line.variantName}`}
      </p>
      {line.status === "ready" && <p className="mt-1 inline-flex items-center gap-2 font-semibold text-success"><Icon name="check" />Ya está listo</p>}
      {line.halves.map((half, position) => <div key={position} className="mt-2">
        {half.title !== null && <p className={`${large ? "text-2xl" : "text-lg"} font-semibold`}>{half.title}</p>}
        {half.details.map((detail, index) => <p key={`${index}-${detail}`} className={`pl-3 ${large ? "text-2xl" : "text-lg"}`}>{detail}</p>)}
      </div>)}
      <div className="pl-4">
        {line.modifiers.map((modifier, index) => <div key={`${modifier.name}-${index}`} className="mt-1">
          <p className={large ? "text-2xl" : "text-lg"}>{modifier.quantity} × {modifier.name}</p>
          {modifier.children.map((child, childIndex) => <p key={`${child.name}-${childIndex}`} className={`pl-6 ${large ? "text-2xl" : "text-lg"}`}>
            {child.quantity} × {child.name}
          </p>)}
        </div>)}
      </div>
      {line.note !== null && <p className={`mt-2 rounded-lg bg-[oklch(0.94_0.08_85)] p-2 ${large ? "text-2xl" : "text-lg"} font-semibold text-[oklch(0.35_0.08_65)]`}>Nota: {line.note}</p>}
    </li>)}
  </ul>;
}

function DetailDialog({ order, now, origin, onClose, readyControl }: {
  readonly order: KitchenOrder;
  readonly now: number;
  readonly origin: string;
  readonly onClose: () => void;
  readonly readyControl: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const urgency = kitchenUrgency(order.queuedAt, now);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog !== null && !dialog.open) dialog.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  return <dialog ref={dialogRef} aria-label={`Detalle de ${origin}`} onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    className="m-auto h-[min(92dvh,56rem)] w-[min(94vw,48rem)] max-w-none overflow-hidden rounded-2xl border border-border bg-surface p-0 text-text shadow-2xl backdrop:bg-black/50">
    <div className="flex h-full flex-col">
      <header className={`flex flex-wrap items-center justify-between gap-3 border-b border-border p-4 ${URGENCY[urgency].header}`}>
        <div>
          <h2 className="font-heading text-3xl font-bold">{origin}</h2>
          <p className="mt-1 font-semibold">Pedido {order.folio} · {kitchenElapsed(order.queuedAt, now)} · {URGENCY[urgency].label}</p>
        </div>
        <button type="button" className={bigButton} onClick={onClose}><Icon name="close" />Cerrar</button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto"><Lines lines={order.lines} large /></div>
      <footer className="border-t border-border p-4">{readyControl}</footer>
    </div>
  </dialog>;
}

const ICON_PATHS: Record<string, string> = {
  alert: "M8 3h8l5 5v8l-5 5H8l-5-5V8zM12 7v6M12 17h.01",
  check: "M5 12l4 4L19 6",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 7v5l3 2",
  close: "M6 6l12 12M18 6 6 18",
  expand: "M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5",
  shrink: "M8 8H3M8 8V3M16 8h5M16 8V3M8 16H3M8 16v5M16 16h5M16 16v5",
  undo: "M9 7 4 12l5 5M4 12h10a6 6 0 0 1 6 6",
  warning: "M12 3 2 21h20L12 3ZM12 9v5M12 18h.01",
};

function Icon({ name }: { readonly name: string }) {
  return <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0"><path d={ICON_PATHS[name]} /></svg>;
}
