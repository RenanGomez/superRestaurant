import Link from "next/link";
import type { ReactNode } from "react";

import { GeneralSection } from "./general/general-section";
import { getVisibleSettingsSections } from "./visible-sections";

/** Narrow screens show the section list; wide ones show General beside the sidebar. CSS decides. */
export default async function SettingsIndexPage(): Promise<ReactNode> {
  const sections = await getVisibleSettingsSections();
  return (
    <>
      <nav aria-label="Secciones de configuración" className="grid gap-2 sm:hidden">
        {sections.map((section) => (
          <Link key={section.href} href={section.href}
            className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-text">{section.label}</span>
              <span className="block text-xs text-text-muted">{section.description}</span>
            </span>
            <span aria-hidden="true" className="text-text-muted">›</span>
          </Link>
        ))}
      </nav>
      <div className="hidden sm:block"><GeneralSection /></div>
    </>
  );
}
