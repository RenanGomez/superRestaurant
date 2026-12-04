"use client";

import type { BranchMemberV1, BranchScope, MembershipRoleCode } from "@super-restaurant/shared-types";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";

import { uiButton } from "../../../lib/ui-classes";
import { STAFF_ROLE_OPTIONS, STAFF_UNAVAILABLE_MESSAGE, staffRoleLabel } from "../../../lib/staff";
import type { StaffFailureCode, StaffListResult, StaffMutationResult } from "./actions";

interface StaffPanelProps {
  readonly actions: {
    readonly create: (input: unknown) => Promise<StaffMutationResult>;
    readonly deactivate: (input: unknown) => Promise<StaffMutationResult>;
    readonly load: (scope: BranchScope) => Promise<StaffListResult>;
    readonly resetPassword: (input: unknown) => Promise<StaffMutationResult>;
  };
  readonly branchName: string;
  readonly canManage: boolean;
  readonly initialError: StaffFailureCode | undefined;
  readonly initialMembers: readonly BranchMemberV1[] | undefined;
  readonly scope: BranchScope;
}

type DialogState =
  | Readonly<{ readonly kind: "deactivate"; readonly member: BranchMemberV1; readonly title: string }>
  | Readonly<{ readonly kind: "reset"; readonly member: BranchMemberV1; readonly title: string }>;

type Feedback = Readonly<{ readonly text: string; readonly tone: "error" | "info" | "success" }>;

const panelClass = "min-w-0 rounded-xl border border-border bg-surface p-4 sm:p-5";
const inputClass = "min-h-11 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-accent";
const labelClass = "flex flex-col gap-1 text-sm font-medium";
const chipClass = "rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold text-accent";

const FAILURE_TEXT: Readonly<Record<StaffFailureCode, string>> = {
  denied: "Tu rol ya no permite esta operación. Vuelve a iniciar sesión o consulta al responsable.",
  invalid: "Revisa los datos del formulario e inténtalo de nuevo.",
  not_available: STAFF_UNAVAILABLE_MESSAGE,
  unavailable: "No se pudo conectar con el servidor. Revisa la conexión e inténtalo de nuevo.",
};

export function StaffPanel({ actions, branchName, canManage, initialError, initialMembers, scope }: StaffPanelProps): ReactNode {
  const [members, setMembers] = useState<readonly BranchMemberV1[] | undefined>(initialMembers);
  const [listFailure, setListFailure] = useState<StaffFailureCode | undefined>(initialError);
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState<MembershipRoleCode>("waiter");
  const [initialPassword, setInitialPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>();
  const [dialog, setDialog] = useState<DialogState>();
  const [dialogPassword, setDialogPassword] = useState("");
  const [dialogReason, setDialogReason] = useState("");
  const [dialogError, setDialogError] = useState<string>();
  const emailId = useId();
  const displayNameId = useId();
  const roleId = useId();
  const passwordId = useId();
  const dialogTitleId = useId();
  const dialogPasswordId = useId();
  const dialogReasonId = useId();
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (dialog === undefined) return undefined;
    confirmRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") closeDialog();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [dialog]);

  async function refresh(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setListFailure(undefined);
    try {
      const result = await actions.load(scope);
      if (result.ok) {
        setMembers(result.value);
      } else {
        setListFailure(result.code);
      }
    } catch {
      setListFailure("unavailable");
    } finally {
      setBusy(false);
    }
  }

  async function submitCreate(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy || !canManage) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      const result = await actions.create({ displayName, email, initialPassword, role });
      setInitialPassword("");
      setFeedback(result.ok
        ? { tone: "success", text: "Empleado creado. Pídele cambiar la contraseña al primer ingreso." }
        : { tone: result.code === "not_available" ? "info" : "error", text: FAILURE_TEXT[result.code] });
      if (result.ok) {
        setEmail("");
        setDisplayName("");
        await refresh();
      }
    } catch {
      setInitialPassword("");
      setFeedback({ tone: "error", text: FAILURE_TEXT.unavailable });
    } finally {
      setBusy(false);
    }
  }

  function openDeactivate(member: BranchMemberV1): void {
    setDialogReason("");
    setDialogError(undefined);
    setDialog({ kind: "deactivate", member, title: "Desactivar empleado" });
  }

  function openReset(member: BranchMemberV1): void {
    setDialogPassword("");
    setDialogError(undefined);
    setDialog({ kind: "reset", member, title: "Restablecer contraseña" });
  }

  function closeDialog(): void {
    setDialog(undefined);
    setDialogPassword("");
    setDialogReason("");
    setDialogError(undefined);
  }

  async function confirmDialog(): Promise<void> {
    if (dialog === undefined || busy) return;
    setBusy(true);
    setDialogError(undefined);
    try {
      const result = dialog.kind === "deactivate"
        ? await actions.deactivate({ reason: dialogReason, userId: dialog.member.userId })
        : await actions.resetPassword({ initialPassword: dialogPassword, userId: dialog.member.userId });
      if (result.ok) {
        closeDialog();
        setFeedback({ tone: "success", text: dialog.kind === "deactivate" ? "Empleado desactivado." : "Contraseña restablecida." });
        await refresh();
      } else {
        setDialogError(FAILURE_TEXT[result.code]);
      }
    } catch {
      setDialogError(FAILURE_TEXT.unavailable);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-5">
      {feedback !== undefined && (
        <p
          role={feedback.tone === "error" ? "alert" : "status"}
          className={`rounded-xl border p-4 text-sm ${feedback.tone === "error" ? "border-error bg-error-bg text-error" : feedback.tone === "success" ? "border-success bg-success-bg text-text" : "border-border bg-surface text-text-muted"}`}
        >{feedback.text}</p>
      )}

      <section aria-labelledby={`${emailId}-create`} className={panelClass}>
        <h2 id={`${emailId}-create`} className="font-heading text-lg font-bold">Nuevo empleado</h2>
        <p className="mt-1 text-sm text-text-muted">
          Alta de personal en {branchName}. La contraseña inicial la escribe el responsable; se mantiene enmascarada y no se registra en la bitácora.
        </p>
        {canManage ? (
          <form onSubmit={(event) => { void submitCreate(event); }} className="mt-4 grid gap-4 sm:grid-cols-2">
            <label htmlFor={emailId} className={labelClass}>Correo
              <input id={emailId} className={inputClass} type="email" autoComplete="off" required value={email}
                onChange={(event) => setEmail(event.target.value)} placeholder="empleado@restaurante.test" />
            </label>
            <label htmlFor={displayNameId} className={labelClass}>Nombre (opcional)
              <input id={displayNameId} className={inputClass} type="text" autoComplete="off" maxLength={120} value={displayName}
                onChange={(event) => setDisplayName(event.target.value)} placeholder="Nombre visible" />
            </label>
            <label htmlFor={roleId} className={labelClass}>Rol
              <select id={roleId} className={inputClass} value={role} onChange={(event) => setRole(event.target.value as MembershipRoleCode)}>
                {STAFF_ROLE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            <label htmlFor={passwordId} className={labelClass}>Contraseña inicial
              <input id={passwordId} className={inputClass} type="password" autoComplete="new-password" minLength={12} required value={initialPassword}
                onChange={(event) => setInitialPassword(event.target.value)} />
              <span className="text-xs font-normal text-text-muted">Mínimo 12 caracteres. El servidor pedirá cambiarla al primer ingreso.</span>
            </label>
            <div className="sm:col-span-2">
              <button type="submit" className={uiButton("primary", "w-full sm:w-auto")} disabled={busy}>
                {busy ? "Procesando…" : "Crear empleado"}
              </button>
            </div>
          </form>
        ) : (
          <p className="mt-3 text-sm text-text-muted">Tu rol puede consultar al personal, pero solo un dueño o administrador puede darlo de alta, desactivarlo o restablecer contraseñas.</p>
        )}
      </section>

      <section aria-labelledby={`${emailId}-list`} className={panelClass}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id={`${emailId}-list`} className="font-heading text-lg font-bold">Empleados activos</h2>
            <p className="mt-1 text-sm text-text-muted">Solo miembros activos de {branchName}.</p>
          </div>
          <button type="button" className={uiButton("secondary")} onClick={() => { void refresh(); }} disabled={busy}>
            {busy ? "Actualizando…" : "Actualizar"}
          </button>
        </div>

        {members === undefined ? (
          <div className="mt-4 rounded-lg border border-border bg-bg p-4">
            <p role="alert" className="text-sm text-text">
              {FAILURE_TEXT[listFailure ?? "unavailable"]}
            </p>
            <button type="button" className={uiButton("secondary", "mt-3")} onClick={() => { void refresh(); }} disabled={busy}>Reintentar</button>
          </div>
        ) : members.length === 0 ? (
          <p className="mt-4 rounded-lg border border-border bg-bg p-4 text-sm text-text-muted">No hay empleados activos en esta sucursal.</p>
        ) : (
          <ul className="mt-4 flex flex-col gap-3">
            {members.map((member) => (
              <li key={member.userId} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-bg p-3">
                <div className="min-w-0">
                  <p className="break-words text-sm font-semibold">{member.displayName ?? "Sin nombre registrado"}</p>
                  <p className="break-all font-mono text-[11px] text-text-muted">{member.userId}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {member.roles.map((memberRole) => <span key={memberRole} className={chipClass}>{staffRoleLabel(memberRole)}</span>)}
                  </div>
                </div>
                {canManage && (
                  <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                    <button type="button" className={uiButton("secondary")} onClick={() => openReset(member)} disabled={busy}>Restablecer contraseña</button>
                    <button type="button" className={uiButton("danger")} onClick={() => openDeactivate(member)} disabled={busy}>Desactivar</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {dialog !== undefined && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center sm:p-6" role="presentation"
          onClick={(event) => { if (event.target === event.currentTarget) closeDialog(); }}>
          <div role="dialog" aria-modal="true" aria-labelledby={dialogTitleId}
            className="w-full max-w-md rounded-xl border border-border bg-surface p-5 shadow-xl">
            <h2 id={dialogTitleId} className="font-heading text-lg font-bold">{dialog.title}</h2>
            <p className="mt-1 break-words text-sm text-text-muted">
              {dialog.member.displayName ?? "Sin nombre registrado"} · <span className="font-mono text-[11px] break-all">{dialog.member.userId}</span>
            </p>

            {dialog.kind === "deactivate" ? (
              <label htmlFor={dialogReasonId} className={`${labelClass} mt-4`}>Motivo (opcional)
                <input id={dialogReasonId} className={inputClass} type="text" maxLength={200} value={dialogReason}
                  onChange={(event) => setDialogReason(event.target.value)} placeholder="Baja, cambio de sucursal…" />
              </label>
            ) : (
              <label htmlFor={dialogPasswordId} className={`${labelClass} mt-4`}>Nueva contraseña inicial
                <input id={dialogPasswordId} className={inputClass} type="password" autoComplete="new-password" minLength={12}
                  value={dialogPassword} onChange={(event) => setDialogPassword(event.target.value)} />
                <span className="text-xs font-normal text-text-muted">Mínimo 12 caracteres. Se mantiene enmascarada y no se registra.</span>
              </label>
            )}

            {dialogError !== undefined && <p role="alert" className="mt-3 rounded-lg border border-error bg-error-bg p-3 text-sm text-error">{dialogError}</p>}
            <p className="mt-3 text-xs text-text-muted">
              {dialog.kind === "deactivate" ? "El empleado dejará de poder operar en esta sucursal. El historial se conserva." : "La persona deberá cambiar esta contraseña al iniciar sesión."}
            </p>

            <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-end">
              <button type="button" className={uiButton("secondary")} onClick={closeDialog} disabled={busy}>Cancelar</button>
              <button ref={confirmRef} type="button"
                className={uiButton(dialog.kind === "deactivate" ? "danger" : "primary")}
                onClick={() => { void confirmDialog(); }}
                disabled={busy || (dialog.kind === "reset" && dialogPassword === "")}>
                {busy ? "Procesando…" : dialog.kind === "deactivate" ? "Desactivar" : "Restablecer"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
