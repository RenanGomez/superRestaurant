export default function CashRegisterLoading() {
  return (
    <div role="status" aria-live="polite" className="flex min-w-0 flex-1 items-center justify-center p-6">
      <div className="w-full max-w-md rounded-xl border border-border bg-surface p-5 text-center">
        <div className="mx-auto h-10 w-10 animate-pulse rounded-lg bg-accent-soft" />
        <p className="mt-3 font-heading text-[16px] font-semibold">Verificando caja</p>
        <p className="mt-1 text-[13px] text-text-muted">Estamos consultando el estado autoritativo de la sucursal.</p>
      </div>
    </div>
  );
}
