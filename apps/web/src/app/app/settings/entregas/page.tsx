import type { ReactNode } from "react";

import { uiButton } from "../../../../lib/ui-classes";
import { TrailLink } from "../../trail-link";
import { getActiveBranch } from "../active-branch";
import { BranchNotice } from "../branch-notice";
import { SETTINGS_HEADING, SETTINGS_PANEL } from "../styles";
import { CoverageSwitch } from "./coverage-switch";

/** UI hint only (mirrors the zones screen); the server action and the API decide. */
const COVERAGE_ROLES = new Set(["owner", "admin", "manager"]);

export default async function DeliverySettingsPage(): Promise<ReactNode> {
  const { memberships, membership } = await getActiveBranch();
  return (
    <section className={SETTINGS_PANEL} aria-labelledby="settings-delivery-title">
      <h2 id="settings-delivery-title" className={SETTINGS_HEADING}>Entregas</h2>
      {membership === undefined
        ? <BranchNotice memberships={memberships} retryHref="/app/settings/entregas" />
        : !membership.roles.some((role) => COVERAGE_ROLES.has(role))
          ? <p role="status" className="text-sm text-text-muted">Sólo propietario, administrador o gerente pueden cambiar la cobertura de entrega de esta sucursal.</p>
          : <>
            <p className="text-sm text-text-muted">{membership.branchName} · configuración para esta sucursal</p>
            <CoverageSwitch key={`${membership.scope.restaurantId}:${membership.scope.branchId}`}
              restaurantId={membership.scope.restaurantId} branchId={membership.scope.branchId} />
            <TrailLink href="/app/delivery-zones" className={uiButton("secondary", "inline-flex items-center justify-self-start")}>Administrar zonas de entrega</TrailLink>
          </>}
    </section>
  );
}
