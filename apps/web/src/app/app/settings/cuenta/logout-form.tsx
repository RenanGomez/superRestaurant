"use client";

import { useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";

import { uiButton } from "../../../../lib/ui-classes";
import { hasUnsavedChanges } from "../../../../lib/unsaved-changes";
import { logoutAction } from "../../actions";

function SubmitButton({ confirming }: { readonly confirming: boolean }): ReactNode {
  const { pending } = useFormStatus();
  return <button type="submit" className={uiButton("danger")} disabled={pending}>
    {pending ? "Cerrando sesión…" : confirming ? "Cerrar sesión sin guardar" : "Cerrar sesión"}
  </button>;
}

/** Signing out asks first only when some screen still holds unsaved edits. */
export function LogoutForm(): ReactNode {
  const [confirming, setConfirming] = useState(false);
  return (
    <form action={logoutAction} className="grid gap-2"
      onSubmit={(event) => {
        if (confirming || !hasUnsavedChanges()) return;
        event.preventDefault();
        setConfirming(true);
      }}>
      {confirming && <p role="alert" className="rounded-lg bg-error-bg p-3 text-sm text-text">Hay cambios sin guardar. Si cierras sesión ahora, se perderán.</p>}
      <div className="flex flex-wrap gap-2">
        <SubmitButton confirming={confirming} />
        {confirming && <button type="button" className={uiButton()} onClick={() => setConfirming(false)}>Quedarme</button>}
      </div>
    </form>
  );
}
