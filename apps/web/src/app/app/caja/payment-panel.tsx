"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import type { CashPaymentQuoteV1, CheckoutOrderSummaryV1, OrderPaymentV1 } from "@super-restaurant/shared-types";
import { Field, FieldHint } from "../../../components/field-hint";
import { formatMinorUnits, formatOrderWorkTime } from "../../../lib/branch-order-work-tray";
import { formatMinorForMoneyInput, parseMoneyInputToMinor } from "../../../lib/capture-payment";
import { orderDetailAction } from "../orders/actions";
import { collectPaymentAction, quotePaymentAction } from "./actions";
import {
  buildReceiptHref,
  canCollectPayment,
  paymentAmountBounds,
  paymentMethodLabel,
  quickCashAmounts,
  requiredCashTenderMinor,
} from "./caja-helpers";
import { COBRAR_PATH } from "./caja-view";

const inputBase = "min-h-11 w-full min-w-0 rounded-xl border border-border px-4 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:min-h-11";
const moneyInputEditable = `${inputBase} bg-surface text-text tabular-nums`;
const textInput = `${inputBase} max-w-xs bg-surface text-text`;
const segmentBase = "inline-flex min-h-14 items-center justify-center gap-2 rounded-xl border px-3 text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50";
const segmentSelected = `${segmentBase} border-[oklch(36%_0.075_205)] bg-[oklch(38%_0.08_205)] text-white hover:bg-[oklch(33%_0.08_205)]`;
const segmentIdle = `${segmentBase} border-border bg-surface text-text hover:bg-bg`;
const primaryAction = "inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-xl border border-[oklch(36%_0.075_205)] bg-[oklch(38%_0.08_205)] px-4 text-base font-bold text-white transition-colors hover:bg-[oklch(33%_0.08_205)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50";

function WalletIcon(): ReactNode {
  return <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18a2 2 0 0 1 2 2v2" /><path d="M4 7.5V18a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1v-9H6.5A2.5 2.5 0 0 1 4 7.5Z" /><path d="M16 14h2" /></svg>;
}

function SplitIcon(): ReactNode {
  return <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M7 17 17 7M9 7h8v8" /><path d="M17 17 7 7M15 7H7v8" /></svg>;
}

function CashIcon(): ReactNode {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /><path d="M6 10v4M18 10v4" /></svg>;
}

function CardIcon(): ReactNode {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M2 10h20M6 15h4" /></svg>;
}

function TransferIcon(): ReactNode {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4" /></svg>;
}

function CheckCircleIcon(): ReactNode {
  return <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></svg>;
}

export function PaymentPanel({
  checkout,
  audit,
  payments,
  timeZone,
}: {
  readonly checkout: CheckoutOrderSummaryV1;
  readonly audit: { readonly eventId: string; readonly idempotencyKey: string; readonly occurredAt: string; readonly paymentId: string };
  readonly payments?: readonly OrderPaymentV1[] | undefined;
  readonly timeZone?: string | undefined;
}) {
  const router = useRouter();
  const [splitMode, setSplitMode] = useState<"full" | "split">("full");
  const [method, setMethod] = useState<"cash" | "card_manual" | "transfer">("cash");
  const [transferReference, setTransferReference] = useState("");
  // The amount seeds from the server balance at mount. page.tsx remounts this panel via
  // key={orderId:orderVersion}, so a changed balance resyncs it; "Pagar total" relies on that.
  const [amountPesos, setAmountPesos] = useState(() => formatMinorForMoneyInput(checkout.remainingBalanceMinor, checkout.currency) ?? "");
  const [receivedPesos, setReceivedPesos] = useState("");
  const [tipPesos, setTipPesos] = useState("");
  const [terminalId, setTerminalId] = useState("");
  const [reference, setReference] = useState("");
  const [quote, setQuote] = useState<CashPaymentQuoteV1 | null>(null);
  const [quoteError, setQuoteError] = useState("");
  const [missingCashMinor, setMissingCashMinor] = useState<number | null>(null);
  const [serverRejected, setServerRejected] = useState(false);
  const [collectError, setCollectError] = useState("");
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);
  const amountMinor = parseMoneyInputToMinor(amountPesos, checkout.currency);
  const validAmount = paymentAmountBounds(checkout.remainingBalanceMinor, amountMinor);
  const receivedMinor = parseMoneyInputToMinor(receivedPesos, checkout.currency);
  const tipMinor = tipPesos.trim() === "" ? 0 : parseMoneyInputToMinor(tipPesos, checkout.currency);
  const requiredCashMinor = !validAmount || tipMinor === null ? null : requiredCashTenderMinor(amountMinor, tipMinor);
  useEffect(() => {
    const request = ++latest.current;
    setQuote(null);
    setQuoteError("");
    setMissingCashMinor(null);
    setServerRejected(false);
    if (!validAmount || tipMinor === null || (method === "cash" && (receivedMinor === null || receivedMinor <= 0))) return;
    const timer = setTimeout(() => {
      void quotePaymentAction({
        cashRegisterSessionId: checkout.cashRegisterSessionId,
        orderId: checkout.orderId,
        amountPesos,
        receivedPesos,
        tipPesos,
        method,
      }).then((result) => {
        if (request !== latest.current) return;
        if (result.status === "ok" && result.value !== undefined) setQuote(result.value);
        else {
          if (result.status === "invalid_amount") setServerRejected(true);
          if (result.status === "invalid_amount" && result.missingMinor !== undefined) setMissingCashMinor(result.missingMinor);
          else setQuoteError(errorText(result.status));
        }
      }).catch(() => {
        if (request === latest.current) setQuoteError("No se pudo consultar el cambio. Actualiza e intenta de nuevo.");
      });
    }, 250);
    return () => { clearTimeout(timer); latest.current += 1; };
  }, [amountPesos, checkout.cashRegisterSessionId, checkout.orderId, method, receivedMinor, receivedPesos, tipMinor, tipPesos, validAmount]);

  function handleSplitModeChange(mode: "full" | "split") {
    // Reads checkout.remainingBalanceMinor, kept fresh by the key remount from page.tsx.
    setSplitMode(mode);
    setAmountPesos(formatMinorForMoneyInput(checkout.remainingBalanceMinor, checkout.currency) ?? "");
  }

  async function collect(formData: FormData) {
    if (!canCollectPayment({ quote, remainingMinor: checkout.remainingBalanceMinor, amountMinor, method, receivedMinor, tipMinor, terminalId, reference, busy }) || serverRejected) return;
    setBusy(true);
    setCollectError("");
    try {
      const result = await collectPaymentAction(formData);
      if (result.status === "ok" && result.receiptHref !== undefined) {
        router.push(result.receiptHref);
        return;
      }
      if (result.status === "unavailable") {
        const detail = await orderDetailAction(checkout.orderId).catch(() => undefined);
        if (detail?.ok && detail.value.payments.some((p) => p.paymentId === audit.paymentId)) {
          const receiptHref = buildReceiptHref(audit.paymentId, checkout.orderId);
          if (receiptHref !== null) {
            router.push(receiptHref);
            return;
          }
        }
      }
      setCollectError(errorText(result.status));
    } catch (error) {
      unstable_rethrow(error);
      const detail = await orderDetailAction(checkout.orderId).catch(() => undefined);
      if (detail?.ok && detail.value.payments.some((p) => p.paymentId === audit.paymentId)) {
        const receiptHref = buildReceiptHref(audit.paymentId, checkout.orderId);
        if (receiptHref !== null) {
          router.push(receiptHref);
          return;
        }
      }
      setCollectError("No se pudo confirmar el cobro. Actualiza la caja antes de volver a intentar.");
    } finally {
      setBusy(false);
    }
  }

  const canCollect = canCollectPayment({
    quote, remainingMinor: checkout.remainingBalanceMinor, amountMinor, method, receivedMinor, tipMinor, terminalId, reference, busy,
  }) && !serverRejected;
  const submitAmountLabel = formatMinorUnits(validAmount ? amountMinor : checkout.remainingBalanceMinor, checkout.currency);

  return (
    <div className="grid min-w-0 gap-4">
      <div className="grid gap-3 rounded-xl bg-[oklch(96%_0.008_240)] px-4 py-4">
        <div className="grid grid-cols-3 divide-x divide-border/70">
          <div className="pr-3"><Metric label="Total" value={formatMinorUnits(checkout.orderTotalMinor, checkout.currency)} /></div>
          <div className="px-3"><Metric label="Pagado" value={formatMinorUnits(checkout.capturedAmountMinor, checkout.currency)} /></div>
          <div className="pl-3"><Metric emphasis label="Saldo pendiente" value={formatMinorUnits(checkout.remainingBalanceMinor, checkout.currency)} /></div>
        </div>
        {payments !== undefined && payments.length > 0 && (
          <div className="border-t border-border/70 pt-2 text-xs">
            <p className="font-semibold text-text">Pagos registrados:</p>
            <ul className="mt-1 grid gap-1">
              {payments.map((p, idx) => (
                <li key={p.paymentId} className="flex items-baseline justify-between gap-2 text-text-muted">
                  <span>Pago {idx + 1} ({paymentMethodLabel(p)}{timeZone !== undefined ? `, ${formatOrderWorkTime(p.capturedAt, timeZone)}` : ""})</span>
                  <span className="shrink-0 font-medium tabular-nums text-text">−{formatMinorUnits(p.amountMinor, checkout.currency)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <form action={(data) => void collect(data)} className="grid gap-4">
        <input type="hidden" name="cashRegisterSessionId" value={checkout.cashRegisterSessionId} />
        <input type="hidden" name="orderId" value={checkout.orderId} />
        <input type="hidden" name="paymentId" value={audit.paymentId} />
        <input type="hidden" name="eventId" value={audit.eventId} />
        <input type="hidden" name="idempotencyKey" value={audit.idempotencyKey} />
        <input type="hidden" name="occurredAt" value={audit.occurredAt} />

        <div className="grid gap-2">
          <span className="inline-flex flex-wrap items-center gap-1.5 text-sm font-semibold text-text">
            <span>Forma de cobro</span>
            <FieldHint label="Forma de cobro" text="Elige si vas a cobrar la cuenta completa o dividirla para cobrar en partes." />
          </span>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" role="group" aria-label="Forma de cobro">
            <button type="button" onClick={() => handleSplitModeChange("full")} aria-pressed={splitMode === "full"}
              className={splitMode === "full" ? segmentSelected : segmentIdle}>
              <WalletIcon />Pagar total · {formatMinorUnits(checkout.remainingBalanceMinor, checkout.currency)}
            </button>
            <button type="button" onClick={() => handleSplitModeChange("split")} aria-pressed={splitMode === "split"}
              className={splitMode === "split" ? segmentSelected : segmentIdle}>
              <SplitIcon />Dividir pago
            </button>
          </div>
        </div>

        {splitMode === "split" ? (
          <Field
            className="grid max-w-[18rem] gap-1.5 text-xs font-semibold text-text"
            hint="Importe de este cobro. Viene el saldo completo; en Dividir pago puedes bajarlo si el cliente paga sólo una parte."
            label="A cobrar en pesos"
          >
            {(id) => (
              <>
                <input id={id} name="amountPesos" value={amountPesos}
                  onChange={(event) => setAmountPesos(event.target.value)}
                  inputMode="decimal" className={moneyInputEditable} aria-describedby="amount-hint" />
                <span id="amount-hint" className="text-xs font-normal text-text-muted">
                  Ingresa un importe entre {formatMinorUnits(1, checkout.currency)} y {formatMinorUnits(checkout.remainingBalanceMinor, checkout.currency)}.
                </span>
              </>
            )}
          </Field>
        ) : <input type="hidden" name="amountPesos" value={amountPesos} />}
        {!validAmount && (
          <p role="alert" className="text-sm text-error">
            Escribe un importe entre {formatMinorUnits(1, checkout.currency)} y {formatMinorUnits(checkout.remainingBalanceMinor, checkout.currency)}.
          </p>
        )}

        <input type="hidden" name="method" value={method} />
        <div className="grid gap-2">
          <span className="inline-flex flex-wrap items-center gap-1.5 text-sm font-semibold text-text">
            <span>Método de pago</span>
            <FieldHint label="Método de pago" text="Cómo paga el cliente. Efectivo calcula el cambio; tarjeta externa y transferencia sólo registran una operación ya confirmada." />
          </span>
          <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <legend className="sr-only">Método de pago</legend>
            <Method selected={method === "cash"} label="Efectivo" icon={<CashIcon />} onClick={() => setMethod("cash")} />
            <Method selected={method === "card_manual"} label="Tarjeta externa" icon={<CardIcon />} onClick={() => setMethod("card_manual")} />
            <Method selected={method === "transfer"} label="Transferencia" icon={<TransferIcon />} onClick={() => setMethod("transfer")} />
          </fieldset>
        </div>

        {method === "cash" ? (
          <div className="grid gap-3 rounded-xl bg-[oklch(96.5%_0.006_240)] p-4">
            <p className="text-sm font-semibold text-text">Efectivo</p>
            <div className="flex flex-wrap items-end gap-3">
              <Field
                className="grid w-64 max-w-full gap-1.5 text-xs font-semibold text-text"
                hint="Dinero que entrega el cliente. Con él se calcula el cambio; usa los botones de abajo para montos comunes."
                label="Recibido en pesos"
              >
                {(id) => (
                  <input id={id} name="receivedPesos" value={receivedPesos}
                    onChange={(event) => setReceivedPesos(event.target.value)}
                    inputMode="decimal" placeholder="0.00" className={moneyInputEditable} />
                )}
              </Field>
              <div className="flex flex-wrap gap-2">
                <QuickAmount label="Exacto" active={requiredCashMinor !== null && receivedMinor === requiredCashMinor} disabled={requiredCashMinor === null}
                  onClick={() => setReceivedPesos(formatMinorForMoneyInput(requiredCashMinor ?? 0, checkout.currency) ?? "")} />
                {[10_000, 20_000, 50_000].map((amount) => (
                  <QuickAmount key={amount} label={formatMinorUnits(amount, checkout.currency).replace(/\.00$/u, "")}
                    active={receivedMinor === amount} disabled={!validAmount || tipMinor === null || !quickCashAmounts(amountMinor, tipMinor).includes(amount)}
                    onClick={() => setReceivedPesos(formatMinorForMoneyInput(amount, checkout.currency) ?? "")} />
                ))}
              </div>
            </div>
            {missingCashMinor !== null && (
              <p role="status" className="font-heading text-sm font-semibold text-error">
                Recibido menor al cobro más propina: faltan {formatMinorUnits(missingCashMinor, checkout.currency)}
              </p>
            )}
          </div>
        ) : method === "transfer" ? (
          <div className="grid gap-3 rounded-xl bg-[oklch(96.5%_0.006_240)] p-4">
            <p className="text-sm font-semibold text-text">Transferencia</p>
            <p className="text-xs text-text-muted">Sin cambio ni terminal. Confirma que el depósito ya llegó antes de cobrar; no cuenta en el efectivo de la caja.</p>
            <Field
              className="grid max-w-xs gap-1.5 text-xs font-semibold text-text"
              hint="Folio o clave de rastreo de la transferencia, para conciliarla después. Puedes dejarla vacía."
              label="Referencia (opcional)"
            >
              {(id) => (
                <input id={id} name="transferReference" maxLength={64} value={transferReference}
                  onChange={(event) => setTransferReference(event.target.value)} className={textInput} />
              )}
            </Field>
          </div>
        ) : (
          <div className="grid gap-3 rounded-xl bg-[oklch(96.5%_0.006_240)] p-4">
            <p className="text-sm font-semibold text-text">Tarjeta externa</p>
            <p className="text-xs text-text-muted">Registra sólo una operación ya confirmada en la terminal externa. No captures datos de tarjeta.</p>
            <Field
              className="grid max-w-xs gap-1.5 text-xs font-semibold text-text"
              hint="Nombre o número de la terminal bancaria donde se cobró, por ejemplo Terminal 1."
              label="Terminal"
            >
              {(id) => (
                <input id={id} name="terminalId" required value={terminalId}
                  onChange={(event) => setTerminalId(event.target.value)} className={textInput} />
              )}
            </Field>
            <Field
              className="grid max-w-xs gap-1.5 text-xs font-semibold text-text"
              hint="Folio o autorización que imprime la terminal; sirve para localizar la operación. Nunca captures datos de la tarjeta."
              label="Referencia (mínimo 6 caracteres)"
            >
              {(id) => (
                <input id={id} name="reference" required minLength={6} value={reference}
                  onChange={(event) => setReference(event.target.value)} className={textInput} />
              )}
            </Field>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-[minmax(0,17rem)_minmax(0,1fr)] sm:items-end">
          <Field
            className="grid gap-1.5 text-xs font-semibold text-text"
            hint="Propina voluntaria que deja el cliente además de la cuenta. Se registra aparte y no cambia el total de la orden."
            label="Propina (opcional)"
          >
            {(id) => (
              <input id={id} name="tipPesos" value={tipPesos}
                onChange={(event) => setTipPesos(event.target.value)}
                inputMode="decimal" placeholder="0.00" className={moneyInputEditable} />
            )}
          </Field>
          {method === "cash" && !serverRejected && quote !== null ? (
            <div role="status" className="flex min-h-14 items-center justify-between gap-2 rounded-xl bg-success-bg px-4 font-heading text-sm font-bold text-success">
              <span className="whitespace-nowrap">Cambio después de propina</span>
              <span className="shrink-0 text-xl tabular-nums">{formatMinorUnits(quote.changeMinor ?? 0, checkout.currency)}</span>
            </div>
          ) : method === "cash" && receivedMinor !== null && receivedMinor > 0 && quote === null && quoteError === "" && !serverRejected ? (
            <p role="status" className="text-sm text-text-muted">Calculando cambio…</p>
          ) : null}
        </div>

        {quoteError && <p role="alert" className="rounded-xl bg-error-bg px-3 py-2 text-sm text-error">{quoteError}</p>}
        {collectError && <p role="alert" className="rounded-xl bg-error-bg px-3 py-2 text-sm text-error">{collectError}</p>}
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
          <Link href={COBRAR_PATH} className="link-text inline-flex min-h-14 items-center justify-center rounded-xl border border-border bg-surface px-4 text-sm font-semibold text-text transition-colors hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">Cobrar otra cuenta</Link>
          <button disabled={!canCollect} type="submit" aria-label="Cobrar" className={primaryAction}>
            <CheckCircleIcon />{busy ? "Guardando…" : `Cobrar ${submitAmountLabel}`}
          </button>
        </div>
      </form>
    </div>
  );
}

function Method({ icon, label, selected, onClick }: { readonly icon: ReactNode; readonly label: string; readonly selected: boolean; readonly onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={selected} className={selected ? segmentSelected : segmentIdle}>
      {icon}{label}
    </button>
  );
}

function QuickAmount({ label, onClick, disabled = false, active = false }: { readonly label: string; readonly onClick: () => void; readonly disabled?: boolean; readonly active?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={`inline-flex min-h-11 items-center justify-center rounded-xl border px-3 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40 lg:min-h-11 ${active ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface text-text hover:bg-bg"}`}>
      {label}
    </button>
  );
}

function Metric({ emphasis = false, label, value }: { readonly emphasis?: boolean; readonly label: string; readonly value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-medium text-text-muted">{label}</p>
      <p className={`mt-1 break-words font-heading text-xl font-bold tabular-nums ${emphasis ? "text-[oklch(38%_0.08_205)]" : "text-text"}`}>{value}</p>
    </div>
  );
}

function errorText(status: string): string {
  if (status === "invalid_amount") return "Importe inválido o recibido insuficiente. Revisa los pesos y centavos.";
  if (status === "insufficient") return "El recibido no alcanza para cubrir el cobro y la propina.";
  if (status === "mixed_currency") return "La cuenta y caja usan monedas distintas.";
  if (status === "unsupported_currency") return "La moneda de esta cuenta no está admitida.";
  if (status === "conflict") return "La cuenta cambió. Actualiza antes de cobrar otra vez.";
  if (status === "invalid_input") return "Completa la terminal y una referencia de al menos 6 caracteres.";
  return "No se pudo consultar o guardar. Actualiza el estado antes de volver a intentar.";
}
