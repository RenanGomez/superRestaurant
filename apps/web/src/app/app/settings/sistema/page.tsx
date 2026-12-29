import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";

import { getRequestSession, getRequestSystemAdminAccess } from "../../../../lib/request-context";
import { uiButton } from "../../../../lib/ui-classes";
import { TrailLink } from "../../trail-link";
import { SETTINGS_HEADING, SETTINGS_PANEL } from "../styles";

export default async function SystemSettingsPage(): Promise<ReactNode> {
  const session = await getRequestSession();
  if (session === null) redirect("/login");
  if (!await getRequestSystemAdminAccess(session.access_token)) notFound();
  return (
    <section className={SETTINGS_PANEL} aria-labelledby="settings-system-title">
      <h2 id="settings-system-title" className={SETTINGS_HEADING}>Sistema</h2>
      <p className="text-sm text-text-muted">Alta y baja de restaurantes en la plataforma.</p>
      <TrailLink href="/app/system-admin/restaurants" className={uiButton("secondary", "inline-flex items-center justify-self-start")}>Administración del sistema</TrailLink>
    </section>
  );
}
