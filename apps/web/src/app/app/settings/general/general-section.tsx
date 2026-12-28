import Link from "next/link";
import type { ReactNode } from "react";

import { uiButton } from "../../../../lib/ui-classes";
import { getActiveBranch } from "../active-branch";
import { BranchNotice } from "../branch-notice";
import { SETTINGS_HEADING, SETTINGS_PANEL } from "../styles";

export async function GeneralSection(): Promise<ReactNode> {
  const { memberships, membership } = await getActiveBranch();
  return (
    <section className={SETTINGS_PANEL} aria-labelledby="settings-general-title">
      <h2 id="settings-general-title" className={SETTINGS_HEADING}>General</h2>
      {membership === undefined
        ? <BranchNotice memberships={memberships} retryHref="/app/settings/general" />
        : <>
          <dl className="grid gap-2 text-sm">
            <div><dt className="text-xs text-text-muted">Restaurante</dt><dd className="break-words font-semibold text-text">{membership.restaurantName}</dd></div>
            <div><dt className="text-xs text-text-muted">Sucursal activa</dt><dd className="break-words font-semibold text-text">{membership.branchName}</dd></div>
          </dl>
          {(memberships?.length ?? 0) > 1 && <Link href="/app?change=1" className={uiButton("secondary", "inline-flex items-center justify-self-start")}>Cambiar sucursal</Link>}
        </>}
    </section>
  );
}
