"use client";

export function CaptureShortcuts() {
  return <details className="rounded-xl border border-border bg-surface p-4 sm:p-5">
    <summary className="flex min-h-11 cursor-pointer items-center font-semibold focus-visible:outline-2 focus-visible:outline-accent">Atajos</summary>
    <ul className="mt-2 grid gap-2 text-sm">
      <li><kbd>Alt</kbd>+<kbd>N</kbd> — Ir a Captura y enfocar el buscador de cliente.</li>
      <li><kbd>Ctrl</kbd>+<kbd>K</kbd> o <kbd>Alt</kbd>+<kbd>K</kbd> — Enfocar la búsqueda de cliente.</li>
      <li><kbd>Esc</kbd> — Cerrar la lista, la hoja o el diálogo abierto; si no hay nada abierto, quitar el foco del campo.</li>
      <li><kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>R</kbd> — Volver a la bandeja.</li>
    </ul>
  </details>;
}
