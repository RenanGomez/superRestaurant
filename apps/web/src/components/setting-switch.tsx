"use client";

import { useCallback, useEffect, useId, useReducer, useRef, type ReactNode } from "react";

import { INITIAL_SETTING_SWITCH, reduceSettingSwitch } from "../lib/setting-switch";
import { uiButton } from "../lib/ui-classes";

export type SettingResult = { readonly ok: true; readonly checked: boolean } | { readonly ok: false; readonly message: string };

/** One user intent; a retry reuses it so the server replays the change instead of applying it twice. */
export interface SettingAttempt {
  readonly eventId: string;
  readonly idempotencyKey: string;
  readonly occurredAt: string;
}

export interface SettingSwitchProps {
  readonly label: string;
  /** Text under the label; receives the confirmed value, `null` while it is unknown. */
  readonly description: (checked: boolean | null) => ReactNode;
  /** Read once on mount and again from «Reintentar». */
  readonly load: () => Promise<SettingResult>;
  readonly save: (next: boolean, attempt: SettingAttempt) => Promise<SettingResult>;
}

/** On/off setting saved on the server. Remount it (`key`) when what it configures changes. */
export function SettingSwitch({ label, description, load, save }: SettingSwitchProps): ReactNode {
  const [state, dispatch] = useReducer(reduceSettingSwitch, INITIAL_SETTING_SWITCH);
  const busy = useRef(false);
  const lastSave = useRef<{ readonly next: boolean; readonly attempt: SettingAttempt }>(undefined);
  const labelId = useId();
  const descriptionId = useId();

  const run = useCallback(async (started: "load-started" | "save-started", request: () => Promise<SettingResult>): Promise<void> => {
    if (busy.current) return;
    busy.current = true;
    dispatch({ type: started });
    const fallback = started === "save-started" ? "No se pudo confirmar el cambio." : "No se pudo leer la configuración.";
    try {
      const result = await request();
      dispatch(result.ok ? { type: "confirmed", value: result.checked } : { type: "failed", message: result.message });
    } catch {
      dispatch({ type: "failed", message: fallback });
    } finally {
      busy.current = false;
    }
  }, []);

  // Only on mount: `load` is usually a new function on every render of the caller.
  useEffect(() => { void run("load-started", load); }, []);

  const locked = state.value === null || state.phase !== "idle";
  const toggle = (): void => {
    if (locked) return;
    const next = !state.value;
    const attempt = { eventId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(), occurredAt: new Date().toISOString() };
    lastSave.current = { next, attempt };
    void run("save-started", () => save(next, attempt));
  };
  const retry = (): void => {
    const pending = lastSave.current;
    if (state.failure?.operation === "save" && pending !== undefined) void run("save-started", () => save(pending.next, pending.attempt));
    else void run("load-started", load);
  };

  return (
    <div className="grid gap-2">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p id={labelId} className="text-sm font-semibold text-text">{label}</p>
          <p id={descriptionId} className="text-sm text-text-muted">{description(state.value)}</p>
        </div>
        {/* aria-disabled, not disabled: the focus stays on the switch while it saves. */}
        <button type="button" role="switch" aria-checked={state.value === true} aria-labelledby={labelId} aria-describedby={descriptionId}
          aria-disabled={locked} aria-busy={state.phase !== "idle"} onClick={toggle}
          className="inline-flex h-11 w-14 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-60">
          <span aria-hidden="true" className={`relative h-6 w-11 rounded-full transition-colors motion-reduce:transition-none ${state.value === true ? "bg-accent" : "bg-text-muted"}`}>
            <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white transition-transform motion-reduce:transition-none ${state.value === true ? "translate-x-5" : ""}`} />
          </span>
        </button>
      </div>
      <p role="status" className="text-xs text-text-muted empty:hidden">
        {state.phase === "loading" ? "Cargando…" : state.phase === "saving" ? "Guardando…" : ""}
      </p>
      {state.failure !== null && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-error-bg p-3">
          <p role="alert" className="min-w-0 text-sm text-text">{state.failure.message}</p>
          <button type="button" className={uiButton()} onClick={retry}>Reintentar</button>
        </div>
      )}
    </div>
  );
}
