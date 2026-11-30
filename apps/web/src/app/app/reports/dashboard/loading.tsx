export default function ReportsDashboardLoading() {
  return (
    <div role="status" aria-live="polite" className="flex min-w-0 flex-1 items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-6 text-center">
        <div className="mx-auto h-10 w-10 animate-pulse motion-reduce:animate-none rounded-xl bg-[oklch(90%_0.04_230)]" />
        <p className="mt-4 font-heading text-[16px] font-semibold">Cargando tablero</p>
        <p className="mt-1 text-[13px] text-text-muted">Consultando las cifras de la semana.</p>
      </div>
    </div>
  );
}
