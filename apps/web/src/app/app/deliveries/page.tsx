import Link from "next/link";
import { randomUUID } from "node:crypto";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { Field } from "../../../components/field-hint";

import {
  type BranchDeliveryItemV1,
  type BranchMemberV1,
  type BranchScope,
  type CashPaymentQuoteV1,
} from "@super-restaurant/shared-types";

import { getServerEnv } from "../../../env";
import { formatMinorUnits, formatOrderWorkTime } from "../../../lib/branch-order-work-tray";
import { formatMinorForMoneyInput, suggestTenderAmounts } from "../../../lib/capture-payment";
import {
  DELIVERY_COLUMN_LABELS,
  DELIVERY_MOVE_TARGET_LABELS,
  courierInitials,
  groupDeliveriesByState,
  moveTargetsForState,
  paymentMethodLabel,
  prefillTenderedMinor,
  prefillTipMinor,
  settlesInCaja,
  type DeliveryMoveTargetV1,
} from "../../../lib/delivery-board";
import { listCouriers, listDeliveries, quoteCashPayment, readBranchTimeZone } from "../../../lib/deliveries";
import { getCashRegisterReport } from "../../../lib/finance";
import { BRANCH_PREFERENCE_COOKIE, findMembership, parseBranchPreference } from "../../../lib/memberships";
import { getRequestSession, getRequestMemberships, getRequestAuthorizedBranch } from "../../../lib/request-context";
import { CASH_REGISTER_COOKIE, CASH_REGISTER_SESSION_COOKIE, DEVICE_COOKIE } from "../caja/context";
import { BoardRefresh, DragCard, DropColumn } from "./board-drag";
import {
  assignDeliveryAction,
  unassignedDeliveriesAction,
  completeDeliveryAction,
  dispatchDeliveryAction,
  failDeliveryAction,
  moveDeliveryAction,
  settleDeliveryAction,
} from "./actions";
import { CourierOrderDetail } from "./courier-order-detail";
import { DELIVERY_STATE_BADGES, splitCustomerContact } from "./delivery-display";
import { DeliverySubmitButton } from "./submit-button";
import { AssignForm, UnassignedDeliveries } from "./unassigned-deliveries";

export const dynamic = "force-dynamic";

interface DeliveriesPageProps {
  readonly searchParams: Promise<Readonly<Record<string, string | readonly string[] | undefined>>>;
}

// Roles holding `deliveries.manage` + `payments.collect` (mirrors the server RBAC policy; the server decides).
const MANAGER_ROLES = new Set(["owner", "admin", "manager", "supervisor", "cashier"]);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const STATUS_MESSAGES: Readonly<Record<string, string>> = {
  assign: "Repartidor asignado.",
  complete: "Entrega registrada.",
  dispatch: "Salida registrada.",
  fail: "Entrega marcada como no realizada.",
  move: "Entrega movida.",
  settled: "Entrega liquidada.",
  settled_prepaid: "Entrega cerrada; la orden ya estaba pagada.",
};
const ERROR_MESSAGES: Readonly<Record<string, string>> = {
  conflict: "La entrega cambió mientras trabajabas. Se recargó la lista; revisa y repite.",
  invalid: "No se pudo leer la solicitud. Actualiza e inténtalo de nuevo.",
  invalid_amount: "Revisa los importes: usa números y el recibido debe cubrir saldo y propina.",
  invalid_input: "El servidor rechazó los datos. Actualiza e inténtalo de nuevo.",
  no_register: "No hay una caja abierta en este dispositivo. Ábrela en Caja y vuelve.",
  not_found: "No se encontró la entrega o la orden.",
  reason_required: "Escribe el motivo (máximo 300 caracteres).",
  unauthorized: "Tu rol no permite esta acción.",
  unavailable: "El servicio no respondió. No se registró nada; reintenta.",
};

const linkBase = "inline-flex min-h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:min-h-9";
const primaryLink = `${linkBase} border-accent bg-accent text-white hover:border-accent-hover hover:bg-accent-hover`;
const secondaryLink = `${linkBase} border-border bg-surface text-text hover:bg-bg`;
const moveLink = "inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-lg border border-border bg-surface px-3 text-xs font-semibold text-text transition-colors hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const badgeBase = "inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-semibold";
const iconButton = "inline-flex h-11 w-11 min-h-11 cursor-pointer list-none items-center justify-center rounded-lg border border-border bg-surface text-text hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:h-9 lg:w-9 lg:min-h-9 [&::-webkit-details-marker]:hidden";
const menuItem = "inline-flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-xs font-semibold text-text hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:min-h-9";

function ClockIcon(): ReactNode {
  return <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="shrink-0"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
}

function MapPinIcon(): ReactNode {
  return <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="mt-0.5 shrink-0"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" /><circle cx="12" cy="10" r="3" /></svg>;
}

function MoreIcon(): ReactNode {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></svg>;
}

export default async function DeliveriesPage({ searchParams }: DeliveriesPageProps): Promise<ReactNode> {
  const session = await getRequestSession();
  if (session === null) redirect("/login");
  const cookieStore = await cookies();
  const scope = parseBranchPreference(cookieStore.get(BRANCH_PREFERENCE_COOKIE)?.value);
  if (scope === undefined) redirect("/app");
  const env = getServerEnv();
  const memberships = await getRequestMemberships(session.access_token);
  const membership = memberships === undefined ? undefined : findMembership(memberships.memberships, scope);
  if (membership === undefined || await getRequestAuthorizedBranch(session.access_token, scope.restaurantId, scope.branchId) === undefined) {
    redirect("/app?branchError=not_authorized");
  }
  const canManage = membership.roles.some((role) => MANAGER_ROLES.has(role));
  const isCourier = !canManage && membership.roles.includes("courier");
  const params = await searchParams;
  const status = scalar(params.status);
  const error = scalar(params.error);
  const settleId = validUuid(scalar(params.settle));
  const failId = validUuid(scalar(params.fail));

  const header = (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-accent">Operación</p>
        <h1 className="break-words font-heading text-[22px] font-bold text-text">Entregas · {membership.branchName}</h1>
        <p className="mt-1 text-[13px] text-text-muted">{isCourier ? "Tus entregas asignadas." : "Asigna, despacha y liquida las entregas a domicilio."}</p>
      </div>
      <Link href="/app/deliveries" className={secondaryLink}>Actualizar</Link>
    </div>
  );
  const shell = (children: ReactNode): ReactNode => (
    <div className="flex min-w-0 flex-1 flex-col gap-5 p-4 sm:p-5 lg:p-8">
      {header}
      {status !== undefined && STATUS_MESSAGES[status] !== undefined && (
        <p role="status" className="rounded-xl border border-[oklch(85%_0.06_155)] bg-[oklch(95%_0.04_155)] p-3 text-[13px] font-medium text-[oklch(33%_0.1_155)]">
          {STATUS_MESSAGES[status]}{status === "settled" ? changeText(params) : ""}
        </p>
      )}
      {error !== undefined && ERROR_MESSAGES[error] !== undefined && (
        <p role="alert" className="rounded-xl border border-[oklch(85%_0.06_25)] bg-error-bg p-3 text-[13px] text-[oklch(35%_0.1_25)]">{ERROR_MESSAGES[error]}</p>
      )}
      {children}
    </div>
  );

  if (!canManage && !isCourier) {
    return shell(<Empty title="Sin permiso de entregas" body="Tu rol actual no ve ni mueve entregas en esta sucursal." />);
  }

  const [list, timeZone, couriers] = await Promise.all([
    listDeliveries(session.access_token, env.apiBaseUrl, scope),
    readBranchTimeZone(session.access_token, env.apiBaseUrl, scope),
    canManage ? listCouriers(session.access_token, env.apiBaseUrl, scope) : Promise.resolve(undefined),
  ]);
  if (list.status !== "ok" || timeZone === undefined) {
    return shell(<Empty title="No se pudo cargar la lista" body="El estado no está disponible. No se registró ningún cambio." action={<Link href="/app/deliveries" className={primaryLink}>Reintentar</Link>} />);
  }
  const items = list.value.items;
  const columns = groupDeliveriesByState(items);
  const courierList: readonly BranchMemberV1[] = couriers?.status === "ok" ? couriers.value : [];
  const settleItem = canManage && settleId !== undefined ? items.find((entry) => entry.delivery.orderId === settleId && entry.delivery.state === "delivered") : undefined;
  const failItem = failId !== undefined ? items.find((entry) => entry.delivery.orderId === failId && entry.delivery.state !== "settled") : undefined;

  return shell(
    <>
      <BoardRefresh />
      {settleItem !== undefined && (
        <SettleSheet item={settleItem} params={params} scope={scope} session={{
          accessToken: session.access_token, apiBaseUrl: env.apiBaseUrl,
          deviceId: validUuid(cookieStore.get(DEVICE_COOKIE)?.value),
          registerId: validUuid(cookieStore.get(CASH_REGISTER_COOKIE)?.value),
          sessionId: validUuid(cookieStore.get(CASH_REGISTER_SESSION_COOKIE)?.value),
        }} />
      )}
      {failItem !== undefined && <FailSheet action={canManage ? moveDeliveryAction : failDeliveryAction} orderId={failItem.delivery.orderId} expectedVersion={failItem.delivery.version} customerLabel={failItem.customerLabel} />}
      {canManage && failId !== undefined && failItem === undefined && <FailSheet action={moveDeliveryAction} orderId={failId} expectedVersion={0} customerLabel={null} />}
      {canManage && couriers?.status !== "ok" && couriers !== undefined && (
        <p role="alert" className="rounded-xl border border-[oklch(85%_0.06_25)] bg-error-bg p-3 text-[13px]">No se pudo leer la lista de repartidores; no podrás asignar hasta actualizar.</p>
      )}
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        <DropColumn targetState="assigned">
        {canManage ? <UnassignedDeliveries key={validUuid(scalar(params.refresh)) ?? "initial"} action={unassignedDeliveriesAction} assignAction={assignDeliveryAction} moveAction={moveDeliveryAction} couriers={courierList} scope={scope} assignedCount={columns.assigned.length}>
          {columns.assigned.map((item) => <DragCard key={item.delivery.orderId} canFail forms={moveForms(item.delivery.orderId)} fromState="assigned" orderId={item.delivery.orderId}><DeliveryCard item={item} timeZone={timeZone} showCourierDetail={false}>
            <MoveControls item={item} />
            {courierList.length > 0 && <details><summary>Asignar repartidor</summary><AssignForm assignAction={assignDeliveryAction} couriers={courierList} orderId={item.delivery.orderId} expectedVersion={item.delivery.version} /></details>}
          </DeliveryCard></DragCard>)}
        </UnassignedDeliveries> : <Column id="unassigned" count={columns.assigned.length}>{columns.assigned.map((item) => <DragCard key={item.delivery.orderId} forms={{ en_route: `dispatch-${item.delivery.orderId}` }} fromState="assigned" orderId={item.delivery.orderId}><DeliveryCard item={item} timeZone={timeZone} showCourierDetail={isCourier}><TransitionButton action={dispatchDeliveryAction} item={item} idle="Enviado" pending="Guardando..." /></DeliveryCard></DragCard>)}</Column>}
        </DropColumn>
        <DropColumn targetState="en_route">
        <Column id="en_route" count={columns.en_route.length}>
          {columns.en_route.length === 0 ? <ColumnEmpty /> : columns.en_route.map((item) => (
            <DragCard key={item.delivery.orderId} canFail={canManage} forms={canManage ? moveForms(item.delivery.orderId) : { delivered: `complete-${item.delivery.orderId}` }} fromState="en_route" orderId={item.delivery.orderId}><DeliveryCard item={item} timeZone={timeZone} showCourierDetail={isCourier}>
              {canManage
                ? <MoveControls item={item} />
                : <><TransitionButton action={completeDeliveryAction} item={item} idle="Entregada" pending="Guardando…" /><MoreMenu><FailLink orderId={item.delivery.orderId} /></MoreMenu></>}
            </DeliveryCard></DragCard>
          ))}
        </Column>
        </DropColumn>
        <DropColumn targetState="delivered">
        <Column id="to_settle" count={columns.to_settle.length}>
          {columns.to_settle.length === 0 ? <ColumnEmpty /> : columns.to_settle.map((item) => (
            canManage ? <DragCard key={item.delivery.orderId} canFail forms={moveForms(item.delivery.orderId)} fromState="delivered" orderId={item.delivery.orderId}><DeliveryCard item={item} timeZone={timeZone} showCourierDetail={false}>
              <MoveControls item={item} />
              <Link href={`/app/deliveries?settle=${item.delivery.orderId}`} className={primaryLink}>Liquidar</Link>
            </DeliveryCard></DragCard> : <DeliveryCard key={item.delivery.orderId} item={item} timeZone={timeZone} showCourierDetail={isCourier}>
              <p className="text-[12px] text-text-muted">Pendiente de liquidar en caja.</p>
            </DeliveryCard>
          ))}
        </Column>
        </DropColumn>
        <DropColumn targetState="failed">
        <Column id="failed" count={columns.failed.length}>
          {columns.failed.length === 0 ? <ColumnEmpty /> : columns.failed.map((item) => (
            canManage ? <DragCard key={item.delivery.orderId} canFail forms={moveForms(item.delivery.orderId)} fromState="failed" orderId={item.delivery.orderId}><DeliveryCard item={item} timeZone={timeZone} showCourierDetail={false}>
              {item.delivery.failedReason !== null && <p className="w-full break-words text-[12px] text-text-muted">Motivo: {item.delivery.failedReason}</p>}
              <MoveControls item={item} />
              {courierList.length > 0 && item.delivery.attemptCount < 2 && <details><summary>Reasignar repartidor</summary><AssignForm assignAction={assignDeliveryAction} couriers={courierList} orderId={item.delivery.orderId} expectedVersion={item.delivery.version} /></details>}
            </DeliveryCard></DragCard> : <DeliveryCard key={item.delivery.orderId} item={item} timeZone={timeZone} showCourierDetail={isCourier}>
              {item.delivery.failedReason !== null && <p className="w-full break-words text-[12px] text-text-muted">Motivo: {item.delivery.failedReason}</p>}
              <p className="text-[12px] text-text-muted">Sin acciones.</p>
            </DeliveryCard>
          ))}
        </Column>
        </DropColumn>
      </div>
    </>,
  );
}

function Column({ children, count, id }: { readonly children: ReactNode; readonly count: number; readonly id: keyof typeof DELIVERY_COLUMN_LABELS }): ReactNode {
  return (
    <section aria-labelledby={`col-${id}`} className="grid min-w-0 content-start gap-2 rounded-xl border border-border bg-bg p-3">
      <h2 id={`col-${id}`} className="flex items-center justify-between gap-2 px-1 font-heading text-[14px] font-semibold text-text">
        {DELIVERY_COLUMN_LABELS[id]}
        <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-surface px-2 text-[11px] font-semibold tabular-nums text-text-muted">{count}</span>
      </h2>
      {children}
    </section>
  );
}

function ColumnEmpty(): ReactNode {
  return <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-[13px] text-text-muted">Nada por aquí.</p>;
}

function DeliveryCard({ children, item, timeZone, showCourierDetail }: { readonly children: ReactNode; readonly item: BranchDeliveryItemV1; readonly timeZone: string; readonly showCourierDetail: boolean }): ReactNode {
  const promise = item.promiseEnd ?? item.promiseStart;
  const intent = item.paymentIntent;
  const contact = splitCustomerContact(item.customerLabel);
  const badge = DELIVERY_STATE_BADGES[item.delivery.state];
  const courier = item.courierLabel ?? "Repartidor";
  const payment = item.orderStatus === "paid" ? "Ya pagada" : intent === null ? "Sin definir" : intentText(intent.method, intent.tenderedAmountMinor, item.currency);
  return (
    <article className="grid min-w-0 gap-2 rounded-lg border border-border bg-surface p-3 text-[13px] shadow-[0_2px_8px_oklch(20%_0.02_250_/_0.04)]">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="break-words font-semibold text-text">{contact.name}</p>
          {contact.phone !== null && <p className="text-[12px] tabular-nums text-text-muted"><span>Tel. </span>{contact.phone}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {badge !== undefined && <span className={`${badgeBase} ${badge.tone}`}>{badge.label}</span>}
          {item.delivery.courierUserId !== null && <span title={courier} aria-label={`Repartidor ${courier}`} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent text-[11px] font-bold text-white">{courierInitials(courier)}</span>}
        </div>
      </div>
      <p className="flex items-center gap-1.5 text-[12px] text-text-muted"><ClockIcon />{promise === null ? "Sin hora prometida" : `Prometida ${formatOrderWorkTime(promise, timeZone)}`}</p>
      <p className="flex items-start gap-1.5 text-[12px] text-text-muted"><MapPinIcon /><span className="min-w-0 break-words">{item.addressLabel ?? "—"}</span></p>
      {item.deliveryInstructions !== null && <p className="break-words text-[12px] text-text-muted">Indicaciones: {item.deliveryInstructions}</p>}
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-[12px]">
        <p className="min-w-0 text-text-muted"><span className="font-semibold text-text">Pagará con:</span> {payment}</p>
        <p className="shrink-0 font-semibold tabular-nums text-text">{formatMinorUnits(item.totalMinor, item.currency)}</p>
      </div>
      {showCourierDetail && <CourierOrderDetail orderId={item.delivery.orderId} />}
      {children !== null && <div className="flex flex-wrap items-center gap-1.5">{children}</div>}
    </article>
  );
}

function intentText(method: "cash" | "card_manual" | "transfer", tenderedMinor: number | null, currency: string): string {
  return method === "cash" && tenderedMinor !== null && tenderedMinor > 0
    ? `${paymentMethodLabel(method)} · Recibe ${formatMinorUnits(tenderedMinor, currency)}`
    : paymentMethodLabel(method);
}

function MoreMenu({ children, label = "Más acciones" }: { readonly children: ReactNode; readonly label?: string }): ReactNode {
  return (
    <details className="relative">
      <summary aria-label={label} title={label} className={iconButton}><MoreIcon /></summary>
      <div className="absolute right-0 top-full z-30 mt-1 grid min-w-44 gap-0.5 rounded-lg border border-border bg-surface p-1 shadow-lg">{children}</div>
    </details>
  );
}

function TransitionButton({ action, idle, item, pending }: {
  readonly action: (formData: FormData) => Promise<void>;
  readonly idle: string;
  readonly item: BranchDeliveryItemV1;
  readonly pending: string;
}): ReactNode {
  return (
    <form id={`${action === dispatchDeliveryAction ? "dispatch" : "complete"}-${item.delivery.orderId}`} action={action}>
      <AuditFields />
      <input type="hidden" name="orderId" value={item.delivery.orderId} />
      <input type="hidden" name="expectedVersion" value={item.delivery.version} />
      <DeliverySubmitButton idle={idle} pending={pending} />
    </form>
  );
}

function moveForms(orderId: string): Readonly<Record<string, string>> {
  return {
    assigned: `move-assigned-${orderId}`,
    delivered: `move-delivered-${orderId}`,
    en_route: `move-en_route-${orderId}`,
  };
}

function MoveControls({ item }: { readonly item: BranchDeliveryItemV1 }): ReactNode {
  return <>{moveTargetsForState(item.delivery.state).map((target) => target === "failed"
    ? <Link key={target} href={`/app/deliveries?fail=${item.delivery.orderId}`} className={moveLink}>{DELIVERY_MOVE_TARGET_LABELS[target]}</Link>
    : <MoveButton key={target} item={item} target={target} />)}</>;
}

function MoveButton({ item, target }: { readonly item: BranchDeliveryItemV1; readonly target: DeliveryMoveTargetV1 }): ReactNode {
  return (
    <form id={`move-${target}-${item.delivery.orderId}`} action={moveDeliveryAction}>
      <AuditFields />
      <input type="hidden" name="orderId" value={item.delivery.orderId} />
      <input type="hidden" name="expectedVersion" value={item.delivery.version} />
      <input type="hidden" name="targetState" value={target} />
      <DeliverySubmitButton idle={DELIVERY_MOVE_TARGET_LABELS[target]} pending="Guardando…" tone="secondary" />
    </form>
  );
}

function FailLink({ orderId }: { readonly orderId: string }): ReactNode {
  return <Link href={`/app/deliveries?fail=${orderId}`} className={menuItem}>No se pudo</Link>;
}

function FailSheet({ action, orderId, expectedVersion, customerLabel }: { readonly action: (formData: FormData) => Promise<void>; readonly orderId: string; readonly expectedVersion: number; readonly customerLabel: string | null }): ReactNode {
  return (
    <section aria-labelledby="fail-title" className="grid gap-3 rounded-xl border border-[oklch(85%_0.06_25)] bg-surface p-4">
      <h2 id="fail-title" className="font-heading text-[17px] font-semibold">No se pudo entregar · {item.customerLabel ?? "—"}</h2>
      <form action={action} className="grid gap-3">
        <AuditFields />
        <input type="hidden" name="targetState" value="failed" />
        <input type="hidden" name="orderId" value={orderId} />
        <input type="hidden" name="expectedVersion" value={expectedVersion} />
        <Field id="delivery-action-reason" className="grid gap-1.5 text-[12px] font-semibold" hint="Por qué se registra esta acción sobre la entrega (no entregada, cliente ausente, etc.). Queda en la auditoría." label="Motivo"><textarea id="delivery-action-reason" required name="reason" maxLength={300} rows={3} className="min-h-24 rounded-lg border border-border bg-surface px-3 py-2 text-sm font-normal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" /></Field>
        <div className="flex flex-wrap gap-2">
          <DeliverySubmitButton idle="Marcar como no entregada" pending="Guardando…" tone="danger" />
          <Link href="/app/deliveries" className={secondaryLink}>Cancelar</Link>
        </div>
      </form>
    </section>
  );
}

async function SettleSheet({ item, params, scope, session }: {
  readonly item: BranchDeliveryItemV1;
  readonly params: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly scope: BranchScope;
  readonly session: {
    readonly accessToken: string;
    readonly apiBaseUrl: string;
    readonly deviceId: string | undefined;
    readonly registerId: string | undefined;
    readonly sessionId: string | undefined;
  };
}): Promise<ReactNode> {
  const orderId = item.delivery.orderId;
  const prepaid = item.orderStatus === "paid";
  const caja = settlesInCaja(item);
  const heading = <h2 id="settle-title" className="font-heading text-[17px] font-semibold">Liquidar · {item.customerLabel ?? "—"}</h2>;
  if (caja) {
    return (
      <section aria-labelledby="settle-title" className="grid gap-3 rounded-xl border border-border bg-surface p-4">
        {heading}
        <p className="text-[14px]">Esta entrega se paga con {paymentMethodLabel(item.paymentIntent?.method ?? "card_manual").toLowerCase()}. Cóbrala en Caja.</p>
        <div className="flex flex-wrap gap-2">
          <Link href={`/app/caja?orderId=${orderId}`} className={primaryLink}>Cobrar en Caja</Link>
          <Link href="/app/deliveries" className={secondaryLink}>Cerrar</Link>
        </div>
      </section>
    );
  }
  const report = session.registerId !== undefined && session.deviceId !== undefined && session.sessionId !== undefined
    ? await getCashRegisterReport(session.accessToken, session.apiBaseUrl, {
      cashRegisterSessionId: session.sessionId, deviceId: session.deviceId, registerId: session.registerId, schemaVersion: 1, scope,
    })
    : undefined;
  const registerOpen = report?.status === "ok" && report.value.register.status === "open";
  if (!registerOpen) {
    return (
      <section aria-labelledby="settle-title" className="grid gap-3 rounded-xl border border-border bg-surface p-4">
        {heading}
        <p className="text-[14px]">Abre la caja en este dispositivo para liquidar en efectivo.</p>
        <div className="flex flex-wrap gap-2">
          <Link href="/app/caja" className={primaryLink}>Ir a Caja</Link>
          <Link href="/app/deliveries" className={secondaryLink}>Cerrar</Link>
        </div>
      </section>
    );
  }
  const tenderedParam = minorParam(params.tendered);
  const tipParam = minorParam(params.tip);
  const tenderedMinor = prepaid ? null : (tenderedParam ?? prefillTenderedMinor(item));
  const tipMinor = prepaid ? 0 : (tipParam ?? prefillTipMinor(item));
  let quote: CashPaymentQuoteV1 | undefined;
  if (!prepaid && item.remainingMinor > 0 && session.sessionId !== undefined) {
    const base = {
      amountMinor: item.remainingMinor, cashRegisterSessionId: session.sessionId, method: "cash", orderId,
      schemaVersion: 1, scope, tipMinor,
    };
    quote = await quoteCashPayment(session.accessToken, session.apiBaseUrl, { ...base, tenderedAmountMinor: tenderedMinor });
    if (quote === undefined && tenderedMinor !== null) {
      quote = await quoteCashPayment(session.accessToken, session.apiBaseUrl, { ...base, tenderedAmountMinor: null });
    }
  }
  const effectiveTendered = quote?.tenderedAmountMinor ?? null;
  const quickAmounts = prepaid ? [] : suggestTenderAmounts(item.remainingMinor, item.currency);
  const audit = newAudit();
  return (
    <section aria-labelledby="settle-title" className="grid gap-4 rounded-xl border border-border bg-surface p-4 shadow-[0_8px_30px_oklch(20%_0.02_250_/_0.05)]">
      {heading}
      <div className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-bg p-3 sm:grid-cols-3">
        <Metric label="Total" value={formatMinorUnits(item.totalMinor, item.currency)} />
        <Metric label="Saldo a cobrar" value={formatMinorUnits(item.remainingMinor, item.currency)} emphasis />
        <Metric label="Cambio" value={prepaid ? "—" : quote?.changeMinor === null || quote === undefined ? "Exacto" : formatMinorUnits(quote.changeMinor, item.currency)} />
      </div>
      {prepaid ? (
        <p className="text-[14px]">La orden ya está pagada. Al liquidar sólo se cierra la entrega; no se cobra nada.</p>
      ) : (
        <div className="grid gap-2">
          <p className="text-[12px] font-semibold text-text-muted">Recibido rápido</p>
          <div className="flex flex-wrap gap-2">
            {quickAmounts.map((amount, index) => (
              <Link key={amount} href={`/app/deliveries?settle=${orderId}&tendered=${amount}&tip=${tipMinor}`}
                aria-current={effectiveTendered === amount ? "true" : undefined}
                className={`inline-flex min-h-11 items-center rounded-lg border px-3 text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:min-h-9 ${effectiveTendered === amount ? "border-accent bg-accent text-white" : "border-border bg-surface"}`}>
                {index === 0 ? "Exacto" : formatMinorUnits(amount, item.currency)}
              </Link>
            ))}
          </div>
        </div>
      )}
      <form action={settleDeliveryAction} className="grid gap-3 sm:grid-cols-2">
        <input type="hidden" name="eventId" value={audit.eventId} />
        <input type="hidden" name="idempotencyKey" value={audit.idempotencyKey} />
        <input type="hidden" name="occurredAt" value={audit.occurredAt} />
        <input type="hidden" name="paymentId" value={randomUUID()} />
        <input type="hidden" name="orderId" value={orderId} />
        <input type="hidden" name="expectedVersion" value={item.delivery.version} />
        {!prepaid && (
          <>
            <MoneyField label="Recibido (vacío = exacto)" name="tenderedPesos" required={false} currency={item.currency}
              defaultValue={tenderedMinor === null ? "" : formatMinorForMoneyInput(tenderedMinor, item.currency) ?? ""} />
            <MoneyField label="Propina" name="tipPesos" required={false} currency={item.currency}
              defaultValue={formatMinorForMoneyInput(tipMinor, item.currency) ?? "0"} />
          </>
        )}
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <DeliverySubmitButton idle="Liquidar" pending="Guardando…" />
          <Link href="/app/deliveries" className={secondaryLink}>Cancelar</Link>
        </div>
      </form>
    </section>
  );
}

function MoneyField({ currency, defaultValue, label, name, required }: {
  readonly currency: string;
  readonly defaultValue: string;
  readonly label: string;
  readonly name: string;
  readonly required: boolean;
}): ReactNode {
  return (
    <Field id={`delivery-${name}`} className="grid gap-1.5 text-[12px] font-semibold" hint={name === "tipPesos" ? "Propina que deja el cliente al repartidor; se registra aparte del total." : "Efectivo que entrega el cliente. Si lo dejas vacío se toma el pago exacto y no hay cambio."} label={label}><input id={`delivery-${name}`} name={name} type="text" inputMode="decimal" required={required} defaultValue={defaultValue}
        pattern="[0-9]*([.,][0-9]+)?" aria-label={`${label} en ${currency}`}
        className="min-h-11 min-w-0 w-full max-w-[12rem] rounded-lg border border-border bg-surface px-3 py-2 text-sm font-normal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:min-h-9" /></Field>
  );
}

function Metric({ emphasis = false, label, value }: { readonly emphasis?: boolean; readonly label: string; readonly value: string }): ReactNode {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">{label}</p>
      <p className={`break-words font-heading ${emphasis ? "text-[20px] font-bold" : "text-[16px] font-semibold"}`}>{value}</p>
    </div>
  );
}

function Empty({ action, body, title }: { readonly action?: ReactNode; readonly body: string; readonly title: string }): ReactNode {
  return (
    <section className="grid gap-2 rounded-xl border border-border bg-surface p-5">
      <h2 className="font-heading text-[17px] font-semibold">{title}</h2>
      <p className="text-[13px] text-text-muted">{body}</p>
      {action}
    </section>
  );
}

function AuditFields(): ReactNode {
  const audit = newAudit();
  return (
    <>
      <input type="hidden" name="eventId" value={audit.eventId} />
      <input type="hidden" name="idempotencyKey" value={audit.idempotencyKey} />
      <input type="hidden" name="occurredAt" value={audit.occurredAt} />
    </>
  );
}

function newAudit() {
  return Object.freeze({ eventId: randomUUID(), idempotencyKey: randomUUID(), occurredAt: new Date().toISOString() });
}

function changeText(params: Readonly<Record<string, string | readonly string[] | undefined>>): string {
  const change = minorParam(params.change);
  const currency = scalar(params.currency);
  return change !== undefined && currency !== undefined && /^[A-Z]{3}$/u.test(currency)
    ? ` Cambio: ${formatMinorUnits(change, currency)}.` : "";
}

function minorParam(value: string | readonly string[] | undefined): number | undefined {
  return typeof value === "string" && /^\d{1,12}$/u.test(value) ? Number(value) : undefined;
}

function scalar(value: string | readonly string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function validUuid(value: string | undefined): string | undefined {
  return value !== undefined && UUID_PATTERN.test(value) ? value.toLowerCase() : undefined;
}
