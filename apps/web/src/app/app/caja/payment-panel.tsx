"use client";

import { useEffect, useRef, useState } from "react";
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

const inputBase = "min-h-11 w-full min-w-0 rounded-lg border border-border px-3 py-2 text-[13px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:min-h-9";
const moneyInputEditable = inputBase + " max-w-[10rem] bg-surface text-text tabular-nums";
const moneyInputReadOnly = inputBase + " max-w-[10rem] bg-bg text-text-muted tabular-nums";
const textInput = inputBase + " max-w-xs bg-surface text-text";
const segmentedGroup = "grid gap-1 rounded-lg border border-border bg-bg p-1";
const segmentBase = "min-h-11 rounded-md px-2 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:min-h-8";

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

  return (
    <div id="cobrar" className="mt-3 grid min-w-0 gap-3 scroll-mt-4">
      <div className="grid gap-2 rounded-lg bg-bg px-3 py-2.5">
        <div className="grid grid-cols-3 gap-2">
          <Metric label="Total" value={formatMinorUnits(checkout.orderTotalMinor, checkout.currency)} />
          <Metric label="Pagado" value={formatMinorUnits(checkout.capturedAmountMinor, checkout.currency)} />
          <Metric label="Saldo pendiente" value={formatMinorUnits(checkout.remainingBalanceMinor, checkout.currency)} />
        </div>
        {payments !== undefined && payments.length > 0 && (
          <div className="border-t border-border pt-2 text-xs">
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

      <form action={(data) => void collect(data)} className="grid gap-3">
        <input type="hidden" name="cashRegisterSessionId" value={checkout.cashRegisterSessionId} />
        <input type="hidden" name="orderId" value={checkout.orderId} />
        <input type="hidden" name="paymentId" value={audit.paymentId} />
        <input type="hidden" name="eventId" value={audit.eventId} />
        <input type="hidden" name="idempotencyKey" value={audit.idempotencyKey} />
        <input type="hidden" name="occurredAt" value={audit.occurredAt} />

        <div className="grid gap-1.5">
          <span className="inline-flex flex-wrap items-center gap-1.5 text-[13px] font-semibold">
            <span>Forma de cobro</span>
            <FieldHint label="Forma de cobro" text="Elige si vas a cobrar la cuenta completa o dividirla para cobrar en partes." />
          </span>
          <div className={`${segmentedGroup} grid-cols-2`}>
            <button
              type="button"
              onClick={() => handleSplitModeChange("full")}
              aria-pressed={splitMode === "full"}
              className={`${segmentBase} ${splitMode === "full" ? "bg-accent text-white" : "bg-surface text-text-muted hover:text-text"}`}
            >
              Pagar total ({formatMinorUnits(checkout.remainingBalanceMinor, checkout.currency)})
            </button>
            <button
              type="button"
              onClick={() => handleSplitModeChange("split")}
              aria-pressed={splitMode === "split"}
              className={`${segmentBase} ${splitMode === "split" ? "bg-accent text-white" : "bg-surface text-text-muted hover:text-text"}`}
            >
              Dividir pago
            </button>
          </div>
        </div>

        <Field
          className="grid gap-1 text-[13px] font-semibold"
          hint="Importe de este cobro. Viene el saldo completo; en Dividir pago puedes bajarlo si el cliente paga sólo una parte."
          label="A cobrar en pesos"
        >
          {(id) => (
            <>
              <input
                id={id}
                name="amountPesos"
                value={amountPesos}
                readOnly={splitMode === "full"}
                onChange={(event) => {
                  if (splitMode === "split") {
                    setAmountPesos(event.target.value);
                  }
                }}
                inputMode="decimal"
                className={splitMode === "full" ? moneyInputReadOnly : moneyInputEditable}
                aria-describedby="amount-hint"
              />
              <span id="amount-hint" className="text-xs font-normal text-text-muted">
                {splitMode === "full"
                  ? "Saldo total precargado. Toca «Dividir pago» para ingresar un importe menor."
                  : `Ingresa un importe entre ${formatMinorUnits(1, checkout.currency)} y ${formatMinorUnits(checkout.remainingBalanceMinor, checkout.currency)}.`}
              </span>
            </>
          )}
        </Field>
        {!validAmount && (
          <p role="alert" className="text-[13px] text-error">
            Escribe un importe entre {formatMinorUnits(1, checkout.currency)} y {formatMinorUnits(checkout.remainingBalanceMinor, checkout.currency)}.
          </p>
        )}

        <input type="hidden" name="method" value={method} />
        <div className="grid gap-1.5">
          <span className="inline-flex flex-wrap items-center gap-1.5 text-[13px] font-semibold">
            <span aria-hidden="true">Método</span>
            <FieldHint label="Método" text="Cómo paga el cliente. Efectivo calcula el cambio; tarjeta externa y transferencia sólo registran una operación ya confirmada." />
          </span>
          <fieldset className={`${segmentedGroup} grid-cols-3`}>
            <legend className="sr-only">Método</legend>
            <Method selected={method === "cash"} label="Efectivo" onClick={() => setMethod("cash")} />
            <Method selected={method === "card_manual"} label="Tarjeta externa" onClick={() => setMethod("card_manual")} />
            <Method selected={method === "transfer"} label="Transferencia" onClick={() => setMethod("transfer")} />
          </fieldset>
        </div>

        {method === "cash" ? (
          <div className="grid gap-2">
            <Field
              className="grid gap-1 text-[13px] font-semibold"
              hint="Dinero que entrega el cliente. Con él se calcula el cambio; usa los botones de abajo para montos comunes."
              label="Recibido en pesos"
            >
              {(id) => (
                <>
                  <input
                    id={id}
                    name="receivedPesos"
                    value={receivedPesos}
                    onChange={(event) => setReceivedPesos(event.target.value)}
                    inputMode="decimal"
                    placeholder="0.00"
                    className={moneyInputEditable}
                  />
                </>
              )}
            </Field>
            <div className="grid max-w-[20rem] grid-cols-4 gap-1.5">
              <QuickAmount
                label="Exacto"
                disabled={requiredCashMinor === null}
                onClick={() => setReceivedPesos(formatMinorForMoneyInput(requiredCashMinor ?? 0, checkout.currency) ?? "")}
              />
              {[10_000, 20_000, 50_000].map((amount) => (
                <QuickAmount
                  key={amount}
                  label={formatMinorUnits(amount, checkout.currency).replace(/\.00$/u, "")}
                  disabled={!validAmount || tipMinor === null || !quickCashAmounts(amountMinor, tipMinor).includes(amount)}
                  onClick={() => setReceivedPesos(formatMinorForMoneyInput(amount, checkout.currency) ?? "")}
                />
              ))}
            </div>
            {missingCashMinor !== null && (
              <p role="status" className="font-heading text-[13px] font-semibold text-error">
                Recibido menor al cobro más propina: faltan {formatMinorUnits(missingCashMinor, checkout.currency)}
              </p>
            )}
            {!serverRejected && quote !== null && (
              <p role="status" className="font-heading text-[13px] font-semibold tabular-nums text-accent">
                Cambio después de propina: {formatMinorUnits(quote.changeMinor ?? 0, checkout.currency)}
              </p>
            )}
            {receivedMinor !== null && receivedMinor > 0 && quote === null && quoteError === "" && !serverRejected && (
              <p role="status" className="text-[13px] text-text-muted">Calculando cambio…</p>
            )}
          </div>
        ) : method === "transfer" ? (
          <div className="grid gap-2 rounded-lg bg-bg p-3">
            <p className="text-xs text-text-muted">Sin cambio ni terminal. Confirma que el depósito ya llegó antes de cobrar; no cuenta en el efectivo de la caja.</p>
            <Field
              className="grid gap-1 text-[13px] font-semibold"
              hint="Folio o clave de rastreo de la transferencia, para conciliarla después. Puedes dejarla vacía."
              label="Referencia (opcional)"
            >
              {(id) => (
                <>
                  <input
                    id={id}
                    name="transferReference"
                    maxLength={64}
                    value={transferReference}
                    onChange={(event) => setTransferReference(event.target.value)}
                    className={textInput}
                  />
                </>
              )}
            </Field>
          </div>
        ) : (
          <div className="grid gap-2 rounded-lg bg-bg p-3">
            <p className="text-xs text-text-muted">Registra sólo una operación ya confirmada en la terminal externa. No captures datos de tarjeta.</p>
            <Field
              className="grid gap-1 text-[13px] font-semibold"
              hint="Nombre o número de la terminal bancaria donde se cobró, por ejemplo Terminal 1."
              label="Terminal"
            >
              {(id) => (
                <>
                  <input
                    id={id}
                    name="terminalId"
                    required
                    value={terminalId}
                    onChange={(event) => setTerminalId(event.target.value)}
                    className={textInput}
                  />
                </>
              )}
            </Field>
            <Field
              className="grid gap-1 text-[13px] font-semibold"
              hint="Folio o autorización que imprime la terminal; sirve para localizar la operación. Nunca captures datos de la tarjeta."
              label="Referencia (mínimo 6 caracteres)"
            >
              {(id) => (
                <>
                  <input
                    id={id}
                    name="reference"
                    required
                    minLength={6}
                    value={reference}
                    onChange={(event) => setReference(event.target.value)}
                    className={textInput}
                  />
                </>
              )}
            </Field>
          </div>
        )}

        <Field
          className="grid gap-1 text-[13px] font-semibold"
          hint="Propina voluntaria que deja el cliente además de la cuenta. Se registra aparte y no cambia el total de la orden."
          label="Propina en pesos (opcional)"
        >
          {(id) => (
            <>
              <input
                id={id}
                name="tipPesos"
                value={tipPesos}
                onChange={(event) => setTipPesos(event.target.value)}
                inputMode="decimal"
                placeholder="0.00"
                className={moneyInputEditable}
              />
            </>
          )}
        </Field>

        {quoteError && <p role="alert" className="rounded-lg bg-error-bg px-3 py-2 text-[13px] text-error">{quoteError}</p>}
        {collectError && <p role="alert" className="rounded-lg bg-error-bg px-3 py-2 text-[13px] text-error">{collectError}</p>}
        <button
          disabled={!canCollect}
          type="submit"
          className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-accent px-4 text-[13px] font-semibold text-white transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 lg:min-h-9"
        >
          {busy ? "Guardando…" : "Cobrar"}
        </button>
      </form>
    </div>
  );
}

function Method({ label, selected, onClick }: { readonly label: string; readonly selected: boolean; readonly onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`${segmentBase} ${selected ? "bg-accent text-white" : "bg-surface text-text-muted hover:text-text"}`}
    >
      {label}
    </button>
  );
}

function QuickAmount({ label, onClick, disabled = false }: { readonly label: string; readonly onClick: () => void; readonly disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="min-h-11 rounded-lg border border-border bg-surface px-1 text-xs font-semibold text-text transition-colors hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40 lg:min-h-8"
    >
      {label}
    </button>
  );
}

function Metric({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-text-muted">{label}</p>
      <p className="break-words font-heading text-[14px] font-semibold tabular-nums text-text">{value}</p>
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
