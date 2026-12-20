"use client";

import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { BranchScope, DeliveryZoneV1, SettlementSummaryV1, UpsertDeliveryZoneCommandV1 } from "@super-restaurant/shared-types";
import { CheckField, Field } from "../../../components/field-hint";
import { captureDeviceId } from "../../../lib/capture-workspace";
import { canonicalizeLocalities, canonicalizePostalCodes, mergeSettlementChoices, parseDeliveryFeeMinor,
  removeSettlementChoice, settlementClaimConflicts, settlementIdsOf, type SettlementChoiceV1 } from "../../../lib/delivery-zones";
import type { DeliveryActionResult } from "./actions";
import { searchSettlements } from "../settlement-search-action";
import { uiButton, uiOption } from "../../../lib/ui-classes";

const PAGE_SIZE = 10;
const panel = "rounded-xl border border-border bg-surface p-4 sm:p-5";
const button = uiButton("secondary", "px-3 text-xs lg:min-h-9");
const columnLabel = "bg-accent-soft/50 px-3 py-2 text-xs font-semibold text-text";
const cell = "flex min-w-0 items-center justify-between gap-2 sm:table-cell sm:px-3 sm:py-2";
const row = "grid grid-cols-1 gap-2 border-b border-border/70 py-3 last:border-b-0 sm:table-row sm:h-11 sm:py-0";
const badgeBase = "inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-semibold";
const iconButton = "inline-flex h-11 min-h-11 w-11 items-center justify-center rounded-lg border border-border bg-surface text-text hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 lg:h-9 lg:min-h-9 lg:w-9";
const fieldBase = "w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const input = `${fieldBase} min-h-11 lg:min-h-9`;
const textarea = `${fieldBase} min-h-24`;
const errors = { invalid: "Revisa los datos de la zona.", denied: "Tu sesión o rol ya no permite administrar zonas.",
  missing: "La zona ya no existe.", conflict: "La zona o una colonia cambió en otro dispositivo. Actualiza la lista antes de guardar.",
  unavailable: "No se pudo confirmar el resultado. Se reintentará el mismo comando." } as const;

function ChevronLeftIcon() {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6" /></svg>;
}

function ChevronRightIcon() {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6" /></svg>;
}

interface Props { readonly scope: BranchScope; readonly currency: string; readonly restaurantName: string;
  readonly branchName: string;
  readonly action: (operation: "list" | "upsert" | "quote" | "coverage-setting/read" | "coverage-setting/set", input: unknown) => Promise<DeliveryActionResult>; }

export function DeliveryZonesEditor({ scope, currency, action, restaurantName, branchName }: Props) {
  const [deviceId] = useState(() => captureDeviceId(typeof window === "undefined" ? undefined : window.localStorage,
    () => crypto.randomUUID()));
  const [zones, setZones] = useState<readonly DeliveryZoneV1[]>([]);
  const [coverageEnabled, setCoverageEnabled] = useState<boolean | null>(null);
  const [coverageBusy, setCoverageBusy] = useState(false);
  const [coverageMessage, setCoverageMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<keyof typeof errors>();
  const [pending, setPending] = useState<UpsertDeliveryZoneCommandV1>();
  const [editing, setEditing] = useState<DeliveryZoneV1>();
  const [name, setName] = useState("");
  const [postalCodes, setPostalCodes] = useState("");
  const [localities, setLocalities] = useState("");
  const [chosen, setChosen] = useState<readonly SettlementChoiceV1[]>([]);
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<readonly SettlementSummaryV1[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchMessage, setSearchMessage] = useState<string>();
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const searchContainer = useRef<HTMLDivElement>(null);
  const [postalBatch, setPostalBatch] = useState("");
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchMessage, setBatchMessage] = useState<string>();
  const [fee, setFee] = useState("");
  const [active, setActive] = useState(true);
  const [reason, setReason] = useState("");
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);
  const [page, setPage] = useState(1);
  const optionsId = useId();
  const deliveryScope = useMemo(() => ({ restaurantId: scope.restaurantId, branchId: scope.branchId }),
    [scope.restaurantId, scope.branchId]);

  async function refresh() {
    setBusy(true); setError(undefined);
    try {
      const result = await action("list", { schemaVersion: 1, scope: { kind: "branch", ...scope } });
      if (!result.ok) setError(result.error);
      else if ("zones" in result.value) { setZones(result.value.zones); setLoaded(true); }
      else setError("unavailable");
    } catch { setError("unavailable"); }
    setBusy(false);
  }

  useEffect(() => {
    void refresh();
    void action("coverage-setting/read", { schemaVersion: 1, scope: { restaurantId: scope.restaurantId, branchId: scope.branchId } })
      .then((result) => {
        if (result.ok && "enabled" in result.value) setCoverageEnabled(result.value.enabled);
        else setCoverageMessage("No se pudo leer si la cobertura por zonas está activa.");
      })
      .catch(() => setCoverageMessage("No se pudo leer si la cobertura por zonas está activa."));
  }, []);

  async function toggleCoverage(next: boolean): Promise<void> {
    if (coverageBusy) return;
    setCoverageBusy(true);
    setCoverageMessage(undefined);
    try {
      const result = await action("coverage-setting/set", {
        schemaVersion: 1, scope: { restaurantId: scope.restaurantId, branchId: scope.branchId },
        enabled: next, eventId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(),
        deviceId, occurredAt: new Date().toISOString(),
      });
      if (!result.ok) {
        setCoverageMessage(result.error === "denied" ? "Tu rol ya no permite cambiar esta configuración." : "No se pudo guardar la configuración de cobertura.");
      } else if ("enabled" in result.value) {
        setCoverageEnabled(result.value.enabled);
      } else {
        setCoverageMessage("No se pudo guardar la configuración de cobertura.");
      }
    } catch {
      setCoverageMessage("No se pudo guardar la configuración de cobertura.");
    } finally {
      setCoverageBusy(false);
    }
  }

  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) { setOptions([]); setSearching(false); setSearchMessage(undefined); return; }
    let cancelled = false;
    setSearching(true); setSearchMessage(undefined);
    const timeout = window.setTimeout(() => {
      void searchSettlements({ schemaVersion: 1, scope: deliveryScope, query: text, postalCode: null, limit: 20 })
        .then((reply) => {
          if (cancelled) return;
          if (!reply.ok) {
            setOptions([]);
            setSearchMessage(reply.error === "denied" ? "Tu sesión ya no permite buscar colonias." : "No se pudo buscar colonias. Reintenta.");
            return;
          }
          setOptions(reply.value.settlements);
        })
        .catch(() => { if (!cancelled) { setOptions([]); setSearchMessage("No se pudo buscar colonias. Reintenta."); } })
        .finally(() => { if (!cancelled) setSearching(false); });
    }, 500);
    return () => { cancelled = true; window.clearTimeout(timeout); };
  }, [deliveryScope, query]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (searchContainer.current !== null && event.target instanceof Node && !searchContainer.current.contains(event.target)) {
        setOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  function onQueryKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === "Escape") {
      if (open) { event.preventDefault(); setOpen(false); setActiveIndex(-1); }
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (options.length === 0) return;
      event.preventDefault();
      setOpen(true);
      setActiveIndex((current) => event.key === "ArrowDown"
        ? (current < options.length - 1 ? current + 1 : 0)
        : (current > 0 ? current - 1 : options.length - 1));
      return;
    }
    if (event.key === "Enter" && open && activeIndex >= 0) {
      const activeOption = options[activeIndex];
      if (activeOption !== undefined) { event.preventDefault(); toggleSettlement(activeOption); }
    }
  }

  function select(zone?: DeliveryZoneV1) {
    setEditing(zone); setName(zone?.name ?? ""); setPostalCodes(zone?.postalCodes.join(", ") ?? "");
    setLocalities(zone?.localities.join(", ") ?? ""); setFee(zone === undefined ? "" : (zone.feeMinor / 100).toFixed(2));
    const detailsById = new Map((zone?.settlements ?? []).map((settlement) => [settlement.settlementId, settlement] as const));
    setChosen((zone?.settlementIds ?? []).map((settlementId) => {
      const detail = detailsById.get(settlementId);
      return detail === undefined
        ? { settlementId, name: "Colonia sin nombre", postalCode: "" }
        : { settlementId, name: detail.name, postalCode: detail.postalCode };
    }));
    setQuery(""); setOptions([]); setSearching(false); setSearchMessage(undefined);
    setOpen(false); setActiveIndex(-1);
    setPostalBatch(""); setBatchBusy(false); setBatchMessage(undefined);
    setActive(zone?.active ?? true); setReason(""); setConfirmDeactivate(false); setError(undefined);
  }

  function toggleSettlement(settlement: SettlementSummaryV1): void {
    setChosen((current) => current.some((choice) => choice.settlementId === settlement.settlementId)
      ? removeSettlementChoice(current, settlement.settlementId)
      : mergeSettlementChoices(current, [settlement]));
  }

  async function addPostalCodeSettlements(): Promise<void> {
    const postal = postalBatch.trim();
    if (!/^[0-9]{5}$/u.test(postal)) { setBatchMessage("Escribe un código postal de 5 dígitos."); return; }
    setBatchBusy(true); setBatchMessage(undefined);
    try {
      const reply = await searchSettlements({ schemaVersion: 1, scope: deliveryScope, query: null, postalCode: postal, limit: 50 });
      if (!reply.ok) {
        setBatchMessage(reply.error === "denied" ? "Tu sesión ya no permite buscar colonias." : "No se pudo leer el código postal. Reintenta.");
        return;
      }
      if (reply.value.settlements.length === 0) { setBatchMessage(`No hay colonias registradas para el CP ${postal}.`); return; }
      setChosen((current) => mergeSettlementChoices(current, reply.value.settlements));
      setBatchMessage(reply.value.settlements.length >= 50
        ? `Se agregaron 50 colonias del CP ${postal}; puede haber más, búscalas por nombre.`
        : `Se agregaron ${reply.value.settlements.length} colonias del CP ${postal}.`);
    } catch { setBatchMessage("No se pudo leer el código postal. Reintenta."); }
    finally { setBatchBusy(false); }
  }

  async function save(command: UpsertDeliveryZoneCommandV1) {
    setBusy(true); setError(undefined);
    try {
      let result: DeliveryActionResult;
      try { result = await action("upsert", command); }
      catch { result = { ok: false, error: "unavailable", command }; }
      if (!result.ok) {
        setError(result.error);
        if (result.error === "unavailable") {
          const retry = result.command ?? command;
          setPending(retry);
          // An uncertain transport result is replayed exactly once with the same idempotency key.
          let replay: DeliveryActionResult;
          try { replay = await action("upsert", retry); }
          catch { replay = { ok: false, error: "unavailable", command: retry }; }
          if (!replay.ok) { setError(replay.error); setPending(replay.error === "unavailable" ? replay.command ?? retry : undefined); }
          else if ("zone" in replay.value) { const saved = replay.value.zone; setZones((current) => [...current.filter((zone) => zone.zoneId !== saved.zoneId), saved]
            .sort((a, b) => a.zoneId < b.zoneId ? -1 : 1)); setPending(undefined); select(); }
        } else setPending(undefined);
      } else if ("zone" in result.value) {
        const saved = result.value.zone; setZones((current) => [...current.filter((zone) => zone.zoneId !== saved.zoneId), saved]
          .sort((a, b) => a.zoneId < b.zoneId ? -1 : 1));
        setPending(undefined); select();
      }
    } catch { setError("unavailable"); setPending(command); }
    setBusy(false);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const settlementIds = settlementIdsOf(chosen);
    // Choosing colonias converts a legacy postal-code zone; an already-settled zone keeps its legacy fields.
    const converting = settlementIds.length > 0 && (editing === undefined || editing.settlementIds.length === 0);
    const postal = converting ? [] : canonicalizePostalCodes(postalCodes);
    const places = converting ? [] : canonicalizeLocalities(localities);
    const feeMinor = parseDeliveryFeeMinor(fee);
    if (name.trim().length === 0 || name.trim().length > 80 || (postal.length === 0 && settlementIds.length === 0)
      || (!converting && postalCodes.trim() !== "" && postal.length === 0)
      || (!converting && localities.trim() !== "" && places.length === 0)
      || conflicts.length > 0 || feeMinor === undefined || (!active && (reason.trim().length === 0 || !confirmDeactivate))) {
      setError("invalid"); return;
    }
    void save({ schemaVersion: 1, scope, zoneId: editing?.zoneId ?? crypto.randomUUID(), expectedVersion: editing?.version ?? 0,
      name: name.trim(), postalCodes: postal, localities: places, settlementIds, feeMinor, currency, active,
      eventId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(), deviceId, occurredAt: new Date().toISOString(),
      reason: active ? null : reason.trim() });
  }

  const chosenIds = settlementIdsOf(chosen);
  const conflicts = settlementClaimConflicts(chosenIds, zones, editing?.zoneId);
  const conflictBySettlement = new Map(conflicts.map((conflict) => [conflict.settlementId, conflict] as const));
  const legacyPostalCoverage = editing !== undefined && editing.settlementIds.length === 0
    && editing.postalCodes.length > 0 && chosen.length === 0;
  const totalPages = Math.max(1, Math.ceil(zones.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * PAGE_SIZE;
  const pagedZones = zones.slice(pageStart, pageStart + PAGE_SIZE);
  const feeLabel = (zone: DeliveryZoneV1): string => new Intl.NumberFormat("es-MX", { style: "currency", currency: zone.currency }).format(zone.feeMinor / 100);
  const coverageLabel = (zone: DeliveryZoneV1): string => zone.settlementIds.length > 0
    ? `${zone.settlementIds.length} colonia${zone.settlementIds.length === 1 ? "" : "s"}${zone.postalCodes.length > 0 ? ` · CP heredado: ${zone.postalCodes.join(", ")}` : ""}`
    : `CP: ${zone.postalCodes.join(", ") || "—"} · Localidades: ${zone.localities.join(", ") || "—"}`;

  return <div className="flex min-w-0 flex-col gap-5">
    <header className="flex min-w-0 flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold uppercase tracking-widest text-accent">Domicilio</p>
        <h1 className="break-words font-heading text-2xl font-bold">Zonas de entrega · {restaurantName}</h1>
        <p className="mt-1 text-sm text-text-muted">{branchName} · configuración para esta sucursal</p>
      </div>
      <button type="button" className={button} disabled={busy} onClick={() => select()}>Nueva zona</button>
    </header>
    <section className={`${panel} grid gap-2`} aria-label="Configuración de zonas de cobertura">
      <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">
        <input type="checkbox" className="h-5 w-5" disabled={coverageEnabled === null || coverageBusy}
          checked={coverageEnabled ?? true} onChange={(event) => void toggleCoverage(event.target.checked)} />
        Establecer zonas de cobertura
      </label>
      <p className="text-sm text-text-muted">
        {coverageEnabled === false
          ? "Desactivado: no se valida cobertura al elegir una dirección y el envío se cobra en $0.00. Las zonas guardadas no se toman en cuenta."
          : "Activado: para aceptar una dirección de entrega debe estar dentro de una zona de cobertura configurada."}
      </p>
      {coverageMessage !== undefined && <p role="alert" className="text-sm text-error">{coverageMessage}</p>}
    </section>
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,420px)]">
      <section className={`${panel} min-w-0`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-heading text-lg font-semibold">Zonas</h2>
          <button type="button" className={button} disabled={busy} onClick={() => void refresh()}>Actualizar</button>
        </div>
        {!loaded ? <p role="status" className="mt-3 text-sm text-text-muted">Cargando zonas…</p> : zones.length === 0
          ? <p className="mt-3 text-sm text-text-muted">Todavía no hay zonas en esta sucursal.</p>
          : <>
            <div className="mt-3 min-w-0 overflow-hidden rounded-lg border border-border">
              <table className="block w-full border-collapse text-left text-[13px] sm:table">
                <thead className="hidden sm:table-header-group">
                  <tr>
                    <th scope="col" className={columnLabel}>Zona</th>
                    <th scope="col" className={columnLabel}>Cobertura</th>
                    <th scope="col" className={columnLabel}>Tarifa</th>
                    <th scope="col" className={columnLabel}>Estado</th>
                    <th scope="col" className={columnLabel}><span className="sr-only">Acciones</span></th>
                  </tr>
                </thead>
                <tbody>
                  {pagedZones.map((zone) => <tr key={zone.zoneId}
                    className={`${row} ${editing?.zoneId === zone.zoneId ? "bg-accent-soft/40" : ""}`}>
                    <td className={cell}>
                      <span className="text-xs text-text-muted sm:hidden">Zona</span>
                      <span className="min-w-0 break-words font-semibold text-text">{zone.name}</span>
                    </td>
                    <td className={cell}>
                      <span className="text-xs text-text-muted sm:hidden">Cobertura</span>
                      <span className="min-w-0 break-words text-text-muted">{coverageLabel(zone)}</span>
                    </td>
                    <td className={cell}>
                      <span className="text-xs text-text-muted sm:hidden">Tarifa</span>
                      <span className="tabular-nums text-text">{feeLabel(zone)}</span>
                    </td>
                    <td className={cell}>
                      <span className="text-xs text-text-muted sm:hidden">Estado</span>
                      <span className={`${badgeBase} ${zone.active ? "bg-success-bg text-text" : "bg-bg text-text-muted"}`}>{zone.active ? "Activa" : "Inactiva"}</span>
                    </td>
                    <td className="flex min-w-0 items-center justify-between gap-2 sm:table-cell sm:px-3 sm:py-2 sm:text-right">
                      <span className="text-xs text-text-muted sm:hidden">Acciones</span>
                      <button type="button" aria-pressed={editing?.zoneId === zone.zoneId}
                        className={uiOption(editing?.zoneId === zone.zoneId, "px-2.5 text-xs lg:min-h-9")}
                        onClick={() => select(zone)} disabled={busy}>Editar</button>
                    </td>
                  </tr>)}
                </tbody>
              </table>
            </div>
            {totalPages > 1 && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
              <p aria-live="polite">Mostrando {pageStart + 1}-{Math.min(pageStart + PAGE_SIZE, zones.length)} de {zones.length}</p>
              <div className="flex items-center gap-1.5">
                <button type="button" aria-label="Página anterior" className={iconButton} disabled={currentPage <= 1}
                  onClick={() => setPage(Math.max(1, currentPage - 1))}><ChevronLeftIcon /></button>
                <span className="min-w-[5.5rem] text-center text-xs font-medium text-text">Página {currentPage} de {totalPages}</span>
                <button type="button" aria-label="Página siguiente" className={iconButton} disabled={currentPage >= totalPages}
                  onClick={() => setPage(Math.min(totalPages, currentPage + 1))}><ChevronRightIcon /></button>
              </div>
            </div>}
          </>}
      </section>
      <aside className={`${panel} min-w-0`} aria-labelledby="zone-form-title">
        <h2 id="zone-form-title" className="font-heading text-lg font-semibold">{editing ? "Editar zona" : "Nueva zona"}</h2>
        {error && <p role="alert" className="mt-3 rounded-lg bg-error-bg p-3 text-sm">{errors[error]}</p>}
        {pending && <button type="button" className={`${button} mt-3`} disabled={busy} onClick={() => void save(pending)}>Reintentar mismo comando</button>}
        <form onSubmit={submit} className="mt-4 grid gap-3">
          <Field className="grid gap-1 text-sm" hint="Nombre de la zona de entrega, por ejemplo Centro o Zona norte." label="Nombre">{(id) => <><input id={id} className={input} value={name} maxLength={80} required onChange={(event) => setName(event.target.value)} /></>}</Field>
          <div className="grid gap-2">
            <label htmlFor={`${optionsId}-query`} className="text-sm font-semibold">Colonias cubiertas</label>
            <p className="text-xs text-text-muted">Busca por cualquier parte del nombre de la colonia y agrégala. Los chips son exactamente las colonias que se guardan.</p>
            <div ref={searchContainer} className="relative">
              <input id={`${optionsId}-query`} className={input} type="search"
                role="combobox" aria-autocomplete="list" aria-expanded={open && query.trim().length >= 2}
                aria-controls={optionsId}
                aria-activedescendant={open && activeIndex >= 0 && options[activeIndex] !== undefined ? `${optionsId}-option-${activeIndex}` : undefined}
                autoComplete="off" placeholder="Escribe el nombre de la colonia" value={query}
                onFocus={() => setOpen(true)}
                onBlur={() => window.setTimeout(() => {
                  if (searchContainer.current !== null && !searchContainer.current.contains(document.activeElement)) {
                    setOpen(false);
                    setActiveIndex(-1);
                  }
                }, 0)}
                onKeyDown={onQueryKeyDown}
                onChange={(event) => { setQuery(event.target.value); setOpen(true); setActiveIndex(-1); }} />
              {open && query.trim().length >= 2 && <div id={optionsId} className="absolute left-0 right-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-lg border border-border bg-surface p-1 shadow-xl">
                {searching && <p role="status" className="px-3 py-2 text-sm text-text-muted">Buscando colonias…</p>}
                {searchMessage !== undefined && <p role="alert" className="rounded-lg bg-error-bg p-2 text-sm">{searchMessage}</p>}
                {!searching && searchMessage === undefined && options.length === 0
                  && <p role="status" className="px-3 py-2 text-sm text-text-muted">No hay colonias que coincidan con ese texto.</p>}
                {options.length > 0 && <ul role="listbox" aria-label="Colonias" aria-multiselectable="true" className="grid gap-1">
                  {options.map((settlement, index) => { const picked = chosenIds.includes(settlement.settlementId); const highlighted = activeIndex === index;
                    return <li key={settlement.settlementId} role="presentation"><button id={`${optionsId}-option-${index}`} type="button" role="option" aria-selected={picked} tabIndex={-1}
                      onMouseDown={(event) => event.preventDefault()} onPointerMove={() => setActiveIndex(index)} onClick={() => toggleSettlement(settlement)}
                      className={`flex min-h-11 w-full items-center gap-2 rounded-md px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-accent ${highlighted ? "bg-bg" : "hover:bg-bg"}`}>
                      <span aria-hidden="true" className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${picked ? "border-accent bg-accent text-white" : "border-border bg-surface"}`}>{picked ? "✓" : ""}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold">{settlement.name} · {settlement.postalCode}</span>
                        <span className="block text-xs text-text-muted">{settlement.settlementType} · {settlement.municipality}, {settlement.state}</span>
                      </span>
                    </button></li>; })}
                </ul>}
              </div>}
            </div>
            {conflicts.length > 0 && <p role="alert" className="rounded-lg border border-error bg-error-bg p-2 text-sm font-semibold text-error">
              Hay colonias que ya están en otras zonas.
            </p>}
            {chosen.length > 0 && <ul aria-label="Colonias seleccionadas" className="flex flex-wrap gap-2">
              {chosen.map((choice) => {
                const conflict = conflictBySettlement.get(choice.settlementId);
                return <li key={choice.settlementId}
                  title={conflict === undefined ? undefined : `Ya está en la zona «${conflict.zoneName}». Quítala para poder guardar.`}
                  className={`inline-flex min-h-11 items-center gap-1 rounded-full border pl-3 pr-1 text-sm ${
                    conflict === undefined ? "border-border bg-bg" : "border-error bg-error-bg text-error"}`}>
                  <span title={conflict === undefined ? undefined : `Ya está en la zona «${conflict.zoneName}». Quítala para poder guardar.`}>{choice.name}{choice.postalCode === "" ? "" : ` · ${choice.postalCode}`}</span>
                  <button type="button" className="inline-flex size-9 min-h-9 min-w-9 items-center justify-center rounded-full hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent"
                    aria-label={`Quitar colonia ${choice.name}`} onClick={() => setChosen((current) => removeSettlementChoice(current, choice.settlementId))}>
                    <span aria-hidden="true">×</span>
                  </button>
                </li>;
              })}
            </ul>}
            {chosen.some((choice) => choice.postalCode === "") && <p className="text-xs text-text-muted">Algunas colonias guardadas no tienen ficha en el catálogo; quítalas o búscalas por nombre para reemplazarlas.</p>}
            <div className="flex flex-wrap items-end gap-2">
              <Field className="grid w-40 max-w-full gap-1 text-sm" hint="Agrega todas las colonias registradas en un código postal." label="Todas las de un CP">{(id) => <><input id={id} className={input} inputMode="numeric" maxLength={5} pattern="[0-9]{5}" placeholder="85800" value={postalBatch} onChange={(event) => setPostalBatch(event.target.value)} /></>}</Field>
              <button type="button" className={button} disabled={batchBusy || busy} onClick={() => void addPostalCodeSettlements()}>{batchBusy ? "Buscando…" : "Agregar todas del CP"}</button>
            </div>
            {batchMessage !== undefined && <p role="status" className="text-sm text-text-muted">{batchMessage}</p>}
            {conflicts.length > 0 && <p className="text-xs text-error">
              {conflicts.length === 1 ? "1 colonia coincide" : `${conflicts.length} colonias coinciden`} con otra zona activa ({[...new Set(conflicts.map((conflict) => conflict.zoneName))].join(", ")}). Pasa el mouse sobre el chip rojo para ver el detalle.
            </p>}
          </div>
          {legacyPostalCoverage && <p role="status" className="rounded-lg border border-border bg-bg p-3 text-sm">
            Esta zona sólo cubre por código postal heredado. Elige colonias para convertirla; sin colonias se conserva el CP.
          </p>}
          <details className="rounded-lg border border-border p-3 text-sm">
            <summary className="min-h-11 cursor-pointer py-2 font-semibold">Cobertura heredada por CP (opcional)</summary>
            <div className="mt-2 grid gap-3">
              <p className="text-xs text-text-muted">Si esta zona aún no tiene colonias, al agregar la primera se reemplaza la cobertura por CP.</p>
              <Field className="grid gap-1 text-sm" hint="Códigos postales que cubre esta zona. Una dirección con alguno de ellos recibe la tarifa de la zona." label="Códigos postales, separados por coma o línea">{(id) => <><textarea id={id} className={textarea} value={postalCodes} onChange={(event) => setPostalCodes(event.target.value)} /></>}</Field>
              <Field className="grid gap-1 text-sm" hint="Ciudades, municipios o colonias que cubre la zona, para direcciones sin código postal conocido." label="Localidades, separadas por coma o línea">{(id) => <><textarea id={id} className={textarea} value={localities} onChange={(event) => setLocalities(event.target.value)} /></>}</Field>
            </div>
          </details>
          <Field className="grid gap-1 text-sm" hint="Costo de envío que se cobra por entregar en esta zona, en la moneda del restaurante. 0 si el envío es gratis." label={`Tarifa (${currency})`}>{(id) => <><input id={id} className={`${input} max-w-[10rem]`} inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" value={fee} required onChange={(event) => setFee(event.target.value)} /></>}</Field>
          <CheckField className="flex min-h-11 items-center gap-2 text-sm" labelClassName="flex min-h-11 items-center" hint="Una zona inactiva deja de ofrecerse al capturar entregas, pero conserva su historial." label="Zona activa">{(id) => <input id={id} type="checkbox" className="h-5 w-5" checked={active} onChange={(event) => { setActive(event.target.checked); setConfirmDeactivate(false); }} />}</CheckField>
          {!active && <><Field className="grid gap-1 text-sm" hint="Por qué se desactiva la zona; queda registrado en la auditoría." label="Motivo de desactivación">{(id) => <><textarea id={id} className={textarea} maxLength={500} required value={reason} onChange={(event) => setReason(event.target.value)} /></>}</Field>
            <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={confirmDeactivate} onChange={(event) => setConfirmDeactivate(event.target.checked)} />Confirmo la desactivación de esta zona</label></>}
          <div className="flex flex-wrap gap-2"><button className={button} disabled={busy || conflicts.length > 0}>Guardar zona</button>
            {editing && <button type="button" className={button} onClick={() => select()} disabled={busy}>Nueva zona</button>}</div>
        </form>
        {editing && <details className="mt-3 rounded-lg border border-border bg-bg p-2.5 text-xs text-text-muted">
          <summary className="min-h-11 cursor-pointer py-2 font-semibold lg:min-h-9 lg:py-0">Detalle de la zona</summary>
          <p className="mt-1">Versión {editing.version}</p>
        </details>}
      </aside>
    </div>
  </div>;
}
