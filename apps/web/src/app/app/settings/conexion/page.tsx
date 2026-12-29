import type { ReactNode } from "react";

import { getServerEnv } from "../../../../env";
import { readBranchTimeZone } from "../../../../lib/deliveries";
import { getActiveBranch } from "../active-branch";
import { BranchNotice } from "../branch-notice";
import { SETTINGS_HEADING, SETTINGS_PANEL } from "../styles";
import { ConnectionStatus } from "./connection-status";

export default async function ConnectionSettingsPage(): Promise<ReactNode> {
  const { accessToken, memberships, membership } = await getActiveBranch();
  return (
    <section className={SETTINGS_PANEL} aria-labelledby="settings-connection-title">
      <h2 id="settings-connection-title" className={SETTINGS_HEADING}>Conexión</h2>
      {membership === undefined
        ? <BranchNotice memberships={memberships} retryHref="/app/settings/conexion" />
        : <ConnectionStatus scope={membership.scope} timeZone={await readBranchTimeZone(accessToken, getServerEnv().apiBaseUrl, membership.scope)} />}
    </section>
  );
}
