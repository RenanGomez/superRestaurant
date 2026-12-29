import type { ReactNode } from "react";

import { SettingsSidebar } from "./settings-sidebar";
import { getVisibleSettingsSections } from "./visible-sections";

export const dynamic = "force-dynamic";

/** Does not depend on a selected branch: Cuenta (sign out) must always be reachable. */
export default async function SettingsLayout({ children }: { readonly children: ReactNode }): Promise<ReactNode> {
  const sections = await getVisibleSettingsSections();
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-5 p-4 sm:p-5 lg:p-8">
      <h1 className="font-heading text-2xl font-bold text-text">Configuración</h1>
      <div className="flex min-w-0 flex-col gap-5 sm:flex-row sm:items-start">
        <SettingsSidebar sections={sections} />
        <div className="min-w-0 max-w-2xl flex-1">{children}</div>
      </div>
    </div>
  );
}
