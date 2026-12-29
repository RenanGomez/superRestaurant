import { redirect } from "next/navigation";

import { getRequestSession, getRequestSystemAdminAccess } from "../../../lib/request-context";
import { visibleSettingsSections, type SettingsSection } from "../../../lib/settings-sections";

/** UI hint only: the API authorizes system administration on every call. */
export async function getVisibleSettingsSections(): Promise<readonly SettingsSection[]> {
  const session = await getRequestSession();
  if (session === null) redirect("/login");
  return visibleSettingsSections(await getRequestSystemAdminAccess(session.access_token));
}
