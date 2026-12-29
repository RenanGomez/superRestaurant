"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import type { BranchMemberV1, BranchOrderWorkItemV1, BranchOrderWorkTrayV1, BranchScope } from "@super-restaurant/shared-types";
import { formatMinorUnits, formatOrderWorkTime, shouldApplyBranchOrderWorkTrayResponse, type BranchOrderTrayRequestResult } from "../../../lib/branch-order-work-tray";
import { DELIVERY_MOVE_TARGET_LABELS, mergeUnassignedDeliveryPages, moveTargetsForState, paymentMethodLabel, shouldContinueUnassignedDeliveryLoad, type DeliveryMoveTargetV1 } from "../../../lib/delivery-board";
import { splitCustomerContact } from "./delivery-display";
import { DragCard } from "./board-drag";
import { DeliverySubmitButton } from "./submit-button";

type Cursor = BranchOrderWorkTrayV1["nextCursor"];
const badgeBase = "inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-semibold";
const actionButton = "inline-flex min-h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-surface px-3 text-xs font-semibold text-text transition-colors hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-70 lg:min-h-9";
const moveLink = "inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-lg border border-border bg-surface px-3 text-xs font-semibold text-text transition-colors hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

function ClockIcon(): ReactNode {
  return <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="shrink-0"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
}

function MapPinIcon(): ReactNode {
  return <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="mt-0.5 shrink-0"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" /><circle cx="12" cy="10" r="3" /></svg>;
}

export function UnassignedDeliveries({ action, assignAction, moveAction, children, assignedCount, couriers, scope }: {
  readonly action: (input: unknown) => Promise<BranchOrderTrayRequestResult>;
  readonly children: ReactNode;
  readonly assignedCount: number;
  readonly moveAction: (formData: FormData) => Promise<void>;
  readonly assignAction: (formData: FormData) => Promise<void>;
  readonly couriers: readonly BranchMemberV1[];
  readonly scope: BranchScope;
}) {
  const [items, setItems] = useState<readonly BranchOrderWorkItemV1[]>([]);
  const [nextCursor, setNextCursor] = useState<Cursor>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const cursorRef = useRef<Cursor>(null);
  const requestSeqRef = useRef(0);

  async function load(cursor: Cursor, replace: boolean, silent = false): Promise<void> {
    const requestSeq = ++requestSeqRef.current;
    if (replace && !silent) {
      setItems([]); setNextCursor(null); cursorRef.current = null; setLoaded(false);
    }
    setBusy(true); setError(false);
    let visible = replace ? [] as readonly BranchOrderWorkItemV1[] : items;
    let requestedCursor = cursor;
    while (true) {
      let result: BranchOrderTrayRequestResult;
      try { result = await action({ channel: "delivery", cursor: requestedCursor, limit: 100, schemaVersion: 1, scope }); }
      catch { result = { error: "unavailable", ok: false }; }
      if (!shouldApplyBranchOrderWorkTrayResponse({ cursor: requestedCursor, replace, requestSeq }, requestSeqRef.current, cursorRef.current)) return;
      if (!result.ok) { setError(true); setLoaded(true); break; }
      visible = mergeUnassignedDeliveryPages(visible, result.value.items);
      if (!silent || !shouldContinueUnassignedDeliveryLoad(visible.length, result.value.nextCursor, requestedCursor)) {
        setItems(visible);
        setNextCursor(result.value.nextCursor);
        cursorRef.current = result.value.nextCursor;
        setLoaded(true);
      }
      if (!shouldContinueUnassignedDeliveryLoad(visible.length, result.value.nextCursor, requestedCursor)) break;
      requestedCursor = result.value.nextCursor;
    }
    setBusy(false);
  }

  function refresh(): void { void load(null, true); }
  useEffect(() => {
    refresh();
    function refreshSilently(): void { void load(null, true, true); }
    function onVisibilityChange(): void { if (document.visibilityState === "visible") refreshSilently(); }
    window.addEventListener("focus", refreshSilently);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      requestSeqRef.current++;
      window.removeEventListener("focus", refreshSilently);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [scope.restaurantId, scope.branchId]);

  return <section aria-labelledby="col-unassigned" className="grid min-w-0 content-start gap-2 rounded-xl border border-border bg-bg p-3">
    <h2 id="col-unassigned" className="flex items-center justify-between gap-2 px-1 font-heading text-[14px] font-semibold text-text">
      Por asignar <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-surface px-2 text-[11px] font-semibold tabular-nums text-text-muted">{items.length + assignedCount}</span>
    </h2>
    {error && <p role="alert" className="rounded-lg bg-error-bg p-3 text-[13px]">No se pudo cargar toda la lista. Reintenta.</p>}
    {!loaded && <p role="status" className="px-1 text-[13px] text-text-muted">Cargando entregas…</p>}
    {loaded && items.length === 0 && assignedCount === 0 && <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-[13px] text-text-muted">Nada por aquí.</p>}
    {items.map((order) => {
      const contact = splitCustomerContact(order.customerLabel);
      return <DragCard key={order.orderId} canFail forms={{ delivered: `move-delivered-${order.orderId}`, en_route: `move-en_route-${order.orderId}` }} fromState="pending" orderId={order.orderId}><article className="grid min-w-0 gap-2 rounded-lg border border-border bg-surface p-3 text-[13px] shadow-[0_2px_8px_oklch(20%_0.02_250_/_0.04)]">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="break-words font-semibold text-text">{contact.name}</p>
            {contact.phone !== null && <p className="text-[12px] tabular-nums text-text-muted"><span>Tel. </span>{contact.phone}</p>}
          </div>
          <span className={`${badgeBase} shrink-0 bg-bg text-text-muted`}>Por asignar</span>
        </div>
        <div className="flex items-center justify-between gap-2 text-[12px] text-text-muted">
          <p className="flex min-w-0 items-center gap-1.5"><ClockIcon /><span className="truncate">Pedido {formatOrderWorkTime(order.createdAt, order.timeZone)}</span></p>
          <span className="shrink-0 font-semibold tabular-nums text-text">{formatMinorUnits(order.totals.totalMinor, order.totals.currency)}</span>
        </div>
        <p className="flex items-start gap-1.5 text-[12px] text-text-muted"><MapPinIcon /><span className="min-w-0 break-words">{order.addressLabel ?? "—"}</span></p>
        {order.status !== "paid" && order.paymentIntent !== null && <p className="text-[12px]"><span className="font-semibold">Pagará con:</span> {order.paymentIntent.method === "cash" && order.paymentIntent.tenderedAmountMinor !== null && order.paymentIntent.tenderedAmountMinor > 0
          ? `${paymentMethodLabel("cash")} · Recibe ${formatMinorUnits(order.paymentIntent.tenderedAmountMinor, order.totals.currency)}`
          : paymentMethodLabel(order.paymentIntent.method)}</p>}
        {order.status === "paid" && <p className="text-[12px]"><span className="font-semibold">Pagada</span></p>}
        <div className="flex flex-wrap items-center gap-1.5">
          {moveTargetsForState("pending").map((target) => target === "failed"
            ? <Link key={target} href={`/app/deliveries?fail=${order.orderId}`} className={moveLink}>{DELIVERY_MOVE_TARGET_LABELS[target]}</Link>
            : <MoveForm key={target} action={moveAction} expectedVersion={0} orderId={order.orderId} target={target} />)}
        </div>
        {couriers.length > 0 && <details><summary>Asignar repartidor</summary><AssignForm assignAction={assignAction} couriers={couriers} orderId={order.orderId} /></details>}
      </article></DragCard>;
    })}
    {children}
    {error && <button type="button" className={actionButton} disabled={busy} onClick={refresh}>Reintentar</button>}
    {nextCursor !== null && !error && <button type="button" className={actionButton} disabled={busy} onClick={() => void load(nextCursor, false)}>Cargar más</button>}
  </section>;
}

function MoveForm({ action, expectedVersion, orderId, target }: {
  readonly action: (formData: FormData) => Promise<void>;
  readonly expectedVersion: number;
  readonly orderId: string;
  readonly target: DeliveryMoveTargetV1;
}) {
  return <form id={`move-${target}-${orderId}`} action={action} onSubmit={(event) => {
    const form = event.currentTarget;
    (form.elements.namedItem("eventId") as HTMLInputElement).value = crypto.randomUUID();
    (form.elements.namedItem("idempotencyKey") as HTMLInputElement).value = crypto.randomUUID();
    (form.elements.namedItem("occurredAt") as HTMLInputElement).value = new Date().toISOString();
  }}>
    <input type="hidden" name="eventId" /><input type="hidden" name="idempotencyKey" /><input type="hidden" name="occurredAt" />
    <input type="hidden" name="orderId" value={orderId} /><input type="hidden" name="expectedVersion" value={expectedVersion} />
    <input type="hidden" name="targetState" value={target} />
    <DeliverySubmitButton idle={DELIVERY_MOVE_TARGET_LABELS[target]} pending="Guardando…" tone="secondary" />
  </form>;
}

export function AssignForm({ assignAction, couriers, orderId, expectedVersion = 0 }: {
  readonly assignAction: (formData: FormData) => Promise<void>;
  readonly couriers: readonly BranchMemberV1[];
  readonly orderId: string;
  readonly expectedVersion?: number;
}) {
  const labelId = useId();
  const chipClass = "relative inline-flex h-9 cursor-pointer items-center rounded-full border border-border bg-surface px-3 text-xs font-semibold text-text before:absolute before:-inset-1 before:content-[''] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent has-[:checked]:border-accent has-[:checked]:bg-accent has-[:checked]:text-white";
  return <form action={assignAction} onSubmit={(event) => {
    const form = event.currentTarget;
    (form.elements.namedItem("eventId") as HTMLInputElement).value = crypto.randomUUID();
    (form.elements.namedItem("idempotencyKey") as HTMLInputElement).value = crypto.randomUUID();
    (form.elements.namedItem("occurredAt") as HTMLInputElement).value = new Date().toISOString();
  }} className="grid min-w-0 gap-1.5">
    <input type="hidden" name="eventId" /><input type="hidden" name="idempotencyKey" /><input type="hidden" name="occurredAt" />
    <input type="hidden" name="orderId" value={orderId} /><input type="hidden" name="expectedVersion" value={expectedVersion} />
    <span id={labelId} className="text-[12px] font-semibold text-text-muted">Asignar a</span>
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <div role="radiogroup" aria-labelledby={labelId} className="flex min-w-0 flex-wrap items-center gap-2">
        {couriers.map((courier, index) => {
          const name = courier.displayName?.trim() || "Repartidor sin nombre";
          return <label key={courier.userId} className={chipClass}>
            <input type="radio" name="courierUserId" value={courier.userId} defaultChecked={index === 0} required className="sr-only" />
            <span>{name}</span>
          </label>;
        })}
      </div>
      <DeliverySubmitButton idle="Asignar" pending="Guardando…" />
    </div>
  </form>;
}
