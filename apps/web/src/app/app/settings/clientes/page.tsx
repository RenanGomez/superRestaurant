import { rolesGrantPermission } from "@super-restaurant/shared-types";
import type { ReactNode } from "react";

import { getActiveBranch } from "../active-branch";
import { BranchNotice } from "../branch-notice";
import { SETTINGS_HEADING, SETTINGS_PANEL } from "../styles";
import { MarketingConsentSwitch } from "./marketing-consent-switch";

export default async function CustomerSettingsPage(): Promise<ReactNode> {
  const { memberships, membership } = await getActiveBranch();
  return (
    <section className={SETTINGS_PANEL} aria-labelledby="settings-customers-title">
      <h2 id="settings-customers-title" className={SETTINGS_HEADING}>Clientes</h2>
      <p className="text-sm text-text-muted">Define qué se pide a tus clientes en su ficha.</p>
      {membership === undefined
        ? <BranchNotice memberships={memberships} retryHref="/app/settings/clientes" />
        // UI hint only (owner, admin, manager); the server action and the API decide.
        : !rolesGrantPermission(membership.roles, "branch.settings.manage")
          ? <p role="status" className="text-sm text-text-muted">Sólo propietario, administrador o gerente pueden cambiar el consentimiento de marketing.</p>
          : <MarketingConsentSwitch key={`${membership.scope.restaurantId}:${membership.scope.branchId}`}
            restaurantId={membership.scope.restaurantId} branchId={membership.scope.branchId} />}
    </section>
  );
}
