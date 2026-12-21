"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { createPortal } from "react-dom";
import type { BranchScope, DiningLayoutV1, BranchMemberV1, OperationalShiftSummaryV1, OrderDetailV1, TableBoardActiveOrderV1, TableBoardV1 } from "@super-restaurant/shared-types";
import { captureDeviceId } from "../../../lib/capture-workspace";
import { formatMinorUnits } from "../../../lib/branch-order-work-tray";
import { watchTabReturn } from "../../../lib/revalidate-on-return";
import { PlanZoomControls } from "../../../components/plan-zoom-controls";
import { planCanvasStyle, planPlacement, planViewBox } from "../../../lib/floor-plan";
import { tableShapeClass } from "../../../lib/table-shape";
import { accountTabLabel, groupBoardByZone, orderStatusLabel, tableOpenAccountsCount, tableStatusLabel, waiterCardState, waiterLabel, waiterOptions } from "../../../lib/tables-board";

type ErrorCode = "invalid" | "denied" | "conflict" | "no_shift" | "unavailable";
type Failure = { readonly ok: false; readonly error: ErrorCode };
type Attempt = { readonly eventId: string; readonly idempotencyKey: string; readonly occurredAt: string; readonly deviceId: string };
type Snapshot = { readonly ok: true; readonly board: TableBoardV1; readonly layout: DiningLayoutV1; readonly shift: OperationalShiftSummaryV1 | null; readonly timeZone: string };
type Selected = { readonly tableId: string; readonly name: string; readonly capacity: number; readonly orders: readonly TableBoardActiveOrderV1[] };
type BoardZone = ReturnType<typeof groupBoardByZone>[number];

const buttonBase = "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 whitespace-nowrap rounded-xl border px-4 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60";
const compactSecondary = `${buttonBase} border-border bg-surface text-text hover:bg-bg`;
const compactPrimary = `${buttonBase} border-[oklch(36%_0.075_205)] bg-[oklch(38%_0.08_205)] text-white hover:bg-[oklch(33%_0.08_205)]`;
const chipBase = "inline-flex min-h-11 min-w-24 items-center justify-center whitespace-nowrap rounded-full border px-3 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60";
const chipSelected = `${chipBase} border-[oklch(36%_0.075_205)] bg-[oklch(38%_0.08_205)] text-white hover:bg-[oklch(33%_0.08_205)]`;
const chipIdle = `${chipBase} border-border bg-surface text-text hover:bg-bg`;
const badgeBase = "inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-semibold";
const badgeOccupied = `${badgeBase} bg-[oklch(92%_0.035_205)] text-[oklch(35%_0.07_210)]`;
const badgeFree = `${badgeBase} bg-success-bg text-success`;
const badgeOpen = `${badgeBase} bg-success-bg text-success`;
const badgeDraft = `${badgeBase} bg-bg text-text-muted`;
const badgePartial = `${badgeBase} bg-[oklch(94%_0.05_85)] text-[oklch(45%_0.11_70)]`;
const inputClass = "min-h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm text-text focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-70";
const tableHeaderClass = "bg-[oklch(96%_0.008_240)] px-3 py-2.5 text-xs font-semibold text-text";
const rowClass = "grid grid-cols-1 gap-2 border-b border-border/70 py-3 last:border-b-0 sm:table-row sm:h-14 sm:py-0";
const cellClass = "flex min-w-0 items-center justify-between gap-2 sm:table-cell sm:px-3 sm:py-2";
const boardCardBase = "relative z-10 flex min-h-11 min-w-11 flex-col items-center justify-center gap-0.5 overflow-hidden p-1.5 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const boardCardFree = `${boardCardBase} border-2 border-success bg-[oklch(97.5%_0.045_150)] text-text hover:border-[oklch(55%_0.14_155)] hover:bg-[oklch(96%_0.05_150)]`;
const boardCardOccupied = `${boardCardBase} border-2 border-[oklch(36%_0.075_205)] bg-[oklch(38%_0.08_205)] text-white hover:bg-[oklch(35%_0.08_205)]`;
const boardCardIdle = `${boardCardBase} border-2 border-border bg-bg text-text-muted`;
const actionButtonBase = "inline-flex min-h-11 min-w-[104px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60";
const actionActive = `${actionButtonBase} border-accent-soft bg-accent-soft text-accent`;
const actionIdle = `${actionButtonBase} border-border bg-surface text-text hover:bg-bg`;
const statusIconClass = "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-current/15";

function statusBadgeClass(status: TableBoardActiveOrderV1["status"]): string {
  return status === "open" ? badgeOpen : status === "partially_paid" ? badgePartial : badgeDraft;
}

function RefreshIcon(): ReactNode {
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-2.6-6.4" /><path d="M21 3v6h-6" /></svg>;
}

function EditIcon(): ReactNode {
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>;
}

function FloorPlanIcon(): ReactNode {
  return <svg aria-hidden="true" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h9M12 3v6M12 9v12M12 15h9" /></svg>;
}

function UsersIcon({ size = 18 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></svg>;
}

function UserIcon({ size = 18 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></svg>;
}

function CheckCircleIcon({ size = 14 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm4.7 7.7-5.4 5.4a1 1 0 0 1-1.4 0L7.3 12.5a1 1 0 0 1 1.4-1.4l1.9 1.9 4.7-4.7a1 1 0 0 1 1.4 1.4Z" /></svg>;
}

function CheckIcon(): ReactNode {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 4 4L19 6" /></svg>;
}

function ClockIcon({ size = 16 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
}

function XIcon(): ReactNode {
  return <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 6l12 12M18 6 6 18" /></svg>;
}

function ReceiptIcon({ size = 22 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 2h12v20l-3-2-3 2-3-2-3 2V2Z" /><path d="M9 7h6M9 11h6M9 15h4" /></svg>;
}

function UtensilsIcon({ size = 40 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M7 3v7a3 3 0 0 0 3 3v8M4 3v4a3 3 0 0 0 6 0V3M7 13v8M17 3c-2 2-2 6-2 9h4c0-3 0-7-2-9ZM17 12v9" /></svg>;
}

function PencilIcon(): ReactNode {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>;
}

function PlusIcon(): ReactNode {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>;
}

function EyeIcon(): ReactNode {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></svg>;
}

function ReceiptArrowIcon(): ReactNode {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M7 3h10v18l-2.5-1.7L12 21l-2.5-1.7L7 21V3Z" /><path d="M10 8h4M10 12h4M14 17h6M17 14l3 3-3 3" /></svg>;
}

function OrderStatusIcon({ status }: { readonly status: TableBoardActiveOrderV1["status"] }): ReactNode {
  if (status === "open") return <span className={statusIconClass}><CheckCircleIcon size={12} /></span>;
  if (status === "partially_paid") return <span className={statusIconClass}><ClockIcon size={11} /></span>;
  return <span className="inline-flex h-2 w-2 rounded-full bg-current" />;
}

function openTotalLabel(orders: readonly TableBoardActiveOrderV1[], details: Readonly<Record<string, OrderDetailV1 | null>>): string {
  if (orders.length === 0) return "—";
  let totalMinor = 0;
  let currency: string | null = null;
  for (const order of orders) {
    const detail = details[order.orderId];
    if (detail === undefined) return "Cargando…";
    if (detail === null) return "No disponible";
    if (currency !== null && detail.totals.currency !== currency) return "No disponible";
    currency = detail.totals.currency;
    totalMinor += detail.totals.totalMinor;
  }
  return currency === null ? "No disponible" : formatMinorUnits(totalMinor, currency);
}

interface Props {
  readonly scope: BranchScope;
  readonly branchName: string;
  readonly restaurantName: string;
  readonly actorId: string;
  readonly canManage: boolean;
  readonly canOpenShift: boolean;
  readonly actions: {
    readonly read: () => Promise<Snapshot | Failure>;
    readonly create: (tableId: string, orderId: string, attempt: Attempt, waiterUserId: string | null) => Promise<{ readonly ok: true; readonly orderId: string; readonly waiterAssigned: boolean } | Failure>;
    readonly assign: (orderId: string, expectedVersion: number, attempt: Attempt, waiterUserId: string | null) => Promise<{ readonly ok: true } | Failure>;
    readonly setAccountLabel: (orderId: string, expectedVersion: number, attempt: Attempt, accountLabel: string | null) => Promise<{ readonly ok: true } | Failure>;
    readonly waiters: () => Promise<{ readonly ok: true; readonly members: readonly BranchMemberV1[] } | Failure>;
    readonly openShift: (shiftId: string, attempt: Attempt) => Promise<{ readonly ok: true } | Failure>;
    readonly detail: (orderId: string) => Promise<{ readonly ok: true; readonly value: OrderDetailV1 } | { readonly ok: false; readonly error: string }>;
  };
}

function attempt(): Attempt {
  return { eventId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(), occurredAt: new Date().toISOString(),
    deviceId: captureDeviceId(window.localStorage, () => crypto.randomUUID()) };
}

function time(iso: string, timeZone?: string) { return new Intl.DateTimeFormat("es-MX", { hour: "2-digit", minute: "2-digit", timeZone }).format(new Date(iso)); }
function tabTotal(detail: OrderDetailV1 | null | undefined): string | null {
  return detail === undefined ? "Cargando…" : detail === null ? null
    : formatMinorUnits(detail.totals.totalMinor, detail.totals.currency);
}

function message(error: ErrorCode) {
  return error === "no_shift" ? "No hay turno abierto." : error === "conflict" ? "Los datos cambiaron. Se actualizó el tablero."
    : error === "denied" ? "Tu rol o sesión ya no permite esta acción." : error === "invalid" ? "No se pudo enviar la acción." : "No se pudo confirmar el resultado. Actualiza antes de intentar otra acción.";
}

function WaiterPicker({ members, actorId, current, disabled, allowNone, onPick }: {
  readonly members: readonly BranchMemberV1[] | null; readonly actorId: string; readonly current: string | null; readonly disabled: boolean;
  readonly allowNone: boolean; readonly onPick: (userId: string | null) => void;
}) {
  const others = waiterOptions(members ?? [], actorId);
  const option = (id: string | null, label: string) => <button key={id ?? "none"} type="button" className={current === id ? chipSelected : chipIdle}
    aria-pressed={current === id} disabled={disabled || (!allowNone && current === id)} onClick={() => onPick(id)}>{label}</button>;
  return <div>
    <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Elegir mesero">
      {allowNone && option(null, "Sin mesero")}
      {option(actorId, "Yo")}
      {waiterOptions(members ?? [], actorId).map((entry) => option(entry.userId, entry.label))}
    </div>
    {members !== null && others.length === 0 && <p className="mt-2 text-xs text-text-muted">Asigna el rol mesero en Accesos para ver más opciones.</p>}
  </div>;
}

export function TablesBoard({ scope, branchName, restaurantName, actorId, canManage, canOpenShift, actions }: Props) {
  const [waiters, setWaiters] = useState<readonly BranchMemberV1[] | null>(null);
  const [pickOrder, setPickOrder] = useState<string | null>(null);
  const [editingAccountOrderId, setEditingAccountOrderId] = useState<string | null>(null);
  const [editingAccountText, setEditingAccountText] = useState("");
  const waiterSeq = useRef(0);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [details, setDetails] = useState<Record<string, OrderDetailV1 | null>>({});
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [busy, setBusy] = useState(false);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [orderFeedback, setOrderFeedback] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ErrorCode | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const seq = useRef(0);
  const detailSeq = useRef(0);
  const selectedRef = useRef<Selected | null>(null);
  const dialogRef = useRef<HTMLElement>(null);

  function loadDetails(orders: readonly TableBoardActiveOrderV1[]) {
    const current = ++detailSeq.current;
    for (const order of orders) {
      void actions.detail(order.orderId).then((result) => {
        if (current !== detailSeq.current) return;
        setDetails((values) => ({ ...values, [order.orderId]: result.ok ? result.value : null }));
      }).catch(() => { if (current === detailSeq.current) setDetails((values) => ({ ...values, [order.orderId]: null })); });
    }
  }

  async function refresh(preserveFeedback = false): Promise<Snapshot | null> {
    const current = ++seq.current;
    setLoading(true);
    let result: Snapshot | Failure;
    try { result = await actions.read(); } catch (error) { unstable_rethrow(error); result = { ok: false, error: "unavailable" }; }
    if (current !== seq.current) return null;
    setLoading(false);
    if (!result.ok) {
      detailSeq.current += 1;
      selectedRef.current = null;
      setDetails({}); setSnapshot(null); setError(result.error); setSelected(null); setActiveOrderId(null);
      return null;
    }
    setSnapshot(result);
    if (!preserveFeedback) setError(null);
    loadDetails([...result.board.tables.flatMap((table) => table.activeOrders), ...result.board.unassignedOrders]);
    setSelected((previous) => {
      if (previous === null) return null;
      const table = result.board.tables.find((entry) => entry.tableId === previous.tableId);
      if (table === undefined) { selectedRef.current = null; setActiveOrderId(null); return null; }
      selectedRef.current = { ...previous, orders: table.activeOrders };
      return selectedRef.current;
    });
    return result;
  }

  async function loadWaiters() {
    const current = ++waiterSeq.current;
    let result: Awaited<ReturnType<Props["actions"]["waiters"]>>;
    try { result = await actions.waiters(); } catch (error) { unstable_rethrow(error); result = { ok: false, error: "unavailable" }; }
    if (current === waiterSeq.current) setWaiters(result.ok ? result.members : null);
  }

  useEffect(() => { void refresh(); void loadWaiters(); }, [scope.branchId, scope.restaurantId]);
  // One re-read per real return to the tab (hidden >= 15 s, at most every 30 s). Reads go through server
  // actions, so no router.refresh() (which would re-render the whole route) is needed here.
  useEffect(() => watchTabReturn(() => { void refresh(); void loadWaiters(); }), [scope.branchId, scope.restaurantId]);

  async function select(tableId: string, name: string, capacity: number, orders: readonly TableBoardActiveOrderV1[]) {
    selectedRef.current = { tableId, name, capacity, orders };
    setSelected(selectedRef.current);
    setActiveOrderId(orders[0]?.orderId ?? null);
    setError(null); setNotice(null); setPickOrder(null); setEditingAccountOrderId(null); setEditingAccountText(""); setOrderFeedback({});
  }

  useEffect(() => {
    if (selected === null) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    return () => previous?.focus();
  }, [selected?.tableId]);

  function dialogKeys(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      if (editingAccountOrderId !== null) {
        event.stopPropagation();
        setEditingAccountOrderId(null);
        return;
      }
      if (!busy && busyOrderId === null) { selectedRef.current = null; setSelected(null); setActiveOrderId(null); }
      return;
    }
    if (event.key !== "Tab" || dialogRef.current === null) return;
    const controls = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]):not([tabindex="-1"]), a[href], input:not([disabled])'));
    if (controls.length === 0) return;
    const first = controls[0]; const last = controls[controls.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }

  function onTabKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    if (selected === null || selected.orders.length === 0) return;
    const orders = selected.orders;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      const nextIndex = (currentIndex + 1) % orders.length;
      const nextOrder = orders[nextIndex]!;
      setActiveOrderId(nextOrder.orderId);
      setEditingAccountOrderId(null);
      setPickOrder(null);
      tabRefs.current[nextOrder.orderId]?.focus();
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      const prevIndex = (currentIndex - 1 + orders.length) % orders.length;
      const prevOrder = orders[prevIndex]!;
      setActiveOrderId(prevOrder.orderId);
      setEditingAccountOrderId(null);
      setPickOrder(null);
      tabRefs.current[prevOrder.orderId]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      const firstOrder = orders[0]!;
      setActiveOrderId(firstOrder.orderId);
      setEditingAccountOrderId(null);
      setPickOrder(null);
      tabRefs.current[firstOrder.orderId]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      const lastOrder = orders[orders.length - 1]!;
      setActiveOrderId(lastOrder.orderId);
      setEditingAccountOrderId(null);
      setPickOrder(null);
      tabRefs.current[lastOrder.orderId]?.focus();
    }
  }

  async function create() {
    if (selected === null || busy || busyOrderId !== null) return;
    if (snapshot?.shift === null) { setError("no_shift"); return; }
    setBusy(true); setError(null); setNotice(null);
    const orderId = crypto.randomUUID();
    let result: Awaited<ReturnType<Props["actions"]["create"]>>;
    try { result = await actions.create(selected.tableId, orderId, attempt(), null); }
    catch (error) { unstable_rethrow(error); result = { ok: false, error: "unavailable" }; }
    if (!result.ok) {
      setError(result.error);
      if (result.error === "conflict" || result.error === "unavailable") {
        const latest = await refresh(true);
        if (latest !== null) {
          const created = latest.board.tables.flatMap((table) => table.activeOrders).find((order) => order.orderId === orderId)
            ?? latest.board.unassignedOrders.find((order) => order.orderId === orderId);
          if (created !== undefined) {
            setError(null);
            setOrderFeedback((current) => ({ ...current, [orderId]: created.status === "draft"
              ? "La cuenta se creó en borrador. Al enviar el primer producto a cocina se abrirá automáticamente."
              : "Cuenta abierta." }));
            setActiveOrderId(orderId);
            setBusy(false); return;
          }
          if (result.error === "conflict" && latest.shift === null) setError("no_shift");
        }
      }
      setBusy(false);
      return;
    }
    await refresh(true);
    setActiveOrderId(result.orderId);
    setBusy(false);
    setOrderFeedback((current) => ({ ...current, [result.orderId]: "Cuenta abierta." }));
  }

  async function assign(order: TableBoardActiveOrderV1, waiterUserId: string | null) {
    if (busy || busyOrderId !== null) return;
    setPickOrder(null);
    setBusyOrderId(order.orderId); setError(null); setNotice(null);
    setOrderFeedback((current) => ({ ...current, [order.orderId]: "" }));
    let result: Awaited<ReturnType<Props["actions"]["assign"]>>;
    try { result = await actions.assign(order.orderId, order.version, attempt(), waiterUserId); }
    catch (error) { unstable_rethrow(error); result = { ok: false, error: "unavailable" }; }
    if (!result.ok) {
      if (result.error === "conflict" || result.error === "unavailable") {
        const latest = await refresh(true);
        const currentOrder = latest?.board.tables.flatMap((table) => table.activeOrders).find((entry) => entry.orderId === order.orderId);
        if (result.error === "unavailable" && currentOrder?.waiterUserId === waiterUserId) {
          setOrderFeedback((current) => ({ ...current, [order.orderId]: waiterUserId === null ? "Mesero quitado." : "Mesero actualizado." }));
          setBusyOrderId(null); return;
        }
      }
      setOrderFeedback((current) => ({ ...current, [order.orderId]: message(result.error) }));
      setBusyOrderId(null); return;
    }
    await refresh(true);
    setOrderFeedback((current) => ({ ...current, [order.orderId]: waiterUserId === null ? "Mesero quitado." : "Mesero actualizado." }));
    setBusyOrderId(null);
  }

  async function saveAccountLabel(order: TableBoardActiveOrderV1, nextLabel: string) {
    if (busy || busyOrderId !== null) return;
    const trimmed = nextLabel.trim();
    const normalized = trimmed.length === 0 ? null : trimmed;
    if (normalized === (order.accountLabel ?? null)) {
      setEditingAccountOrderId(null);
      return;
    }
    setBusyOrderId(order.orderId);
    setError(null);
    setNotice(null);
    setOrderFeedback((current) => ({ ...current, [order.orderId]: "" }));
    let result: Awaited<ReturnType<Props["actions"]["setAccountLabel"]>>;
    try {
      result = await actions.setAccountLabel(order.orderId, order.version, attempt(), normalized);
    } catch (error) {
      unstable_rethrow(error);
      result = { ok: false, error: "unavailable" };
    }
    if (!result.ok) {
      if (result.error === "conflict" || result.error === "unavailable") {
        const latest = await refresh(true);
        const currentOrder = latest?.board.tables
          .flatMap((table) => table.activeOrders)
          .find((entry) => entry.orderId === order.orderId);
        if (result.error === "unavailable" && (currentOrder?.accountLabel ?? null) === normalized) {
          setOrderFeedback((current) => ({
            ...current,
            [order.orderId]: normalized === null ? "Nombre de cuenta eliminado." : "Nombre de cuenta actualizado.",
          }));
          setBusyOrderId(null);
          setEditingAccountOrderId(null);
          return;
        }
      }
      setOrderFeedback((current) => ({ ...current, [order.orderId]: message(result.error) }));
      setBusyOrderId(null);
      return;
    }
    await refresh(true);
    setOrderFeedback((current) => ({
      ...current,
      [order.orderId]: normalized === null ? "Nombre de cuenta eliminado." : "Nombre de cuenta actualizado.",
    }));
    setBusyOrderId(null);
    setEditingAccountOrderId(null);
  }

  async function openShift() {
    if (busy) return;
    setBusy(true); setError(null); setNotice(null);
    const shiftId = crypto.randomUUID();
    let result: Awaited<ReturnType<Props["actions"]["openShift"]>>;
    try { result = await actions.openShift(shiftId, attempt()); }
    catch (error) { unstable_rethrow(error); result = { ok: false, error: "unavailable" }; }
    if (!result.ok) {
      if (result.error === "conflict" || result.error === "unavailable") {
        const latest = await refresh(true);
        if (latest?.shift?.shiftId === shiftId) { setNotice("Turno abierto."); setBusy(false); return; }
      }
      setError(result.error); setBusy(false); return;
    }
    await refresh(true);
    setNotice("Turno abierto."); setBusy(false);
  }

  const zones = snapshot === null ? [] : groupBoardByZone(snapshot.layout, snapshot.board);
  const activeOrder = selected !== null && selected.orders.length > 0
    ? (selected.orders.find((order) => order.orderId === activeOrderId) ?? selected.orders[0]!)
    : null;

  const selectedFirstOrder = selected !== null && selected.orders.length > 0 ? selected.orders[0]! : null;
  const closeDialog = (): void => {
    if (!busy && busyOrderId === null) { selectedRef.current = null; setSelected(null); setActiveOrderId(null); }
  };

  return <div className="flex min-w-0 flex-1 flex-col gap-4 p-4 sm:p-5 lg:p-6">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[oklch(93%_0.035_170)] text-[oklch(40%_0.09_175)]"><FloorPlanIcon /></span>
        <div className="min-w-0">
          <h1 className="break-words font-heading text-2xl font-bold leading-tight text-text sm:text-[28px]">Mesas · {restaurantName}</h1>
          <p className="mt-0.5 break-words text-sm text-text-muted">{branchName} · {snapshot?.shift ? `Turno abierto desde ${time(snapshot.shift.openedAt, snapshot.timeZone)}` : "Sin turno abierto"}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canManage && <Link href="/app/tables/edit" prefetch className={`${compactSecondary} link-text`}><EditIcon />Editar plano</Link>}
        <button type="button" className={compactSecondary} disabled={loading} onClick={() => void refresh()}><RefreshIcon />{loading ? "Actualizando…" : "Actualizar"}</button>
        {snapshot !== null && snapshot.shift === null && canOpenShift && <button type="button" className={compactPrimary} disabled={busy} onClick={() => void openShift()}>{busy ? "Guardando…" : "Abrir turno"}</button>}
      </div>
    </header>
    {error !== null && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-error-bg p-3 text-sm text-error">{message(error)} {error === "no_shift" && canOpenShift && <button className={compactSecondary} onClick={() => void openShift()} disabled={busy}>Abrir turno</button>}</div>}
    {notice !== null && <p role="status" className="rounded-xl border border-success bg-surface p-3 text-sm text-text">{notice}</p>}
    {snapshot === null ? <p role="status" className="text-sm text-text-muted">{loading ? "Cargando plano…" : "Plano no disponible. Pulsa Actualizar para reintentar."}</p>
      : zones.length === 0 ? <p role="status" className="text-sm text-text-muted">No hay zonas configuradas.</p>
      : zones.map((zone) => <ZoneBoardPanel key={zone.zoneId} zone={zone} timeZone={snapshot.timeZone} waiters={waiters ?? []} actorId={actorId} details={details}
        onSelect={(table) => { if (table.state !== null) void select(table.tableId, table.name, table.capacity, table.state.activeOrders); }} />)}
    {snapshot !== null && snapshot.board.unassignedOrders.length > 0 && <section className="min-w-0 rounded-xl border border-border bg-surface p-4">
      <h2 className="font-heading text-base font-semibold text-text">Mesas eliminadas</h2>
      <p className="mt-0.5 text-xs text-text-muted">Cuentas abiertas de mesas que ya no están en el plano.</p>
      <div className="mt-3 min-w-0 overflow-hidden rounded-lg border border-border">
        <table className="block w-full border-collapse text-left text-[13px] sm:table">
          <caption className="sr-only">Cuentas abiertas de mesas eliminadas</caption>
          <thead className="hidden sm:table-header-group">
            <tr>
              <th scope="col" className={`${tableHeaderClass} w-[110px] rounded-l-lg`}>Hora</th>
              <th scope="col" className={`${tableHeaderClass} w-[130px]`}>Estado</th>
              <th scope="col" className={`${tableHeaderClass} w-full`}>Mesero</th>
              <th scope="col" className={`${tableHeaderClass} w-[130px] text-right`}>Total</th>
              <th scope="col" className={`${tableHeaderClass} w-[140px] rounded-r-lg text-right`}>Acción</th>
            </tr>
          </thead>
          <tbody className="block sm:table-row-group">
            {snapshot.board.unassignedOrders.map((order) => <tr key={order.orderId} className={rowClass}>
              <td className={cellClass}>
                <span className="text-xs text-text-muted sm:hidden">Hora</span>
                <span className="whitespace-nowrap font-medium tabular-nums text-text">{time(order.openedAt, snapshot.timeZone)}</span>
              </td>
              <td className={cellClass}>
                <span className="text-xs text-text-muted sm:hidden">Estado</span>
                <span className={statusBadgeClass(order.status)}>{orderStatusLabel(order.status)}</span>
              </td>
              <td className={cellClass}>
                <span className="text-xs text-text-muted sm:hidden">Mesero</span>
                <span className="break-words text-text">{waiterLabel(waiters ?? [], order.waiterUserId, actorId)}</span>
              </td>
              <td className={cellClass}>
                <span className="text-xs text-text-muted sm:hidden">Total</span>
                <span className="whitespace-nowrap font-medium tabular-nums text-text">{tabTotal(details[order.orderId]) ?? "No disponible"}</span>
              </td>
              <td className="min-w-0 sm:table-cell sm:w-[140px] sm:px-3 sm:py-1.5 sm:text-right">
                <div className="flex justify-end">
                  <Link className={`${compactSecondary} link-text`} href={`/app/orders?orderId=${order.orderId}`}>Ver cuenta</Link>
                </div>
              </td>
            </tr>)}
          </tbody>
        </table>
      </div>
    </section>}
    {selected !== null && typeof document !== "undefined" && createPortal(<div className="fixed inset-0 z-50 flex items-center justify-center bg-[oklch(10%_0.02_250_/_0.48)] p-2 sm:p-4" onClick={closeDialog}>
      <section role="dialog" aria-modal="true" aria-label={`${selected.name}: cuentas`} ref={dialogRef} tabIndex={-1} onKeyDown={dialogKeys} onClick={(event) => event.stopPropagation()}
        className="flex max-h-full w-full flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl sm:max-w-5xl sm:rounded-3xl">
        <div className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-4 sm:flex-nowrap sm:items-center sm:gap-4 sm:px-6 sm:py-5">
          <div className="flex min-w-0 items-start gap-3 sm:items-center sm:gap-4">
            <span aria-hidden="true" className="hidden shrink-0 text-[oklch(38%_0.08_205)] sm:inline-flex"><UtensilsIcon /></span>
            <div className="min-w-0">
              <h2 className="break-words font-heading text-2xl font-bold leading-tight text-text sm:text-[28px]">{selected.name}</h2>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-text-muted sm:text-sm">
                <span className={selected.orders.length > 0 ? badgeOccupied : badgeFree}>{selected.orders.length > 0 ? "Ocupada" : "Libre"}</span>
                <span aria-hidden="true" className="hidden h-4 w-px bg-border sm:block" />
                <span className="inline-flex items-center gap-1.5"><UsersIcon size={16} /><span>{selected.capacity} personas</span></span>
                {selectedFirstOrder !== null && <>
                  <span aria-hidden="true" className="hidden h-4 w-px bg-border sm:block" />
                  <span className="inline-flex items-center gap-1.5"><ClockIcon size={16} /><span>Abierta <strong className="font-semibold tabular-nums text-text">{time(selectedFirstOrder.openedAt, snapshot?.timeZone)}</strong></span></span>
                </>}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-start gap-2 sm:items-center sm:gap-4">
            {selected.orders.length > 0 && <div className="border-l border-border pl-3 text-left sm:pl-5">
              <p className="text-xs font-semibold text-text-muted">Total abierto</p>
              <p className="mt-0.5 whitespace-nowrap font-heading text-2xl font-bold tabular-nums text-[oklch(38%_0.08_205)] sm:text-[30px]">{openTotalLabel(selected.orders, details)}</p>
            </div>}
            <button type="button" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-text-muted transition-colors hover:bg-bg hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60" aria-label="Cerrar" title="Cerrar" disabled={busy || busyOrderId !== null} onClick={() => { selectedRef.current = null; setSelected(null); setActiveOrderId(null); }}><XIcon /></button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
          {error !== null && <p role="alert" className="mb-3 rounded-xl bg-error-bg p-3 text-sm text-error">{message(error)} {error === "no_shift" && canOpenShift && <button className={compactSecondary} disabled={busy} onClick={() => void openShift()}>Abrir turno</button>}</p>}
          {notice !== null && <p role="status" className="mb-3 rounded-xl border border-success bg-surface p-3 text-sm text-text">{notice}</p>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="inline-flex items-center gap-2 font-heading text-base font-bold text-text sm:text-lg"><ReceiptIcon />Cuentas abiertas ({selected.orders.length})</h3>
            {selected.orders.length > 0 && <button type="button" className={compactSecondary} aria-label="Abrir otra cuenta" disabled={busy || busyOrderId !== null} onClick={() => void create()}>
              <PlusIcon />{busy ? "Abriendo…" : "Nueva cuenta"}
            </button>}
          </div>
          {selected.orders.length > 0 && <div className="mt-3 min-w-0 overflow-hidden rounded-xl border border-border">
            <table className="block w-full border-collapse text-left text-sm sm:table">
              <caption className="sr-only">Cuentas de {selected.name}</caption>
              <thead className="hidden sm:table-header-group">
                <tr>
                  <th scope="col" className={`${tableHeaderClass} rounded-l-lg`}>Cuenta y hora</th>
                  <th scope="col" className={`${tableHeaderClass} w-[150px]`}>Estado</th>
                  <th scope="col" className={`${tableHeaderClass} w-[130px] text-right`}>Total</th>
                  <th scope="col" className={`${tableHeaderClass} w-[132px] rounded-r-lg text-right`}>Acción</th>
                </tr>
              </thead>
              <tbody className="block sm:table-row-group">
                {selected.orders.map((order, index) => {
                  const isActive = activeOrder?.orderId === order.orderId;
                  const label = accountTabLabel(index, { accountLabel: order.accountLabel });
                  const total = tabTotal(details[order.orderId]);
                  return <tr key={order.orderId} className={`${rowClass} ${isActive ? "bg-accent-soft/70" : ""}`}>
                    <td className={`${cellClass} ${isActive ? "border-l-4 border-l-accent sm:pl-2.5" : ""}`}>
                      <span className="text-xs text-text-muted sm:hidden">Cuenta y hora</span>
                      <span className="flex min-w-0 flex-col items-end sm:items-start">
                        <span className="break-words font-semibold text-text">{label}</span>
                        <span className="text-xs tabular-nums text-text-muted">{time(order.openedAt, snapshot?.timeZone)}</span>
                      </span>
                    </td>
                    <td className={cellClass}>
                      <span className="text-xs text-text-muted sm:hidden">Estado</span>
                      <span className={statusBadgeClass(order.status)}><OrderStatusIcon status={order.status} />{orderStatusLabel(order.status)}</span>
                    </td>
                    <td className={cellClass}>
                      <span className="text-xs text-text-muted sm:hidden">Total</span>
                      <span className="whitespace-nowrap text-[15px] font-semibold tabular-nums text-text">{total ?? "No disponible"}</span>
                    </td>
                    <td className="min-w-0 sm:table-cell sm:w-[132px] sm:px-3 sm:py-1.5 sm:text-right">
                      <div className="flex justify-end">
                        <button ref={(el) => { tabRefs.current[order.orderId] = el; }} type="button" className={isActive ? actionActive : actionIdle}
                          aria-pressed={isActive} disabled={busy || busyOrderId !== null}
                          onClick={() => { setActiveOrderId(order.orderId); setEditingAccountOrderId(null); setPickOrder(null); }}
                          onKeyDown={(e) => onTabKeyDown(e, index)}>
                          {isActive ? <CheckIcon /> : <EyeIcon />}
                          {isActive ? "Activa" : "Ver"}
                        </button>
                      </div>
                    </td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div>}
          {selected.orders.length === 0 && <p className="mt-3 rounded-xl bg-bg px-4 py-6 text-center text-sm text-text-muted">Mesa libre.</p>}
          {activeOrder !== null && (() => {
            const waiterState = waiterCardState(activeOrder.orderId, busyOrderId);
            const isEditingAccount = editingAccountOrderId === activeOrder.orderId;
            const isBusyWithOrder = busyOrderId === activeOrder.orderId;
            const showExtra = isEditingAccount || pickOrder === activeOrder.orderId || Boolean(orderFeedback[activeOrder.orderId]);
            if (!showExtra) return null;
            return <div role="region" aria-label="Detalle de la cuenta" tabIndex={0} className="mt-3 grid gap-3 rounded-xl border border-border bg-bg p-3 text-sm focus-visible:outline-2 focus-visible:outline-accent">
              {isEditingAccount && (
                <div className="rounded-xl border border-border bg-surface p-3" role="group" aria-label="Editar nombre de cuenta">
                  <label htmlFor={`account-label-${activeOrder.orderId}`} className="block text-xs font-semibold text-text-muted">
                    Nombre de la cuenta (máx. 60 caracteres, vacío para eliminar)
                  </label>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <input
                      id={`account-label-${activeOrder.orderId}`}
                      type="text"
                      maxLength={60}
                      disabled={isBusyWithOrder}
                      value={editingAccountText}
                      onChange={(e) => setEditingAccountText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void saveAccountLabel(activeOrder, editingAccountText);
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          e.stopPropagation();
                          setEditingAccountOrderId(null);
                        }
                      }}
                      placeholder="Ej. Juan, Familia Pérez"
                      className={`${inputClass} min-w-0 flex-1`}
                      autoFocus
                    />
                    <button type="button" className={compactPrimary} disabled={isBusyWithOrder} onClick={() => void saveAccountLabel(activeOrder, editingAccountText)}>
                      {isBusyWithOrder ? "Guardando…" : "Guardar"}
                    </button>
                    <button type="button" className={compactSecondary} disabled={isBusyWithOrder} onClick={() => setEditingAccountOrderId(null)}>Cancelar</button>
                  </div>
                </div>
              )}
              {pickOrder === activeOrder.orderId && <WaiterPicker members={waiters} actorId={actorId} current={activeOrder.waiterUserId}
                disabled={waiterState.busy} allowNone onPick={(id) => void assign(activeOrder, id)} />}
              {orderFeedback[activeOrder.orderId] && <p role="status" aria-live="polite" className="text-xs text-text-muted">{orderFeedback[activeOrder.orderId]}</p>}
            </div>;
          })()}
        </div>
        {selected.orders.length === 0 ? <div className="shrink-0 border-t border-border bg-surface p-4 sm:px-6">
          <button type="button" className={`${compactPrimary} w-full`} disabled={busy || busyOrderId !== null} onClick={() => void create()}><ReceiptIcon size={18} />{busy ? "Abriendo…" : "Abrir cuenta"}</button></div>
        : activeOrder !== null && (() => {
          const waiterState = waiterCardState(activeOrder.orderId, busyOrderId);
          const isEditingAccount = editingAccountOrderId === activeOrder.orderId;
          return <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border bg-surface px-4 py-3 sm:px-6 sm:py-4">
            <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
              <span className="inline-flex min-w-0 items-center gap-2 text-sm font-semibold text-text"><UserIcon size={18} /><span className="truncate">Mesero: {waiterLabel(waiters ?? [], activeOrder.waiterUserId, actorId)}</span></span>
              <span aria-hidden="true" className="hidden h-6 w-px bg-border sm:block" />
              <button type="button" className={compactSecondary} disabled={busy || busyOrderId !== null} aria-expanded={pickOrder === activeOrder.orderId}
                onClick={() => { setEditingAccountOrderId(null); setPickOrder(pickOrder === activeOrder.orderId ? null : activeOrder.orderId); }}>
                <UsersIcon size={16} />{waiterState.busy ? waiterState.label : "Cambiar mesero"}
              </button>
              <button type="button" className={compactSecondary} disabled={busy || busyOrderId !== null} aria-expanded={isEditingAccount}
                onClick={() => {
                  if (isEditingAccount) setEditingAccountOrderId(null);
                  else { setPickOrder(null); setEditingAccountOrderId(activeOrder.orderId); setEditingAccountText(activeOrder.accountLabel ?? ""); }
                }}>
                <PencilIcon />Editar nombre
              </button>
            </div>
            <div className="flex w-full justify-end sm:w-auto">
              <Link className={`${compactPrimary} link-white`} href={`/app/orders?orderId=${activeOrder.orderId}`}><ReceiptArrowIcon />Ver cuenta</Link>
            </div>
          </div>;
        })()}
      </section>
    </div>, document.body)}
  </div>;
}

function ZoneBoardPanel({ zone, timeZone, waiters, actorId, details, onSelect }: {
  readonly zone: BoardZone;
  readonly timeZone: string;
  readonly waiters: readonly BranchMemberV1[];
  readonly actorId: string;
  readonly details: Readonly<Record<string, OrderDetailV1 | null>>;
  readonly onSelect: (table: BoardZone["tables"][number]) => void;
}): ReactNode {
  const [zoom, setZoom] = useState(100);
  const scrollRef = useRef<HTMLDivElement>(null);
  const box = planViewBox(zone.tables.map((table) => table.layout));
  const freeCount = zone.tables.filter((table) => table.state?.status === "free").length;
  const occupiedCount = zone.tables.filter((table) => table.state?.status === "occupied").length;
  function resetView(): void {
    scrollRef.current?.scrollTo({ left: 0, top: 0 });
  }
  return <section className="min-w-0 overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-4 sm:px-5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="break-words font-heading text-xl font-bold text-text sm:text-2xl">{zone.name}</h2>
        <span aria-hidden="true" className="hidden h-7 w-px bg-border sm:block" />
        <span className="text-sm font-medium text-text-muted sm:text-base">{zone.tables.length} mesas</span>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 rounded-full bg-success-bg px-3 py-1.5 text-xs font-semibold text-success"><span aria-hidden="true" className="h-2 w-2 rounded-full bg-success" />{freeCount} {freeCount === 1 ? "disponible" : "disponibles"}</span>
          <span className="inline-flex items-center gap-2 rounded-full bg-[oklch(94%_0.025_205)] px-3 py-1.5 text-xs font-semibold text-[oklch(35%_0.07_210)]"><span aria-hidden="true" className="h-2 w-2 rounded-full bg-[oklch(42%_0.08_205)]" />{occupiedCount} {occupiedCount === 1 ? "ocupada" : "ocupadas"}</span>
        </div>
      </div>
      <PlanZoomControls zoom={zoom} onZoomChange={setZoom} onFit={resetView} />
    </div>
    <div className="px-3 pb-3 sm:px-4 sm:pb-4">
      <div ref={scrollRef} className="max-h-[75vh] max-w-full overflow-auto rounded-xl bg-[oklch(96.5%_0.006_240)] p-3 sm:p-5" role="group" aria-label={`Plano de ${zone.name}`}>
        <div className="relative transition-[width] duration-150" style={{ ...planCanvasStyle(box, 34), width: `${zoom}%`, marginLeft: zoom > 100 ? undefined : "auto", marginRight: zoom > 100 ? undefined : "auto" }}>
          {zone.tables.map((table) => {
            const openCount = tableOpenAccountsCount(table.state);
            const firstOrder = table.state?.status === "occupied" ? table.state.activeOrders[0] : undefined;
            const cardClass = table.state === null ? boardCardIdle : table.state.status === "occupied" ? boardCardOccupied : boardCardFree;
            return <button key={table.tableId} type="button" style={{ position: "absolute", ...planPlacement(table.layout, box) }}
              onClick={() => onSelect(table)}
              disabled={table.state === null}
              className={`${cardClass} ${tableShapeClass(table.shape)}`}
              aria-label={`${table.name}, ${table.capacity} personas, ${tableStatusLabel(table.state)}${openCount > 0 ? `, ${openCount} ${openCount === 1 ? "cuenta abierta" : "cuentas abiertas"}` : ""}`}>
              {table.state?.status === "occupied" ? <>
                <UsersIcon size={18} />
                <span className="line-clamp-2 w-full break-words font-heading text-[11px] font-bold leading-tight sm:text-base">{table.name}</span>
                <span className="inline-flex max-w-full items-center rounded-full bg-[oklch(88%_0.045_205)] px-1.5 py-0.5 text-[9px] font-semibold text-[oklch(33%_0.07_210)] sm:px-2 sm:text-[10px]">Ocupada</span>
                <span className="text-[9px] leading-tight sm:text-xs">{table.capacity} pers.</span>
                {firstOrder !== undefined && <span className="w-full break-words text-[8px] leading-[1.15] text-white/95 sm:text-[10px]">{time(firstOrder.openedAt, timeZone)} · {waiterLabel(waiters, firstOrder.waiterUserId, actorId)}</span>}
                <span className="w-full break-words text-[8px] font-medium leading-[1.15] text-white/95 sm:text-[10px]">{openTotalLabel(table.state.activeOrders, details)} · {openCount} {openCount === 1 ? "cuenta" : "cuentas"}</span>
              </> : <>
                <span className="line-clamp-2 w-full break-words font-heading text-[11px] font-bold leading-tight sm:text-base">{table.name}</span>
                <span className="text-[9px] leading-tight text-text-muted sm:text-xs">{table.capacity} pers.</span>
                {table.state === null ? <span className="inline-flex max-w-full items-center rounded-full bg-bg px-1.5 py-0.5 text-[9px] font-semibold text-text-muted sm:px-2 sm:text-[10px]">Sin estado</span>
                  : <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-[oklch(93%_0.05_150)] px-1.5 py-0.5 text-[9px] font-semibold text-[oklch(37%_0.11_155)] sm:px-2 sm:text-[10px]"><CheckCircleIcon size={12} /><span className="truncate">Disponible</span></span>}
              </>}
            </button>;
          })}
        </div>
      </div>
    </div>
  </section>;
}
