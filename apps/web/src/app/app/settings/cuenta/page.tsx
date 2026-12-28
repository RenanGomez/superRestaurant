import type { ReactNode } from "react";

import { getRequestUser } from "../../../../lib/request-context";
import { SETTINGS_HEADING, SETTINGS_PANEL } from "../styles";
import { LogoutForm } from "./logout-form";

export default async function AccountSettingsPage(): Promise<ReactNode> {
  const user = await getRequestUser();
  return (
    <section className={SETTINGS_PANEL} aria-labelledby="settings-account-title">
      <h2 id="settings-account-title" className={SETTINGS_HEADING}>Cuenta</h2>
      <dl className="text-sm">
        <dt className="text-xs text-text-muted">Correo</dt>
        <dd className="break-all font-semibold text-text">{user?.email ?? "No disponible"}</dd>
      </dl>
      <LogoutForm />
    </section>
  );
}
