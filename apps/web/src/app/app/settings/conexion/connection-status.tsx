"use client";

import type { ReactNode } from "react";

import type { BranchScope } from "@super-restaurant/shared-types";

import { SyncStatusBar } from "../../../../components/sync-status-bar";
import { useKeepBackTrail } from "../../trail-link";

export function ConnectionStatus({ scope, timeZone }: { readonly scope: BranchScope; readonly timeZone: string | undefined }): ReactNode {
  return <SyncStatusBar scope={scope} timeZone={timeZone} initialServerReachable initialConfirmedAt={null} onOpenSync={useKeepBackTrail()} />;
}
