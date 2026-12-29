"use client";

import Link from "next/link";
import type { ComponentProps, MouseEvent, ReactNode } from "react";

import { useNavigationTrail } from "./navigation-trail";

/** Click handler for a link whose destination must be able to return here with the back arrow. */
export function useKeepBackTrail(): (event: MouseEvent<HTMLAnchorElement>) => void {
  const { markPushNavigation } = useNavigationTrail();
  return (event) => {
    // A modified click opens another tab: this one does not navigate.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    markPushNavigation();
  };
}

export function TrailLink(props: Omit<ComponentProps<typeof Link>, "onClick">): ReactNode {
  return <Link {...props} onClick={useKeepBackTrail()} />;
}
