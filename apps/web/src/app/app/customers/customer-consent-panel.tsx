"use client";

import type { BranchScope, CustomerConsentStateV1 } from "@super-restaurant/shared-types";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { FieldLabel } from "../../../components/field-hint";
import {
  CONSENT_CHANNEL_LABELS,
  buildConsentView,
  normalizeConsentReason,
  type CustomerConsentEventView,
  type CustomerConsentFailure,
  type CustomerConsentReadResult,
  type CustomerConsentSaveResult,
} from "../../../lib/customer-consents";
import { trapFocusIndex } from "../../../lib/focus-trap";
import { uiButton } from "../../../lib/ui-classes";

export interface CustomerConsentPanelProps {
  readonly scope: BranchScope;
  readonly customerId: string;
  readonly deviceId: string;
  readonly readAction: (input: unknown) => Promise<CustomerConsentReadResult>;
  readonly saveAction: (input: unknown) => Promise<CustomerConsentSaveResult>;
}

type ConsentChannel = keyof typeof CONSENT_CHANNEL_LABELS;
type ConsentState = "granted" | "revoked";

type PanelState =
  | Readonly<{ readonly kind: "loading" }>
  | Readonly<{ readonly kind: "ready"; readonly value: CustomerConsentStateV1 }>
  | Readonly<{ readonly kind: "error"; readonly error: CustomerConsentFailure }>;

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const buttonClass = uiButton();
const compactBase = "inline-flex h-8 min-h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-70";
const compactPrimary = compactBase + " border-accent bg-accent text-white hover:border-accent-hover hover:bg-accent-hover";
const compactDanger = compactBase + " border-error bg-surface text-error hover:bg-error-bg";
const messages: Readonly<Record<CustomerConsentFailure, string>> = Object.freeze({
  conflict: "El consentimiento cambió en otra estación. Recarga el panel y revisa el estado vigente.",
  denied: "Tu rol no permite administrar el consentimiento de marketing. Solicita acceso al responsable.",
  disabled: "El consentimiento de marketing está desactivado en Configuración.",
  invalid: "Los datos enviados no son válidos. Recarga el panel e inténtalo de nuevo.",
  unavailable: "No se pudo confirmar el resultado. Mantén esta página abierta y reintenta para confirmar el estado.",
});

function ShieldCheckIcon({ size = 18 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" /><path d="m9 12 2 2 4-4" /></svg>;
}

function InfoIcon({ size = 16 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 8h.01" /></svg>;
}

function HistoryIcon({ size = 18 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
}

function ChevronIcon({ open, size = 18 }: { readonly open: boolean; readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    {open ? <path d="m6 15 6-6 6 6" /> : <path d="m6 9 6 6 6-6" />}
  </svg>;
}

function CheckIcon({ size = 14 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 4 4 10-9" /></svg>;
}

function XIcon({ size = 14 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 6l12 12M18 6 6 18" /></svg>;
}

function CircleIcon({ size = 14 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="12" r="8.5" /></svg>;
}

function CheckCircleIcon({ size = 14 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="8.5" /><path d="m8.5 12 2.3 2.3 4.7-4.6" /></svg>;
}

function XCircleIcon({ size = 14 }: { readonly size?: number }): ReactNode {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="8.5" /><path d="m9 9 6 6M15 9l-6 6" /></svg>;
}

function ChannelIcon({ channel, size = 18 }: { readonly channel: ConsentChannel; readonly size?: number }): ReactNode {
  if (channel === "marketing_whatsapp") {
    return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="currentColor"><path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.16-.17.2-.35.22-.64.08-.3-.15-1.25-.46-2.39-1.47-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.61-.92-2.21-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.07c.15.2 2.1 3.2 5.08 4.49.71.3 1.26.49 1.7.62.71.23 1.36.2 1.87.12.57-.08 1.76-.72 2.01-1.41.25-.69.25-1.29.17-1.41-.07-.13-.27-.2-.57-.35M12.05 21.8h0a9.87 9.87 0 0 1-5.03-1.38l-.36-.21-3.74.98 1-3.65-.24-.37a9.86 9.86 0 0 1-1.51-5.26c0-5.45 4.44-9.88 9.89-9.88 2.64 0 5.12 1.03 6.99 2.9a9.83 9.83 0 0 1 2.89 6.99c0 5.45-4.43 9.88-9.88 9.88M20.46 3.5A11.82 11.82 0 0 0 12.05 0C5.5 0 .16 5.34.16 11.9c0 2.1.55 4.14 1.59 5.94L.06 24l6.3-1.65a11.88 11.88 0 0 0 5.68 1.45h.01c6.55 0 11.89-5.34 11.89-11.9a11.82 11.82 0 0 0-3.48-8.41" /></svg>;
  }
  if (channel === "marketing_email") {
    return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>;
  }
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z" /><path d="M8.5 12h.01M12 12h.01M15.5 12h.01" /></svg>;
}

function channelBadgeTone(channel: ConsentChannel): string {
  if (channel === "marketing_whatsapp") return "bg-success-bg text-success";
  if (channel === "marketing_sms") return "bg-accent-soft text-accent";
  return "bg-bg text-text";
}

function ConsentStateBadge({ state, label }: { readonly state: "granted" | "revoked" | null; readonly label: string }): ReactNode {
  const tone = state === "granted" ? "bg-success-bg text-text" : state === "revoked" ? "bg-error-bg text-text" : "bg-bg text-text-muted";
  const iconTone = state === "granted" ? "text-success" : state === "revoked" ? "text-error" : "text-text-muted";
  return <span className={"inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-semibold " + tone}>
    <span className={iconTone}>{state === "granted" ? <CheckCircleIcon /> : state === "revoked" ? <XCircleIcon /> : <CircleIcon />}</span>
    <span>{label}</span>
  </span>;
}

function ChannelCell({ channel, label }: { readonly channel: ConsentChannel; readonly label: string }): ReactNode {
  return <span className="flex min-w-0 items-center gap-2">
    <span className={"flex h-7 w-7 shrink-0 items-center justify-center rounded-lg " + channelBadgeTone(channel)}><ChannelIcon channel={channel} size={16} /></span>
    <span className="min-w-0 break-words font-semibold text-text">{label}</span>
  </span>;
}

function eventChannel(event: CustomerConsentEventView): ConsentChannel {
  return event.channel;
}

export function CustomerConsentPanel({ scope, customerId, deviceId, readAction, saveAction }: CustomerConsentPanelProps): ReactNode {
  const [panel, setPanel] = useState<PanelState>({ kind: "loading" });
  const [loadingMore, setLoadingMore] = useState(false);
  const [savingChannel, setSavingChannel] = useState<ConsentChannel>();
  const [actionError, setActionError] = useState<CustomerConsentFailure>();
  const [notice, setNotice] = useState("");
  const [revoking, setRevoking] = useState<ConsentChannel>();
  const [reason, setReason] = useState("");
  const [reasonProblem, setReasonProblem] = useState<string>();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [textChannel, setTextChannel] = useState<ConsentChannel>();
  const sequence = useRef(0);

  const readPage = async (cursor: string | null): Promise<CustomerConsentReadResult> =>
    readAction({ cursor, customerId, scope })
      .catch((): CustomerConsentReadResult => ({ error: "unavailable", ok: false }));

  const reload = async (quiet: boolean): Promise<void> => {
    const current = ++sequence.current;
    if (!quiet) setPanel({ kind: "loading" });
    const reply = await readPage(null);
    if (current !== sequence.current) return;
    if (reply.ok) setPanel({ kind: "ready", value: reply.value });
    else if (quiet) setActionError(reply.error);
    else setPanel({ kind: "error", error: reply.error });
  };

  useEffect(() => {
    const current = ++sequence.current;
    setPanel({ kind: "loading" });
    void readAction({ cursor: null, customerId, scope })
      .catch((): CustomerConsentReadResult => ({ error: "unavailable", ok: false }))
      .then((reply) => {
        if (current !== sequence.current) return;
        setPanel(reply.ok ? { kind: "ready", value: reply.value } : { kind: "error", error: reply.error });
      });
    return () => { sequence.current += 1; };
  }, [customerId, readAction, scope]);

  const loadMore = async (cursor: string): Promise<void> => {
    if (panel.kind !== "ready" || loadingMore) return;
    setLoadingMore(true);
    const reply = await readPage(cursor);
    setLoadingMore(false);
    if (!reply.ok) { setActionError(reply.error); return; }
    setPanel({
      kind: "ready",
      value: {
        ...reply.value,
        events: [...panel.value.events, ...reply.value.events],
      },
    });
  };

  const save = async (channel: ConsentChannel, state: ConsentState, revocationReason?: string): Promise<void> => {
    if (savingChannel !== undefined) return;
    setSavingChannel(channel);
    setActionError(undefined);
    setNotice("");
    const reply = await saveAction({
      channel,
      customerId,
      deviceId,
      reason: state === "revoked" ? (revocationReason ?? "") : null,
      scope,
      state,
    }).catch((): CustomerConsentSaveResult => ({ error: "unavailable", ok: false }));
    if (!reply.ok) {
      setSavingChannel(undefined);
      setActionError(reply.error);
      if (revocationReason !== undefined) setReasonProblem(messages[reply.error]);
      return;
    }
    setSavingChannel(undefined);
    setRevoking(undefined);
    setReason("");
    setReasonProblem(undefined);
    setNotice(`${CONSENT_CHANNEL_LABELS[channel]}: ${state === "granted" ? "consentimiento otorgado" : "consentimiento revocado"}.`);
    await reload(true);
  };

  function requestRevoke(channel: ConsentChannel): void {
    setRevoking(channel);
    setReason("");
    setReasonProblem(undefined);
  }

  function confirmRevoke(): void {
    if (revoking === undefined) return;
    const normalized = normalizeConsentReason(reason);
    if (!normalized.ok) { setReasonProblem(normalized.problem); return; }
    void save(revoking, "revoked", normalized.reason);
  }

  const busy = savingChannel !== undefined || loadingMore;
  const view = panel.kind === "ready" ? buildConsentView(panel.value) : null;
  const textView = textChannel === undefined ? undefined : view?.channels.find((channel) => channel.channel === textChannel);

  return <section aria-labelledby="customer-consent-title" aria-busy={busy}
    className="min-w-0 rounded-lg border border-border bg-surface p-4">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
      <div className="flex min-w-0 items-center gap-2">
        <span className="shrink-0 text-text"><ShieldCheckIcon /></span>
        <h2 id="customer-consent-title" className="font-heading text-base font-semibold text-text">Consentimiento de marketing</h2>
      </div>
      <p className="flex min-w-0 items-center gap-1.5 text-xs text-text-muted">
        <span className="shrink-0"><InfoIcon /></span>
        <span className="break-words">Aplica a toda la empresa · Cambios registrados con su motivo</span>
      </p>
    </div>

    {notice !== "" && <p role="status" className="mt-2 rounded-lg border border-border bg-bg px-3 py-2 text-[13px]">{notice}</p>}
    {actionError !== undefined && actionError !== "denied" && <div role="alert"
      className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-error-bg px-3 py-2 text-[13px]">
      <p>{messages[actionError]}</p>
      {actionError !== "disabled" && <button type="button" disabled={busy} className={buttonClass} onClick={() => { setActionError(undefined); void reload(false); }}>Reintentar</button>}
    </div>}

    {panel.kind === "loading" && <p role="status" className="mt-3 text-[13px] text-text-muted">Cargando consentimiento…</p>}

    {panel.kind === "error" && <div className="mt-3" role="alert">
      <p className="text-[13px]">{messages[panel.error]}</p>
      {panel.error !== "denied" && <button type="button" className={`${buttonClass} mt-2`} onClick={() => void reload(false)}>Reintentar</button>}
    </div>}

    {view !== null && <div className="@container mt-3">
      <table className="block w-full border-collapse text-left text-[13px] @xl:table">
        <thead className="hidden @xl:table-header-group">
          <tr>
            <th scope="col" className="rounded-l-lg bg-accent-soft/50 px-3 py-2 text-xs font-semibold text-text">Canal</th>
            <th scope="col" className="bg-accent-soft/50 px-3 py-2 text-xs font-semibold text-text">Estado</th>
            <th scope="col" className="bg-accent-soft/50 px-3 py-2 text-xs font-semibold text-text">Último cambio</th>
            <th scope="col" className="rounded-r-lg bg-accent-soft/50 px-3 py-2 text-right text-xs font-semibold text-text">Acción</th>
          </tr>
        </thead>
        <tbody className="block @xl:table-row-group">
          {view.channels.map((channel) => <tr key={channel.channel}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 border-b border-border/60 py-2.5 last:border-b-0 @xl:table-row @xl:py-0">
            <td className="col-start-1 row-start-1 min-w-0 @xl:table-cell @xl:px-3 @xl:py-2">
              <ChannelCell channel={channel.channel} label={channel.label} />
            </td>
            <td className="col-start-2 row-start-1 flex justify-end @xl:table-cell @xl:px-3 @xl:py-2">
              <ConsentStateBadge state={channel.state} label={channel.statusLabel} />
            </td>
            <td className="col-span-2 row-start-2 flex items-center justify-between gap-2 text-xs text-text-muted @xl:table-cell @xl:px-3 @xl:py-2 @xl:text-[13px] @xl:text-text">
              <span className="@xl:hidden">Último cambio</span>
              <span>{channel.lastEventAt}</span>
            </td>
            <td className="col-span-2 row-start-3 @xl:table-cell @xl:px-3 @xl:py-1.5 @xl:text-right">
              <div className="flex flex-wrap items-center justify-end gap-3">
                <button type="button" onClick={() => setTextChannel(channel.channel)}
                  className="inline-flex h-8 items-center text-[13px] font-medium text-accent underline underline-offset-2 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">Ver texto</button>
                <button type="button" disabled={busy} className={channel.contactable ? compactDanger : compactPrimary}
                  onClick={() => { if (channel.contactable) requestRevoke(channel.channel); else void save(channel.channel, "granted"); }}>
                  {savingChannel === channel.channel
                    ? "Guardando…"
                    : <>
                      {channel.contactable ? <XIcon /> : <CheckIcon />}
                      {channel.contactable ? "Revocar" : "Otorgar"}
                    </>}
                </button>
              </div>
            </td>
          </tr>)}
        </tbody>
      </table>
    </div>}

    {view !== null && <div className="mt-3 border-t border-border pt-1">
      <button type="button" aria-expanded={historyOpen} onClick={() => setHistoryOpen((open) => !open)}
        className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-lg text-left ${FOCUS}`}>
        <span className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 text-text"><HistoryIcon /></span>
          <span className="break-words font-heading text-base font-semibold text-text">Historial de consentimiento ({view.events.length})</span>
        </span>
        <span className="shrink-0 text-text"><ChevronIcon open={historyOpen} /></span>
      </button>
      <div className={historyOpen ? "@container mt-2" : "hidden"}>
        {view.empty
          ? <p className="px-1 py-2 text-[13px] text-text-muted">Sin eventos registrados para este cliente.</p>
          : <table className="block w-full border-collapse text-left text-[13px] @lg:table">
            <thead className="hidden @lg:table-header-group">
              <tr>
                <th scope="col" className="rounded-l-lg bg-accent-soft/50 px-3 py-2 text-xs font-semibold text-text">Fecha y hora</th>
                <th scope="col" className="bg-accent-soft/50 px-3 py-2 text-xs font-semibold text-text">Canal</th>
                <th scope="col" className="bg-accent-soft/50 px-3 py-2 text-xs font-semibold text-text">Cambio</th>
                <th scope="col" className="rounded-r-lg bg-accent-soft/50 px-3 py-2 text-xs font-semibold text-text">Detalles</th>
              </tr>
            </thead>
            <tbody className="block @lg:table-row-group">
              {view.events.map((event) => <tr key={event.id}
                className="grid grid-cols-1 gap-1 border-b border-border/60 py-2.5 last:border-b-0 @lg:table-row @lg:py-0">
                <td className="flex items-center justify-between gap-2 text-xs text-text-muted @lg:table-cell @lg:px-3 @lg:py-2 @lg:text-[13px] @lg:text-text">
                  <span className="@lg:hidden">Fecha y hora</span>
                  <span>{event.registeredAt}</span>
                </td>
                <td className="flex items-center justify-between gap-2 @lg:table-cell @lg:px-3 @lg:py-2">
                  <span className="text-xs text-text-muted @lg:hidden">Canal</span>
                  <ChannelCell channel={eventChannel(event)} label={event.channelLabel} />
                </td>
                <td className="flex items-center justify-between gap-2 @lg:table-cell @lg:px-3 @lg:py-2">
                  <span className="text-xs text-text-muted @lg:hidden">Cambio</span>
                  <ConsentStateBadge state={event.state} label={event.stateLabel} />
                </td>
                <td className="break-words text-[13px] @lg:table-cell @lg:px-3 @lg:py-2">
                  <span className="text-xs text-text-muted @lg:hidden">Detalles: </span>
                  {event.textLabel}{event.reason === null ? "" : ` · Motivo: ${event.reason}`}
                </td>
              </tr>)}
            </tbody>
          </table>}
        {view.nextCursor !== null && <div className="mt-2">
          <button type="button" disabled={busy} className={buttonClass}
            onClick={() => void loadMore(view.nextCursor ?? "")}>
            {loadingMore ? "Cargando más…" : "Cargar más"}
          </button>
        </div>}
      </div>
    </div>}

    {textChannel !== undefined && <ConsentTextDialog
      channelLabel={CONSENT_CHANNEL_LABELS[textChannel]}
      text={textView?.text ?? ""}
      onClose={() => setTextChannel(undefined)}
    />}

    {revoking !== undefined && <RevokeConsentDialog
      channelLabel={CONSENT_CHANNEL_LABELS[revoking]}
      text={view?.channels.find((channel) => channel.channel === revoking)?.text ?? ""}
      reason={reason}
      problem={reasonProblem}
      busy={savingChannel === revoking}
      onChange={(value) => { setReason(value); setReasonProblem(undefined); }}
      onCancel={() => { setRevoking(undefined); setReason(""); setReasonProblem(undefined); }}
      onConfirm={confirmRevoke}
    />}
  </section>;
}

function ConsentTextDialog({ channelLabel, text, onClose }: {
  readonly channelLabel: string;
  readonly text: string;
  readonly onClose: () => void;
}): ReactNode {
  const headingId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    return () => { opener?.focus(); };
  }, []);

  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      if (event.key === "Escape") { event.preventDefault(); onClose(); }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return createPortal(<div className="fixed inset-0 z-50 flex items-end justify-center bg-[oklch(10%_0.02_250_/_.45)] p-4 sm:items-center"
    role="dialog" aria-modal="true" aria-labelledby={headingId}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="w-full max-w-lg rounded-xl border border-border bg-surface p-4 sm:p-5">
      <h2 id={headingId} className="font-heading text-base font-semibold">Texto de consentimiento · {channelLabel}</h2>
      <p className="mt-3 max-h-[60vh] overflow-y-auto whitespace-pre-wrap break-words text-[13px] leading-relaxed text-text">{text}</p>
      <div className="mt-4 flex justify-end">
        <button ref={closeRef} type="button" className={buttonClass} onClick={onClose}>Cerrar</button>
      </div>
    </div>
  </div>, document.body);
}

function RevokeConsentDialog({ channelLabel, text, reason, problem, busy, onChange, onCancel, onConfirm }: {
  readonly channelLabel: string;
  readonly text: string;
  readonly reason: string;
  readonly problem: string | undefined;
  readonly busy: boolean;
  readonly onChange: (value: string) => void;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}): ReactNode {
  const headingId = useId();
  const descriptionId = useId();
  const fieldId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelRef.current?.focus();
    return () => { opener?.focus(); };
  }, []);

  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      if (event.key === "Escape") { event.preventDefault(); onCancel(); return; }
      if (event.key !== "Tab" || dialogRef.current === null) return;
      const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>("button, input, select, textarea, [tabindex]")]
        .filter((element) => !element.hasAttribute("disabled") && element.tabIndex >= 0 && element.getClientRects().length > 0);
      const target = trapFocusIndex(focusable.length, focusable.indexOf(document.activeElement as HTMLElement), event.shiftKey);
      if (target !== null) { event.preventDefault(); focusable[target]?.focus(); }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  return createPortal(<div className="fixed inset-0 z-50 flex items-end justify-center bg-[oklch(10%_0.02_250_/_.45)] p-4 sm:items-center"
    role="dialog" aria-modal="true" aria-labelledby={headingId} aria-describedby={descriptionId}>
    <div ref={dialogRef} className="w-full max-w-md rounded-xl border border-border bg-surface p-4 sm:p-5">
      <h2 id={headingId} className="font-heading text-lg font-semibold">Revocar consentimiento de {channelLabel}</h2>
      <p id={descriptionId} className="mt-2 text-sm">El cliente dejará de ser contactable por este canal. El motivo queda en el historial.</p>
      <p className="mt-2 text-xs leading-snug text-text-muted">{text}</p>
      <div className="mt-3 flex flex-col gap-1 text-sm">
        <FieldLabel htmlFor={fieldId} label="Motivo de la revocación" hint="Se guarda en el historial junto con el cambio; entre 1 y 200 caracteres." />
        <textarea id={fieldId} required maxLength={200} rows={3} value={reason}
          onChange={(event) => onChange(event.target.value)}
          className={`${FOCUS} min-h-11 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm`} />
      </div>
      {problem !== undefined && <p role="alert" className="mt-3 rounded-lg bg-error-bg p-3 text-sm">{problem}</p>}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button ref={cancelRef} type="button" className={buttonClass} disabled={busy} onClick={onCancel}>Cancelar</button>
        <button type="button" className={uiButton("danger")} disabled={busy || reason.trim() === ""} onClick={onConfirm}>
          {busy ? "Guardando…" : "Revocar y guardar"}
        </button>
      </div>
    </div>
  </div>, document.body);
}
