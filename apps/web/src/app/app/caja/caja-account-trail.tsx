"use client";

import { useEffect, type ReactNode } from "react";
import { useNavigationTrail } from "../navigation-trail";

/** Adds the open account as the last breadcrumb under Caja while its checkout view is mounted. */
export function CajaAccountTrail({ label, href }: {
  readonly label: string | undefined;
  readonly href: string | undefined;
}): ReactNode {
  const { setTrailChild, clearTrailChild } = useNavigationTrail();
  useEffect(() => {
    if (label === undefined) {
      clearTrailChild();
      return;
    }
    setTrailChild(label, href);
    return () => { clearTrailChild(); };
  }, [clearTrailChild, href, label, setTrailChild]);
  return null;
}
