import Link from "next/link";
import { randomUUID } from "node:crypto";

import type { ReactNode } from "react";

import type {
  CheckoutOrderSummaryV1,
  OrderDetailV1,
  PaymentCollectionSummaryV1,
} from "@super-restaurant/shared-types";

import { OrderItemExtras } from "../../../components/order-item-extras";
import {
  channelLabel, formatMinorUnits, formatOrderWorkTime, requestBranchOrderWorkTray,
} from "../../../lib/branch-order-work-tray";
import { getCheckoutOrder, type FinancialApiResult } from "../../../lib/finance";
import { tableLabel } from "../../../lib/orders-view";
import { uiButton } from "../../../lib/ui-classes";
import { orderDetailAction, tableNamesAction } from "../orders/actions";
import { openCashRegisterAction } from "./actions";
import { CajaAccountTrail } from "./caja-account-trail";
import { paymentMethodLabel, parseReceiptQuery } from "./caja-helpers";
import {
  AuditFields, CajaHeader, EmptyState, ErrorBanner, KNOWN_ERRORS, KNOWN_STATUSES, MoneyField, SuccessBanner,
  loadCajaContext, newAudit, scalar, shortId, validUuid, type SearchParams,
} from "./caja-shared";
import { COBRAR_PATH, CORTE_PATH, cobrarHref, cobrarView, registerState } from "./caja-view";
import { PayableOrders } from "./payable-orders";
import { PaymentPanel } from "./payment-panel";
import { ReceiptPrintButton } from "./receipt-print-button";
import { CASH_RECEIPT_COOKIE, decodeReceiptCookie } from "./receipt";
import { CashierSubmitButton } from "./submit-button";

export const dynamic = "force-dynamic";

const PANEL = "min-w-0 rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-5";

function ReceiptIcon(): ReactNode {
  return <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 2h12v20l-3-2-3 2-3-2-3 2V2Z" /><path d="M9 7h6M9 11h6M9 15h4" /></svg>;
}

function ArrowLeftIcon(): ReactNode {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5M11 6l-6 6 6 6" /></svg>;
}

function orderStatusLabel(status: string): string {
  return ({ draft: "Borrador", open: "Abierta", partially_paid: "Pago parcial", paid: "Pagada", closed: "Cerrada", cancelled: "Cancelada" } as Record<string, string>)[status] ?? status;
}

function orderStatusTone(status: string): string {
  if (status === "partially_paid") return "bg-[oklch(94%_0.06_85)] text-[oklch(42%_0.11_70)]";
  if (status === "open" || status === "paid") return "bg-success-bg text-success";
  return "bg-bg text-text-muted";
}

export default async function CollectPaymentPage({ searchParams }: { readonly searchParams: SearchParams }): Promise<ReactNode> {
  const context = await loadCajaContext(searchParams);
  const { accessToken, canOperate, cookieStore, deviceId, env, membership, params, registerId, report, scope, userId } = context;
  const error = scalar(params.cashError);
  const status = scalar(params.cashStatus);
  const orderId = validUuid(scalar(params.orderId));
  const register = registerState(report);
  const receiptQuery = parseReceiptQuery(params);
  const view = cobrarView({ canOperate, register, orderId, hasReceipt: receiptQuery !== null });
  const openReport = report?.status === "ok" && report.value.register.status === "open" ? report.value : undefined;

  const tableNamesList = await tableNamesAction();
  const tableNamesRecord: Record<string, string> = Object.fromEntries(
    (tableNamesList ?? []).map((t) => [t.tableId, t.name]),
  );
  const tableNamesMap = new Map(Object.entries(tableNamesRecord));

  const decoded = receiptQuery === null || env.receiptCookieSecret === undefined ? undefined
    : decodeReceiptCookie(cookieStore.get(CASH_RECEIPT_COOKIE)?.value, userId, env.receiptCookieSecret);
  const receipt = decoded !== undefined && receiptQuery !== null
    && decoded.paymentId === receiptQuery.paymentId && decoded.orderId === receiptQuery.orderId
    && decoded.scope.restaurantId === scope.restaurantId && decoded.scope.branchId === scope.branchId
    ? decoded : undefined;
  const receiptUnavailable = receiptQuery !== null && receipt === undefined;
  const detailOrderId = view !== "order" ? undefined : receipt !== undefined ? receipt.orderId : orderId;
  const detailResult = detailOrderId === undefined ? undefined : await orderDetailAction(detailOrderId);
  const detail = detailResult?.ok && detailResult.value.scope.restaurantId === scope.restaurantId
    && detailResult.value.scope.branchId === scope.branchId ? detailResult.value : undefined;
  const checkout = view === "order" && receiptQuery === null && openReport !== undefined && orderId !== undefined && deviceId !== undefined && registerId !== undefined
    ? await getCheckoutOrder(accessToken, env.apiBaseUrl, {
      cashRegisterSessionId: openReport.register.cashRegisterSessionId,
      deviceId,
      orderId,
      registerId,
      schemaVersion: 1,
      scope,
    })
    : undefined;
  const tray = view === "list" ? await requestBranchOrderWorkTray(accessToken, env.apiBaseUrl, scope, null, 25) : undefined;
  const printHeader = { restaurantName: membership.restaurantName, branchName: membership.branchName };

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4 px-4 pb-4 pt-1 sm:px-5 sm:pb-5 sm:pt-1 lg:px-8 lg:pb-8 lg:pt-2">
      <CajaHeader
        active="cobrar"
        membership={membership}
        registerStatus={register === "open" || register === "closed" ? register : "none"}
        openedAt={openReport?.register.openedAt}
      />
      {error !== undefined && KNOWN_ERRORS.has(error) && <ErrorBanner code={error} />}
      {status !== undefined && KNOWN_STATUSES.has(status) && <SuccessBanner code={status} />}
      {view === "no_permission" ? (
        <EmptyState title="Sin permiso de caja" body="Tu rol actual no permite abrir, cobrar o cerrar una caja en esta sucursal." />
      ) : view === "unavailable" ? (
        <EmptyState
          title="No se pudo recuperar la caja"
          body="El estado autoritativo no está disponible. No se realizó ningún cobro ni cierre."
          action={<Link href={COBRAR_PATH} className={uiButton("primary", "inline-flex items-center px-3 text-xs lg:min-h-8")}>Reintentar</Link>}
        />
      ) : view === "open_register" ? (
        <OpenRegisterPanel closed={register === "closed"} />
      ) : view === "list" ? (
        <PayableOrders scope={scope} initial={tray} selectedOrderId={undefined} tableNames={tableNamesRecord} />
      ) : (
        <OrderView
          checkout={checkout}
          detail={detail}
          header={printHeader}
          orderId={orderId}
          receipt={receipt}
          receiptUnavailable={receiptUnavailable}
          tableNames={tableNamesMap}
        />
      )}
    </div>
  );
}

function OpenRegisterPanel({ closed }: { readonly closed: boolean }): ReactNode {
  const audit = newAudit();
  return (
    <section className="mx-auto grid w-full max-w-lg gap-3 rounded-xl border border-border bg-surface p-4">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-accent">Inicio de turno</p>
        <h2 className="mt-0.5 font-heading text-[17px] font-semibold">Abre la caja para cobrar</h2>
        <p className="mt-1.5 text-[13px] leading-relaxed text-text-muted">
          {closed ? "La caja anterior está cerrada; su corte sigue disponible en Corte de caja. " : ""}Cuenta el fondo con el que inicia el turno.
        </p>
      </div>
      <form action={openCashRegisterAction} className="grid gap-3">
        <AuditFields audit={audit} />
        <input type="hidden" name="cashRegisterSessionId" value={randomUUID()} />
        <input type="hidden" name="shiftId" value={randomUUID()} />
        <MoneyField hint="Efectivo con el que abres la caja (cambio inicial). Cuéntalo físicamente antes de empezar a cobrar." label="Fondo inicial" name="openingFloatPesos" defaultValue="0" />
        <CashierSubmitButton idle="Abrir caja" pending="Guardando apertura…" />
      </form>
      {closed && <Link href={CORTE_PATH} className={uiButton("secondary", "inline-flex items-center justify-center px-3 text-xs lg:min-h-8")}>Ver el corte anterior</Link>}
    </section>
  );
}

function orderHeadline(detail: OrderDetailV1, tableNames: ReadonlyMap<string, string>): string {
  if (detail.channel === "table") return tableLabel(detail.tableId, tableNames, detail.accountLabel);
  if (detail.accountLabel !== null && detail.accountLabel.trim().length > 0) return `${channelLabel(detail.channel)} · ${detail.accountLabel.trim()}`;
  if (detail.shortFolio !== null) return `Orden ${detail.shortFolio}`;
  return channelLabel(detail.channel);
}

function OrderView({
  checkout,
  detail,
  header,
  orderId,
  receipt,
  receiptUnavailable,
  tableNames,
}: {
  readonly checkout: FinancialApiResult<CheckoutOrderSummaryV1> | undefined;
  readonly detail: OrderDetailV1 | undefined;
  readonly header: { readonly restaurantName: string; readonly branchName: string };
  readonly orderId: string | undefined;
  readonly receipt: PaymentCollectionSummaryV1 | undefined;
  readonly receiptUnavailable: boolean;
  readonly tableNames: ReadonlyMap<string, string>;
}): ReactNode {
  const accountHeadline = detail === undefined ? undefined : orderHeadline(detail, tableNames);
  const trailOrderId = orderId ?? detail?.orderId;
  return (
    <>
      <CajaAccountTrail label={accountHeadline === undefined ? undefined : `cuenta ${accountHeadline}`}
        href={trailOrderId === undefined ? undefined : cobrarHref(trailOrderId)} />
      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,0.85fr)_minmax(0,1.35fr)]">
        <OrderSummary detail={detail} checkout={checkout?.status === "ok" ? checkout.value : undefined} tableNames={tableNames} />
        <section className={`self-start ${PANEL}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h2 className="font-heading text-xl font-bold text-text sm:text-2xl">Cobrar cuenta</h2>
          </div>
          {receipt !== undefined ? <ReceiptCard receipt={receipt} order={detail} header={header} /> : receiptUnavailable ? (
            <div id="cobrar" role="status" className="mt-3 grid gap-3 rounded-lg bg-bg p-4 text-[13px]">
              <h3 className="font-heading text-[16px] font-semibold">Recibo no disponible</h3>
              <p className="text-text-muted">Si acabas de cobrar, el pago quedó registrado; consulta el corte de caja para confirmarlo.</p>
              <Link href={CORTE_PATH} className={uiButton("secondary", "inline-flex items-center justify-center px-3 text-xs lg:min-h-8")}>Ver corte de caja</Link>
              <BackLinks />
            </div>
          ) : orderId === undefined || checkout?.status !== "ok" ? (
            <div role="alert" className="mt-3 grid gap-3 rounded-lg border border-border bg-error-bg p-4 text-[13px] text-error">
              <p>No se pudo cargar esa cuenta. Elige otra orden o actualiza; no se registró ningún pago.</p>
              <BackLinks />
            </div>
          ) : checkout.value.orderTotalMinor <= 0 ? (
            <div role="alert" className="mt-3 grid gap-3 rounded-lg border border-border bg-error-bg p-4 text-[13px] text-error">
              <p>Esta cuenta no tiene total. Agrega productos o envía la cuenta antes de cobrar; no se registró ningún pago.</p>
              <BackLinks />
            </div>
          ) : (
            <>
              <div className="mt-4">
                <PaymentPanel
                  key={`${checkout.value.orderId}:${checkout.value.orderVersion}`}
                  checkout={checkout.value}
                  audit={{ ...newAudit(), paymentId: randomUUID() }}
                  payments={detail?.payments}
                  timeZone={detail?.timeZone}
                />
              </div>
            </>
          )}
        </section>
      </div>
    </>
  );
}

function BackLinks(): ReactNode {
  return (
    <div className="flex flex-wrap gap-2">
      <Link href="/app/orders" className={uiButton("secondary", "inline-flex items-center justify-center px-3 text-xs lg:min-h-8")}>Volver a órdenes</Link>
      <Link href={COBRAR_PATH} className={uiButton("secondary", "inline-flex items-center justify-center px-3 text-xs lg:min-h-8")}>Cobrar otra cuenta</Link>
    </div>
  );
}

function OrderSummary({
  checkout,
  detail,
  tableNames,
}: {
  readonly checkout: CheckoutOrderSummaryV1 | undefined;
  readonly detail: OrderDetailV1 | undefined;
  readonly tableNames: ReadonlyMap<string, string>;
}): ReactNode {
  const currency = detail?.currency ?? checkout?.currency;
  const headline = detail === undefined ? "Resumen de la orden" : orderHeadline(detail, tableNames);

  const orderTotalMinor = checkout?.orderTotalMinor ?? detail?.totals.totalMinor ?? 0;
  const activeItems = detail?.items.filter((item) => item.status !== "cancelled") ?? [];

  const status = detail?.status;
  return (
    <section className={`self-start ${PANEL}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-2 text-[oklch(38%_0.08_205)]">
          <ReceiptIcon />
          <h2 className="font-heading text-lg font-bold text-text">Cuenta</h2>
        </div>
        <Link href="/app/orders" className="link-text inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-text transition-colors hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
          <ArrowLeftIcon />Volver a órdenes
        </Link>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 break-words font-heading text-xl font-bold text-text">{headline}</h3>
        {status !== undefined && <span className={`inline-flex h-7 items-center whitespace-nowrap rounded-full px-2.5 text-xs font-semibold ${orderStatusTone(status)}`}>{orderStatusLabel(status)}</span>}
      </div>
      {detail !== undefined && (
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-text-muted">
          {detail.createdAt !== null && <span>{formatOrderWorkTime(detail.createdAt, detail.timeZone)}</span>}
          <span aria-hidden="true" className="h-3 w-px bg-border" />
          <span className="font-mono text-xs sm:text-sm">Folio {detail.shortFolio ?? shortId(detail.orderId)}</span>
        </p>
      )}

      {detail === undefined || currency === undefined ? (
        <p className="mt-4 rounded-xl bg-bg px-4 py-4 text-sm text-text-muted">El detalle de la orden no está disponible. El cobro usa el saldo que calcula el servidor.</p>
      ) : activeItems.length > 0 ? (
        <div className="mt-4 overflow-hidden rounded-xl border border-border/70">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 bg-[oklch(96%_0.008_240)] px-4 py-2.5 text-xs font-semibold text-text">
            <span>Producto</span><span>Importe</span>
          </div>
          <ul className="divide-y divide-border/60">
            {activeItems.map((item) => (
              <li key={item.orderItemId} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 px-4 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="break-words text-text">{item.quantity} × {item.name}{item.variantName === null || item.variantName === undefined ? "" : ` · ${item.variantName}`}</p>
                  <OrderItemExtras item={item} />
                </div>
                <span className="shrink-0 font-semibold tabular-nums text-text">{formatMinorUnits(item.lineTotalMinor, currency)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : <p className="mt-4 rounded-xl bg-bg px-4 py-4 text-sm text-text-muted">Esta cuenta aún no tiene productos.</p>}

      {currency !== undefined && (orderTotalMinor > 0 || activeItems.length > 0) && (
        <div className="mt-4 flex items-baseline justify-between gap-3 border-t border-border pt-4 font-heading text-lg font-bold text-text">
          <span>Total de la cuenta</span>
          <span className="tabular-nums">{formatMinorUnits(orderTotalMinor, currency)}</span>
        </div>
      )}
    </section>
  );
}

function ReceiptCard({ receipt, order, header }: { readonly receipt: PaymentCollectionSummaryV1; readonly order: OrderDetailV1 | undefined; readonly header: { readonly restaurantName: string; readonly branchName: string } }): ReactNode {
  return (
    <div id="cobrar" role="status" className="mt-3 grid gap-3 rounded-xl border border-border bg-success-bg p-4">
      <h3 className="font-heading text-[16px] font-semibold">Cobro registrado</h3>
      <p className="text-[13px]">
        {paymentMethodLabel(receipt)} · Cobrado {formatMinorUnits(receipt.amountMinor, receipt.currency)}
        {receipt.tenderedAmountMinor !== null && <> · Recibido {formatMinorUnits(receipt.tenderedAmountMinor, receipt.currency)}</>}
        {" "}· Cambio {formatMinorUnits(receipt.changeMinor ?? 0, receipt.currency)} · Propina {formatMinorUnits(receipt.tipMinor, receipt.currency)}
      </p>
      <p className="font-heading text-[16px] font-semibold">
        {receipt.remainingBalanceMinor > 0 ? `Saldo restante ${formatMinorUnits(receipt.remainingBalanceMinor, receipt.currency)}` : "Cuenta pagada por completo"}
      </p>
      {receipt.remainingBalanceMinor > 0 && <Link href={cobrarHref(receipt.orderId)} className={uiButton("primary", "inline-flex items-center justify-center px-3 text-xs lg:min-h-8")}>Seguir cobrando esta cuenta</Link>}
      {order !== undefined && <ReceiptPrintButton order={order} payment={receipt} header={header} />}
      <BackLinks />
    </div>
  );
}
