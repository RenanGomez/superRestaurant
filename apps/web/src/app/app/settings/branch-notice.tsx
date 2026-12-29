import Link from "next/link";
import type { ReactNode } from "react";

import type { BranchMembershipSummaryV1 } from "@super-restaurant/shared-types";

import { uiButton } from "../../../lib/ui-classes";

/** Explains why a section that needs a branch cannot show its content. */
export function BranchNotice({ memberships, retryHref }: {
  readonly memberships: readonly BranchMembershipSummaryV1[] | undefined;
  readonly retryHref: string;
}): ReactNode {
  if (memberships === undefined) {
    return (
      <div role="alert" className="grid justify-items-start gap-2 rounded-lg bg-error-bg p-3 text-sm text-text">
        <p>No se pudo verificar tu acceso a las sucursales.</p>
        {/* A full load, so the server reads the memberships again. */}
        <a href={retryHref} className={uiButton("secondary", "inline-flex items-center")}>Reintentar</a>
      </div>
    );
  }
  if (memberships.length === 0) return <p role="status" className="text-sm text-text-muted">Tu cuenta no tiene sucursales asignadas. Contacta a un administrador de tu restaurante.</p>;
  return (
    <div className="grid justify-items-start gap-2">
      <p role="status" className="text-sm text-text-muted">No hay una sucursal seleccionada.</p>
      <Link href="/app" className={uiButton("secondary", "inline-flex items-center")}>Elegir sucursal</Link>
    </div>
  );
}
