"use client";

import type { BranchScope, CustomerConsentStateV1 } from "@super-restaurant/shared-types";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { FieldLabel } from "../../../components/field-hint";
import {
  CONSENT_CHANNEL_LABELS,
  buildConsentView,
  normalizeConsentReason,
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
const messages: Readonly<Record<CustomerConsentFailure, string>> = Object.freeze({
  conflict: "El consentimiento cambió en otra estación. Recarga el panel y revisa el estado vigente.",
  denied: "Tu rol no permite administrar el consentimiento de marketing. Solicita acceso al responsable.",
  invalid: "Los datos enviados no son válidos. Recarga el panel e inténtalo de nuevo.",
  unavailable: "No se pudo confirmar el resultado. Mantén esta página abierta y reintenta para confirmar el estado.",
});

export function CustomerConsentPanel({ scope, customerId, deviceId, readAction, saveAction }: CustomerConsentPanelProps): ReactNode {
  const [panel, setPanel] = useState<PanelState>({ kind: "loading" });
  const [loadingMore, setLoadingMore] = useState(false);
  const [savingChannel, setSavingChannel] = useState<ConsentChannel>();
  const [actionError, setActionError] = useState<CustomerConsentFailure>();
  const [notice, setNotice] = useState("");
  const [revoking, setRevoking] = useState<ConsentChannel>();
  const [reason, setReason] = useState("");
  const [reasonProblem, setReasonProblem] = useState<string>();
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

  return <section aria-labelledby="customer-consent-title" aria-busy={busy}
    className="min-w-0 rounded-xl border border-border bg-surface p-4 sm:p-5">
    <h2 id="customer-consent-title" className="font-heading text-lg font-semibold">Consentimiento de marketing</h2>
    <p className="mt-1 text-sm text-text-muted">Se registra para toda la empresa, no por sucursal. Cada cambio queda en el historial con su motivo.</p>

    {notice !== "" && <p role="status" className="mt-3 rounded-lg border border-border bg-bg p-3 text-sm">{notice}</p>}
    {actionError !== undefined && actionError !== "denied" && <div role="alert"
      className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-error-bg p-3 text-sm">
      <p>{messages[actionError]}</p>
      <button type="button" disabled={busy} className={buttonClass} onClick={() => { setActionError(undefined); void reload(false); }}>Reintentar</button>
    </div>}

    {panel.kind === "loading" && <p role="status" className="mt-3 text-sm text-text-muted">Cargando consentimiento…</p>}

    {panel.kind === "error" && <div className="mt-3" role="alert">
      <p className="text-sm">{messages[panel.error]}</p>
      {panel.error !== "denied" && <button type="button" className={`${buttonClass} mt-3`} onClick={() => void reload(false)}>Reintentar</button>}
    </div>}

    {view !== null && <ul className="mt-4 grid min-w-0 gap-3 sm:grid-cols-3">
      {view.channels.map((channel) => <li key={channel.channel} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3">
        <p className="font-semibold">{channel.label}</p>
        <p className={`text-sm font-medium ${channel.contactable ? "text-accent" : "text-text-muted"}`}>{channel.statusLabel}</p>
        <p className="text-xs text-text-muted">Último cambio: {channel.lastEventAt}</p>
        <p className="text-xs leading-snug text-text-muted">{channel.text}</p>
        <button type="button" disabled={busy} className={`${buttonClass} mt-auto`}
          onClick={() => { if (channel.contactable) requestRevoke(channel.channel); else void save(channel.channel, "granted"); }}>
          {savingChannel === channel.channel
            ? "Guardando…"
            : channel.contactable ? "Revocar" : "Otorgar"}
        </button>
      </li>)}
    </ul>}

    {view !== null && <div className="mt-5">
      <h3 className="font-heading text-base font-semibold">Historial de consentimiento</h3>
      {view.empty
        ? <p className="mt-2 text-sm text-text-muted">Sin eventos registrados para este cliente.</p>
        : <ul className="mt-2 flex flex-col gap-2">
          {view.events.map((event) => <li key={event.id} className="min-w-0 rounded-lg border border-border p-3 text-sm">
            <p className="font-medium">{event.registeredAt} · {event.channelLabel} · {event.stateLabel}</p>
            <p className="text-xs text-text-muted">{event.textLabel}{event.reason === null ? "" : ` · Motivo: ${event.reason}`}</p>
          </li>)}
        </ul>}
      {view.nextCursor !== null && <button type="button" disabled={busy} className={`${buttonClass} mt-3`}
        onClick={() => void loadMore(view.nextCursor ?? "")}>
        {loadingMore ? "Cargando más…" : "Cargar más"}
      </button>}
    </div>}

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

  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-[oklch(10%_0.02_250_/_.45)] p-4 sm:items-center"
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
  </div>;
}
