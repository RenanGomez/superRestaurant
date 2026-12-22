"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";

/**
 * Progressive enhancement only: the surrounding <form action={loginAction}>
 * already works without JavaScript. This client component adds an accessible
 * pending state (disabled button, updated label) while the Server Action runs.
 */
export function LoginSubmitButton(): ReactNode {
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      disabled={pending}
      aria-busy={pending}
      className="mt-1.5 h-11 rounded-lg bg-accent text-[14px] font-semibold text-white transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-70"
    >
      {pending ? "Iniciando sesión…" : "Iniciar sesión"}
    </button>
  );
}
