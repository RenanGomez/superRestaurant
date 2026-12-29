"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { isCurrentSettingsSection, type SettingsSection } from "../../../lib/settings-sections";

/** Section list beside the content. `replace`: switching sections does not pile up history. */
export function SettingsSidebar({ sections }: { readonly sections: readonly SettingsSection[] }): ReactNode {
  const pathname = usePathname();
  return (
    <nav aria-label="Secciones de configuración" className="hidden w-44 shrink-0 gap-1 sm:grid lg:w-52">
      {sections.map((section) => {
        const current = isCurrentSettingsSection(pathname, section.href);
        return (
          <Link key={section.href} href={section.href} replace aria-current={current ? "page" : undefined}
            className={`flex min-h-11 items-center rounded-lg px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${current ? "bg-accent-soft font-semibold text-text" : "text-text-muted hover:bg-surface"}`}>
            {section.label}
          </Link>
        );
      })}
    </nav>
  );
}
