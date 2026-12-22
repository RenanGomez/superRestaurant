import Link from "next/link";
import { randomUUID } from "node:crypto";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import type {
  BranchMembershipSummaryV1,
  BranchScope,
  CashRegisterOperationalReportV1,
} from "@super-restaurant/shared-types";

import { Field } from "../../../components/field-hint";
import { getServerEnv, type WebServerEnv } from "../../../env";
import { getCashRegisterReport, type FinancialApiResult } from "../../../lib/finance";
import { BRANCH_PREFERENCE_COOKIE, findMembership, parseBranchPreference } from "../../../lib/memberships";
import { currencyFractionDigits } from "../../../lib/money-scale";
import { getRequestSession, getRequestMemberships, getRequestAuthorizedBranch } from "../../../lib/request-context";
import { COBRAR_PATH, CORTE_PATH } from "./caja-view";
import { CASH_REGISTER_COOKIE, CASH_REGISTER_SESSION_COOKIE, DEVICE_COOKIE } from "./context";

/** Roles allowed to collect and cut; the API revalidates every request. */
const FINANCIAL_ROLES = new Set(["owner", "admin", "manager", "supervisor", "cashier"]);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export const KNOWN_ERRORS = new Set([
  "conflict", "context_invalid", "close_not_confirmed", "invalid_amount", "invalid_input", "mixed_currency", "not_found", "reason_required", "unauthorized", "unavailable", "unsupported_currency",
]);
export const KNOWN_STATUSES = new Set(["opened", "payment_collected", "closed"]);

export type SearchParams = Promise<Readonly<Record<string, string | readonly string[] | undefined>>>;

export interface CajaContext {
  readonly accessToken: string;
  readonly userId: string;
  readonly env: WebServerEnv;
  readonly scope: BranchScope;
  readonly membership: BranchMembershipSummaryV1;
  readonly canOperate: boolean;
  readonly registerId: string | undefined;
  readonly deviceId: string | undefined;
  readonly cookieStore: Awaited<ReturnType<typeof cookies>>;
  readonly params: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly report: FinancialApiResult<CashRegisterOperationalReportV1> | undefined;
}

/** Session, branch authorization and the authoritative register report shared by Cobrar and Corte. */
export async function loadCajaContext(searchParams: SearchParams): Promise<CajaContext> {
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
  const params = await searchParams;
  const canOperate = membership.roles.some((role) => FINANCIAL_ROLES.has(role));
  const registerId = validUuid(cookieStore.get(CASH_REGISTER_COOKIE)?.value);
  const deviceId = validUuid(cookieStore.get(DEVICE_COOKIE)?.value);
  const sessionId = validUuid(cookieStore.get(CASH_REGISTER_SESSION_COOKIE)?.value);
  const report = canOperate && registerId !== undefined && deviceId !== undefined
    ? await getCashRegisterReport(session.access_token, env.apiBaseUrl, {
      cashRegisterSessionId: sessionId ?? null,
      deviceId,
      registerId,
      schemaVersion: 1,
      scope,
    })
    : undefined;
  return { accessToken: session.access_token, canOperate, cookieStore, deviceId, env, membership, params, registerId, report, scope, userId: session.user.id };
}

const tabBase = "inline-flex min-h-11 items-center gap-2 border-b-2 px-3 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

function CashRegisterIcon(): ReactNode {
  return <svg aria-hidden="true" width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16l1 4H3l1-4Z" /><path d="M5 11v8h14v-8M8 7V4h8v3M8 15h8M10 15v2M14 15v2" /></svg>;
}

function StoreIcon(): ReactNode {
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 10h16M5 10v10h14V10M4 10l1.5-6h13L20 10M9 20v-6h6v6" /></svg>;
}

function WalletIcon(): ReactNode {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18a2 2 0 0 1 2 2v2" /><path d="M4 7.5V18a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1v-9H6.5A2.5 2.5 0 0 1 4 7.5Z" /><path d="M16 14h2" /></svg>;
}

function ReceiptListIcon(): ReactNode {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M5 3h14v18l-2.5-1.7L14 21l-2-1.7L10 21l-2.5-1.7L5 21V3Z" /><path d="M9 8h6M9 12h4M9 16h3" /></svg>;
}

export function CajaHeader({ active, membership, registerStatus, openedAt }: {
  readonly active: "cobrar" | "corte";
  readonly membership: BranchMembershipSummaryV1;
  readonly registerStatus: "open" | "closed" | "none";
  readonly openedAt?: string | undefined;
}): ReactNode {
  const statusLabel = registerStatus === "open" ? "Caja abierta" : registerStatus === "closed" ? "Caja cerrada" : "Sin caja";
  const statusTone = registerStatus === "open" ? "bg-success-bg text-success" : "bg-bg text-text-muted";
  return (
    <header className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-4 shadow-sm sm:px-5">
        <div className="flex min-w-0 flex-wrap items-center gap-3 sm:gap-4">
          <span aria-hidden="true" className="shrink-0 text-[oklch(38%_0.08_205)]"><CashRegisterIcon /></span>
          <span aria-hidden="true" className="hidden h-10 w-px bg-border sm:block" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              <h1 className="break-words font-heading text-xl font-bold leading-tight text-text sm:text-2xl">Caja · {membership.branchName}</h1>
              <span className="text-sm text-text-muted">{membership.restaurantName} · Importes en pesos.</span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <span className={`inline-flex h-8 items-center gap-2 whitespace-nowrap rounded-full px-3 text-xs font-semibold ${statusTone}`}>
            <span className={registerStatus === "open" ? "h-2 w-2 rounded-full bg-success" : "h-2 w-2 rounded-full bg-text-muted"} />
            <span>{statusLabel}</span>
          </span>
          {registerStatus === "open" && openedAt !== undefined && <>
            <span aria-hidden="true" className="hidden h-6 w-px bg-border sm:block" />
            <span className="whitespace-nowrap text-sm tabular-nums text-text-muted">Desde {formatTime(openedAt)}</span>
          </>}
          <Link href="/app?change=1" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-surface px-3 text-sm font-semibold text-text transition-colors hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"><StoreIcon />Cambiar sucursal</Link>
        </div>
      </div>
      <nav aria-label="Secciones de caja" className="flex min-w-0 gap-2 border-b border-border">
        <Link href={COBRAR_PATH} aria-current={active === "cobrar" ? "page" : undefined}
          className={`${tabBase} ${active === "cobrar" ? "border-accent text-accent" : "border-transparent text-text-muted hover:text-text"}`}><WalletIcon />Cobrar</Link>
        <Link href={CORTE_PATH} aria-current={active === "corte" ? "page" : undefined} aria-label={active === "cobrar" ? "Ver corte de caja" : undefined}
          className={`${tabBase} ${active === "corte" ? "border-accent text-accent" : "border-transparent text-text-muted hover:text-text"}`}><ReceiptListIcon />Corte de caja</Link>
      </nav>
    </header>
  );
}

export function MoneyField({ currency, defaultValue, hint, label, name, positive = false }: {
  readonly hint: string;
  readonly currency?: string;
  readonly defaultValue: string;
  readonly label: string;
  readonly name: string;
  readonly positive?: boolean;
}): ReactNode {
  const digits = currency === undefined ? 2 : currencyFractionDigits(currency);
  const decimals = digits === 0 ? "sin decimales" : digits === null ? "Moneda no admitida; avisa al administrador." : `máximo ${digits} decimales`;
  const basePattern = digits === 0 ? "[0-9]+" : digits === null ? "(?!)" : `[0-9]+([.,][0-9]{1,${digits}})?`;
  const zeroPattern = digits === 0 ? "(?!0+$)" : `(?!0+(?:[.,]0{1,${digits ?? 2}})?$)`;
  const pattern = positive ? `${zeroPattern}${basePattern}` : basePattern;
  return <div className="grid gap-1.5"><Field id={`${name}-input`} className="grid gap-1.5 text-[12px] font-semibold text-text" hint={hint} label={label}><input id={`${name}-input`} required disabled={digits === null} name={name} type="text" inputMode="decimal" pattern={pattern} defaultValue={defaultValue} aria-describedby={`${name}-hint`} className="min-h-11 w-full max-w-[10rem] min-w-0 rounded-lg border border-border bg-surface px-3 py-2 text-[13px] font-normal tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:min-h-9" /></Field>
    <span id={`${name}-hint`} className="text-[11px] font-normal text-text-muted">{currency === undefined
      ? "Por ejemplo 130; si la moneda admite centavos, también 130.50."
      : digits === null ? decimals : `Por ejemplo 130${digits === 0 ? "" : " o 130.50"}; ${decimals}.`}</span>
  </div>;
}

export function Metric({ emphasis = false, label, value }: { readonly emphasis?: boolean; readonly label: string; readonly value: string }): ReactNode {
  return <div className="min-w-0"><p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-text-muted">{label}</p><p className={`mt-0.5 break-words font-heading text-[15px] font-semibold tabular-nums ${emphasis ? "text-accent" : "text-text"}`}>{value}</p></div>;
}

export function EmptyState({ action, body, title }: { readonly action?: ReactNode; readonly body: string; readonly title: string }): ReactNode {
  return <div className="flex flex-1 items-center justify-center p-4"><div className="flex max-w-md flex-col items-center gap-3 rounded-xl border border-border bg-surface p-5 text-center"><h2 className="font-heading text-[17px] font-semibold">{title}</h2><p className="text-[13px] leading-relaxed text-text-muted">{body}</p>{action}</div></div>;
}

export function ErrorBanner({ code }: { readonly code: string }): ReactNode {
  const message = code === "conflict" ? "El estado cambió en otro intento. Actualiza y vuelve a intentarlo; no se duplicó la operación."
    : code === "close_not_confirmed" ? "Confirma explícitamente el cierre antes de continuar."
    : code === "reason_required" ? "Si el efectivo contado difiere del esperado, escribe el motivo antes de cerrar."
      : code === "unauthorized" ? "Tu autorización para esta caja ya no está vigente."
        : code === "mixed_currency" ? "Hay cuentas abiertas en más de una moneda; avisa al administrador."
          : code === "unsupported_currency" ? "La moneda de las cuentas no está admitida; avisa al administrador."
          : code === "invalid_amount" ? "Escribe un importe válido; revisa los decimales de la moneda."
          : code === "invalid_input" ? "Hay datos inválidos o incompletos. Revisa importes y evidencia externa."
          : code === "context_invalid" ? "Este dispositivo perdió el contexto de caja. Actualiza para recuperarlo."
            : "No se completó la operación. Actualiza el estado y vuelve a intentarlo.";
  return <div role="alert" className="rounded-lg border border-border bg-error-bg px-3 py-2 text-[13px] text-error">{message}</div>;
}

export function SuccessBanner({ code }: { readonly code: string }): ReactNode {
  const message = code === "opened" ? "Caja abierta y lista para cobrar." : code === "closed" ? "Caja cerrada. El corte operativo quedó congelado." : "Cobro registrado sin duplicados.";
  return <div role="status" className="rounded-lg border border-border bg-success-bg px-3 py-2 text-[13px] text-text">{message}</div>;
}

export function AuditFields({ audit }: { readonly audit: ReturnType<typeof newAudit> }): ReactNode {
  return <><input type="hidden" name="eventId" value={audit.eventId} /><input type="hidden" name="idempotencyKey" value={audit.idempotencyKey} /><input type="hidden" name="occurredAt" value={audit.occurredAt} /></>;
}

export function newAudit() {
  return Object.freeze({ eventId: randomUUID(), idempotencyKey: randomUUID(), occurredAt: new Date().toISOString() });
}

export function scalar(value: string | readonly string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function validUuid(value: string | undefined): string | undefined {
  return value !== undefined && UUID_PATTERN.test(value) ? value.toLowerCase() : undefined;
}

export function formatDate(value: string): string {
  return new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

export function formatTime(value: string): string {
  return new Intl.DateTimeFormat("es-MX", { hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

export function shortId(value: string): string {
  return value.slice(0, 8).toUpperCase();
}
