"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode, type FormEvent, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import type {
  BranchScope, CustomerOpenCaptureListV1, CustomerDirectoryDetailV1, CustomerDirectoryDetailAddressV1,
  CustomerDirectorySearchResultV1, CustomerDirectorySegmentPageV1, CustomerRecentOrderListV1,
  CustomerPhoneInputV1, CustomerAddressFieldsV1, CustomerSearchModeV1, SettlementSearchBranchV1, SettlementSummaryV1,
} from "@super-restaurant/shared-types";
import { Field, FieldHint } from "../../../components/field-hint";
import { getCustomerAutocompleteRequest, getCustomerPhoneRemoval, getFullRowAddressIds, isCurrentCustomerAutocompleteRequest, isCurrentCustomerSearch, selectCurrentCustomerSearch, type CustomerAutocompleteRequest, type CustomerRequestResult, type CustomerSearchSnapshot } from "../../../lib/customer-directory";
import { trapFocusIndex } from "../../../lib/focus-trap";
import { formatDeliveryMatch } from "../../../lib/delivery-zones";
import { formatPhoneForDisplay } from "../../../lib/phone-format";
import { matchDeliveryAddress } from "../delivery-match-action";
import { searchSettlements } from "../settlement-search-action";
import { uiButton } from "../../../lib/ui-classes";
import { hasUnsavedChanges, setCaptureTargetHref, setUnsavedChanges } from "../../../lib/unsaved-changes";
import { rememberPendingCaptureCustomer } from "../../../lib/pending-capture";
import { useNavigationTrail, useTrailChild } from "../navigation-trail";
import { CustomerActivityPanel } from "./customer-activity-panel";
import { CustomerConsentPanel } from "./customer-consent-panel";
import { CustomerResultCard } from "./customer-result-card";
import { CustomerSegmentsPanel } from "./customer-segments-panel";
import { BuildingIcon, ChevronDownIcon, HomeIcon, IdCardIcon, InfoIcon, PeopleIcon, PersonIcon, SearchIcon, UserPlusIcon, XIcon } from "./customer-ui-icons";
import { customerSearchPlaceholder } from "../../../lib/customer-search-ui";
import type { CustomerConsentReadResult, CustomerConsentSaveResult } from "../../../lib/customer-consents";

export type CustomerAction = "search" | "detail" | "profile" | "address" | "validate";

function customerCaptureHref(customerId: string, customerName?: string): string {
  const params = new URLSearchParams({ customerId, focus: "customer" });
  const name = customerName?.trim();
  if (name !== undefined && name !== "") params.set("customerName", name.slice(0, 120));
  return `/app/capture?${params.toString()}`;
}
export type CustomerActionResult = CustomerRequestResult<CustomerDirectorySearchResultV1 | CustomerDirectoryDetailV1> & { readonly command?: unknown };
export interface CustomerEditorProps {
  readonly scope: BranchScope;
  readonly branchName: string;
  readonly restaurantName: string;
  readonly action: (operation: CustomerAction, input: unknown) => Promise<CustomerActionResult>;
  readonly historyAction: (input: unknown) => Promise<{ ok: true; value: CustomerRecentOrderListV1 } | { ok: false }>;
  readonly openCapturesAction: (input: unknown) => Promise<{ ok: true; value: CustomerOpenCaptureListV1 } | { ok: false }>;
  readonly consentsReadAction: (input: unknown) => Promise<CustomerConsentReadResult>;
  readonly consentsSaveAction: (input: unknown) => Promise<CustomerConsentSaveResult>;
  /** Restaurant switch read by the server; off (or unreadable) hides the consent panel. */
  readonly marketingConsentEnabled: boolean;
  readonly initialCustomerId?: string | undefined;
  readonly timeZone?: string | undefined;
  readonly canReadSegments: boolean;
  readonly initialDirectoryPage: CustomerDirectorySegmentPageV1 | null;
}
const inputClass = "min-h-11 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-accent";
const buttonClass = uiButton();
const panelClass = "min-w-0 rounded-lg border border-border bg-surface p-4";
const textActionClass = "inline-flex min-h-11 items-center self-start rounded-lg text-sm font-semibold text-accent hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50";
// Phone card controls: the card already frames them, so at rest they carry no line; hover tints them.
const phoneSelectClass = "h-7 pointer-coarse:h-11 w-full appearance-none rounded-md border border-transparent bg-transparent pl-1 pr-6 text-xs text-text-muted hover:bg-bg focus-visible:outline-2 focus-visible:outline-accent";
const phoneInputClass = "h-11 w-full min-w-0 rounded-md border border-transparent bg-transparent px-1 pb-2 text-sm text-text placeholder:text-text-muted hover:bg-bg focus-visible:outline-2 focus-visible:outline-accent";
const phoneLabels = ["Principal", "Secundario", "Trabajo"] as const;
const addressLabelOptions = ["Casa", "Trabajo"] as const;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const messages = {
  invalid: "Revisa nombre y teléfonos. Para validar una dirección completa calle, localidad y país.",
  denied: "Tu sesión o permisos ya no permiten esta operación. Vuelve a iniciar sesión o consulta al responsable.",
  conflict: "La ficha cambió en otra estación. Recarga la ficha y revisa los cambios antes de guardar otra vez.",
  missing: "No se encontró la ficha en la sucursal autorizada. Busca y selecciona otro cliente.",
  unavailable: "No se pudo confirmar el resultado. Mantén esta página abierta y reintenta la operación para confirmar su resultado.",
};

function detectSearchMode(value: string): CustomerSearchModeV1 {
  const text = value.trim();
  if (text !== "" && /^[+0-9 ().-]+$/u.test(text) && /[0-9]/u.test(text)) return "phone";
  return "name";
}

function normalizePhoneOrder(phones: readonly CustomerPhoneInputV1[]): readonly CustomerPhoneInputV1[] {
  const index = phones.findIndex((phone) => phone.label === "Principal");
  if (index <= 0) return phones;
  const primary = phones[index] as CustomerPhoneInputV1;
  return [primary, ...phones.slice(0, index), ...phones.slice(index + 1)];
}

function ensureOnePrimary(phones: readonly CustomerPhoneInputV1[]): readonly CustomerPhoneInputV1[] {
  let seen = false;
  let normalized = phones.map((phone) => {
    if (phone.label !== "Principal") return phone;
    if (!seen) { seen = true; return phone; }
    return { ...phone, label: "Secundario" };
  });
  if (!seen && normalized.length > 0) {
    normalized = normalized.map((phone, index) => index === 0 ? { ...phone, label: "Principal" } : phone);
  }
  return normalizePhoneOrder(normalized);
}

function changePhoneLabel(phones: readonly CustomerPhoneInputV1[], contactId: string, raw: string): readonly CustomerPhoneInputV1[] {
  const target = phones.find((phone) => phone.contactId === contactId);
  if (target === undefined) return phones;
  if (raw === "Principal") {
    const others = phones.filter((phone) => phone.contactId !== contactId)
      .map((phone) => phone.label === "Principal" ? { ...phone, label: "Secundario" } : phone);
    return [{ ...target, label: "Principal" }, ...others];
  }
  const nextLabel = raw === "Otro" ? "" : raw;
  if (target.label === "Principal") {
    // Demote the old primary and promote the first remaining phone (if any); a sole phone stays primary.
    const others = phones.filter((phone) => phone.contactId !== contactId);
    const changed = { ...target, label: nextLabel };
    if (others.length === 0) return [changed];
    return ensureOnePrimary([...others, changed]);
  }
  const changedPhones = phones.map((phone) => phone.contactId === contactId ? { ...phone, label: nextLabel } : phone);
  return normalizePhoneOrder(ensureOnePrimary(changedPhones));
}

function searchTarget(command: unknown): CustomerAutocompleteRequest | undefined {
  if (typeof command !== "object" || command === null) return undefined;
  const mode = "mode" in command ? command.mode : undefined;
  const query = "query" in command ? command.query : undefined;
  if ((mode !== "phone" && mode !== "name" && mode !== "address") || typeof query !== "string") return undefined;
  return { mode, query: query.trim() };
}

export function CustomerEditor({ scope, branchName, restaurantName, action, historyAction, openCapturesAction, consentsReadAction, consentsSaveAction, marketingConsentEnabled, initialCustomerId, timeZone, canReadSegments, initialDirectoryPage }: CustomerEditorProps): ReactNode {
  const router = useRouter();
  const { pushWithTrail } = useNavigationTrail();
  const [busy, setBusy] = useState(false);
  const [busyOperation, setBusyOperation] = useState<CustomerAction>();
  const [validatingAddressId, setValidatingAddressId] = useState<string>();
  const [deviceId] = useState(() => crypto.randomUUID());
  const [error, setError] = useState<keyof typeof messages>();
  const [notice, setNotice] = useState("");
  const [searchSnapshot, setSearchSnapshot] = useState<CustomerSearchSnapshot<CustomerDirectorySearchResultV1>>();
  const [detail, setDetail] = useState<CustomerDirectoryDetailV1>();
  const [clientId, setClientId] = useState<string | undefined>(initialCustomerId);
  const [detailLoading, setDetailLoading] = useState(initialCustomerId !== undefined);
  const [addingAddress, setAddingAddress] = useState(false);
  const [expandedAddressIds, setExpandedAddressIds] = useState<ReadonlySet<string>>(() => new Set());
  const [addressFeedback, setAddressFeedback] = useState<{ addressId: string; message: string; error: boolean }>();
  const feedbackSequence = useRef(0);
  const [pending, setPending] = useState<{ operation: CustomerAction; command: unknown }>();
  const [search, setSearch] = useState<{ mode: CustomerSearchModeV1; query: string }>();
  const [searchMode, setSearchMode] = useState<CustomerSearchModeV1>("phone");
  const [searchQuery, setSearchQuery] = useState("");
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  const [autocompleteLoading, setAutocompleteLoading] = useState(false);
  const [listMaxHeight, setListMaxHeight] = useState<number>();
  const [autocompleteResult, setAutocompleteResult] = useState<{ readonly request: CustomerAutocompleteRequest; readonly value: CustomerDirectorySearchResultV1 }>();
  const [createOpen, setCreateOpen] = useState(false);
  const [pendingNav, setPendingNav] = useState<{ readonly run: () => void }>();
  // The floating button lives outside the profile's `@container` (older Safari anchors `fixed` children to it),
  // so it cannot use a container query: measure that wrapper and render only one of the two buttons.
  const [wideProfile, setWideProfile] = useState(false);
  const profileRef = useCallback((element: HTMLDivElement | null) => {
    if (element === null) return undefined;
    // Same breakpoint as the `@3xl` columns (48rem).
    const measure = (): void => setWideProfile(element.clientWidth >= 48 * parseFloat(getComputedStyle(document.documentElement).fontSize));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchFieldRef = useRef<HTMLDivElement>(null);
  const autocompleteSequence = useRef(0);
  const searchRequestSequence = useRef(0);
  const currentSearch = useRef({ mode: searchMode, input: searchQuery });
  currentSearch.current = { mode: searchMode, input: searchQuery };
  const autocompleteRequest = useMemo(() => getCustomerAutocompleteRequest(searchMode, searchQuery), [searchMode, searchQuery]);
  const visibleSearchResult = selectCurrentCustomerSearch(searchSnapshot, searchMode, searchQuery);
  const suggestionResult = autocompleteResult !== undefined
    && isCurrentCustomerAutocompleteRequest(autocompleteResult.request, searchMode, searchQuery) ? autocompleteResult.value : undefined;
  const customerOptions = suggestionResult?.candidates ?? [];
  const optionCount = customerOptions.length;
  const locked = busy || pending !== undefined || error === "denied";
  const trailCustomerName = clientId !== undefined && detail?.customer.customerId === clientId ? detail.customer.displayName : undefined;
  useTrailChild(trailCustomerName, clientId === undefined ? undefined : `/app/customers?customerId=${encodeURIComponent(clientId)}`);

  useEffect(() => {
    autocompleteSequence.current += 1;
    const sequence = autocompleteSequence.current;
    if (autocompleteRequest === undefined || locked) { setAutocompleteLoading(false); return; }
    setAutocompleteLoading(true);
    const timeout = window.setTimeout(() => {
      void action("search", { schemaVersion: 1, scope, ...autocompleteRequest, limit: 10, cursor: null })
        .then(reply => {
          const current = currentSearch.current;
          if (sequence !== autocompleteSequence.current
            || !isCurrentCustomerAutocompleteRequest(autocompleteRequest, current.mode, current.input)
            || !reply.ok || !("candidates" in reply.value)) return;
          setAutocompleteResult({ request: autocompleteRequest, value: reply.value });
          setActiveSuggestion(-1);
          setSuggestionsOpen(document.activeElement === searchInputRef.current);
        })
        .catch(() => undefined)
        .finally(() => { if (sequence === autocompleteSequence.current) setAutocompleteLoading(false); });
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [action, autocompleteRequest, locked, scope]);

  useEffect(() => {
    if (!suggestionsOpen) {
      setListMaxHeight(undefined);
      return undefined;
    }
    const updateMaxHeight = (): void => {
      const rect = searchFieldRef.current?.getBoundingClientRect();
      if (rect === undefined) return;
      setListMaxHeight(Math.max(160, Math.min(448, Math.floor(window.innerHeight - rect.bottom - 16))));
    };
    updateMaxHeight();
    window.addEventListener("resize", updateMaxHeight);
    window.addEventListener("scroll", updateMaxHeight, true);
    return () => {
      window.removeEventListener("resize", updateMaxHeight);
      window.removeEventListener("scroll", updateMaxHeight, true);
    };
  }, [suggestionsOpen]);

  useEffect(() => {
    setExpandedAddressIds(new Set());
    if (initialCustomerId !== undefined && UUID_PATTERN.test(initialCustomerId)) {
      setClientId(initialCustomerId);
      setDetail(undefined);
      void loadDetail(initialCustomerId);
      return;
    }
    setClientId(undefined);
    setDetail(undefined);
    setDetailLoading(false);
  }, [initialCustomerId]);

  useEffect(() => {
    function onPopState(): void {
      const id = new URLSearchParams(window.location.search).get("customerId");
      if (id !== null && UUID_PATTERN.test(id)) {
        setClientId(id);
        void loadDetail(id);
      } else {
        setClientId(undefined);
        setDetail(undefined);
        setDetailLoading(false);
      }
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    if (clientId === undefined) { setCaptureTargetHref(null); return undefined; }
    const customerDetail = detail?.customer.customerId === clientId ? detail : undefined;
    const customerName = customerDetail?.customer.displayName;
    setCaptureTargetHref(customerCaptureHref(clientId, customerName), customerName, customerDetail);
    return () => setCaptureTargetHref(null);
  }, [clientId, detail]);

  async function loadDetail(customerId: string): Promise<void> {
    setDetailLoading(true);
    setError(undefined);
    setNotice("");
    setSuggestionsOpen(false);
    const reply = await action("detail", { schemaVersion: 1, scope, customerId }).catch(() => ({ ok: false as const, error: "unavailable" as const }));
    setDetailLoading(false);
    if (!reply.ok) { setError(reply.error); return; }
    if ("customer" in reply.value) setDetail(reply.value);
  }

  function openCustomer(customerId: string, options?: { readonly replace?: boolean }): void {
    setSuggestionsOpen(false);
    setActiveSuggestion(-1);
    setClientId(customerId);
    setDetail(undefined);
    setAddingAddress(false);
    setExpandedAddressIds(new Set());
    setAddressFeedback(undefined);
    const href = `/app/customers?customerId=${encodeURIComponent(customerId)}`;
    if (options?.replace === true) window.history.replaceState({}, "", href);
    else window.history.pushState({}, "", href);
    void loadDetail(customerId);
  }

  async function run(operation: CustomerAction, command: unknown): Promise<void> {
    if (busy) return;
    const searchSequence = operation === "search" ? ++searchRequestSequence.current : undefined;
    const sequence = ++feedbackSequence.current;
    setBusy(true); setBusyOperation(operation); setError(undefined); setNotice("");
    if (operation === "validate" && typeof command === "object" && command !== null && "addressId" in command && typeof command.addressId === "string") setValidatingAddressId(command.addressId);
    if (operation === "address" || operation === "detail") setAddressFeedback(undefined);
    let reply: CustomerActionResult;
    try { reply = await action(operation, command); }
    catch { reply = { ok: false, error: "unavailable", command }; }
    setBusy(false); setBusyOperation(undefined); setValidatingAddressId(undefined);
    if (!reply.ok) {
      setError(reply.error);
      if (sequence === feedbackSequence.current && operation === "validate" && typeof command === "object" && command !== null && "addressId" in command && typeof command.addressId === "string")
        setAddressFeedback({ addressId: command.addressId, message: messages[reply.error], error: true });
      setSuggestionsOpen(false);
      if (reply.error === "unavailable" && ["profile", "address", "validate"].includes(operation)) setPending({ operation, command: reply.command ?? command });
      else setPending(undefined);
      return;
    }
    setPending(undefined);
    if ("candidates" in reply.value) {
      const target = searchTarget(command);
      const current = currentSearch.current;
      if (searchSequence === undefined || searchSequence !== searchRequestSequence.current
        || target === undefined || !isCurrentCustomerSearch(target, current.mode, current.input)) return;
      setSearchSnapshot({ ...target, value: reply.value });
      setActiveSuggestion(-1);
      setSuggestionsOpen(document.activeElement === searchInputRef.current);
    } else {
      setDetail(reply.value);
      if (operation === "detail" || operation === "address") setAddingAddress(false);
      if (operation === "validate" && typeof command === "object" && command !== null && "addressId" in command && typeof command.addressId === "string") {
        const addressId = command.addressId;
        const address = reply.value.addresses.find(item => item.addressId === addressId);
        let message = `Revisión registrada para ${branchName}. No se pudo consultar la cobertura; cotiza en captura.`;
        if (address !== undefined) {
          try {
            const match = await matchDeliveryAddress({ schemaVersion: 1, ...scope,
              address: { postalCode: address.address.postalCode, locality: address.address.locality } });
            if (match.ok) message = `${formatDeliveryMatch(match.value, "es-MX")}. Consulta informativa; cotiza sobre la captura antes de confirmar.`;
          } catch { /* The address review succeeded even if this read-only lookup failed. */ }
        }
        if (sequence === feedbackSequence.current) setAddressFeedback({ addressId, message, error: false });
      }
      if (operation !== "detail") setNotice(operation === "validate" ? `Revisión registrada para ${branchName}.` : "Ficha guardada. Las direcciones editadas requieren validación nuevamente.");
    }
  }

  function base(customerId: string, expectedVersion: number) {
    return { schemaVersion: 1, scope, customerId, expectedVersion, deviceId,
      eventId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(), occurredAt: new Date().toISOString() };
  }
  function read(customerId: string) { void loadDetail(customerId); }
  function searchSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const query = searchQuery.trim();
    const effectiveMode = searchMode === "address" ? "address" : detectSearchMode(query);
    if (effectiveMode !== searchMode) setSearchMode(effectiveMode);
    setSearch({ query, mode: effectiveMode });
    void run("search", { schemaVersion: 1, scope, mode: effectiveMode, query, limit: 20, cursor: null });
  }
  function acceptCustomer(customerId: string): void {
    setActiveSuggestion(-1);
    setSuggestionsOpen(false);
    openCustomer(customerId);
  }
  function clearSearch(): void {
    searchRequestSequence.current += 1;
    setSearchQuery("");
    setSearch(undefined);
    setSearchSnapshot(undefined);
    setAutocompleteResult(undefined);
    setActiveSuggestion(-1);
    setSuggestionsOpen(false);
    searchInputRef.current?.focus();
  }
  function startNewCapture(customerId: string, customerName?: string): void {
    setActiveSuggestion(-1);
    setSuggestionsOpen(false);
    rememberPendingCaptureCustomer(customerId, customerName);
    pushWithTrail(customerCaptureHref(customerId, customerName));
  }
  function searchKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === "Escape") { setSuggestionsOpen(false); setActiveSuggestion(-1); return; }
    if (optionCount === 0 || !["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) return;
    if (event.key === "Enter" && (!suggestionsOpen || activeSuggestion < 0)) return;
    event.preventDefault();
    if (event.key === "ArrowDown") {
      setSuggestionsOpen(true);
      setActiveSuggestion(current => current < optionCount - 1 ? current + 1 : 0);
    } else if (event.key === "ArrowUp") {
      setSuggestionsOpen(true);
      setActiveSuggestion(current => current > 0 ? current - 1 : optionCount - 1);
    } else {
      const customer = customerOptions[activeSuggestion];
      if (customer !== undefined) acceptCustomer(customer.customerId);
    }
  }
  function guardedNavigate(href: string, pendingCustomerId?: string, pendingCustomerName?: string,
    pendingCustomerDetail?: CustomerDirectoryDetailV1): void {
    const go = (): void => {
      if (pendingCustomerId !== undefined) rememberPendingCaptureCustomer(pendingCustomerId, pendingCustomerName, pendingCustomerDetail);
      if (pendingCustomerId !== undefined) pushWithTrail(href);
      else router.push(href);
    };
    if (hasUnsavedChanges()) { setPendingNav({ run: go }); return; }
    go();
  }

  const header = <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
    <div className="flex min-w-0 flex-1 items-center gap-3">
      <span aria-hidden="true" className="hidden size-12 shrink-0 items-center justify-center rounded-full border border-border bg-surface text-accent sm:inline-flex">
        <PeopleIcon size={24} />
      </span>
      <div className="min-w-0">
        <h1 className="break-words font-heading text-2xl font-bold leading-tight text-text sm:text-[28px]">Clientes</h1>
        <p className="mt-0.5 break-words text-sm text-text-muted">{restaurantName} · {branchName}</p>
      </div>
    </div>
    <button type="button" onClick={() => guardedNavigate("/app?change=1")}
      className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-surface px-4 py-2 text-sm font-semibold text-text hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
      <BuildingIcon size={18} />
      Cambiar sucursal
    </button>
  </header>;

  const statusVisible = busy || error !== undefined || pending !== undefined || notice !== "";
  const statusBanner = <div aria-live="polite" role={error === undefined ? "status" : "alert"} className={error === undefined ? "text-sm text-text-muted" : "rounded-lg border border-border bg-error-bg p-4 text-sm"}>
    {busy ? busyOperation === "validate" ? "Validando la dirección para esta sucursal…" : busyOperation === "address" ? "Guardando la dirección…" : "Consultando el directorio…" : error === undefined ? notice : messages[error]}
    {pending !== undefined && <button className={`${buttonClass} mt-3 block`} disabled={busy} onClick={() => void run(pending.operation, pending.command)}>Reintentar la misma operación</button>}
    {error === "conflict" && detail !== undefined && <button className={`${buttonClass} mt-3 block`} disabled={busy} onClick={() => read(detail.customer.customerId)}>Recargar ficha</button>}
  </div>;

  if (clientId !== undefined) {
    const currentDetail = detail !== undefined && detail.customer.customerId === clientId ? detail : undefined;
    const toggleAddress = (addressId: string): void => {
      const next = new Set(expandedAddressIds);
      if (next.has(addressId)) next.delete(addressId);
      else next.add(addressId);
      setExpandedAddressIds(next);
    };
    const startCapture = (): void => guardedNavigate(customerCaptureHref(clientId, currentDetail?.customer.displayName), clientId, currentDetail?.customer.displayName, currentDetail);
    const customerTitle = currentDetail?.customer.displayName ?? "Cliente";
    const addressCount = currentDetail?.addresses.length ?? 0;
    const fullRowAddressIds = getFullRowAddressIds(currentDetail?.addresses.map((address) => address.addressId) ?? [], expandedAddressIds, addingAddress);
    // Container query on this wrapper (not the viewport) drives the columns; `fixed` elements stay outside it.
    return <>
      {!wideProfile && <button type="button" onClick={startCapture}
        disabled={currentDetail === undefined} aria-label="Nueva captura" title="Nueva captura"
        className="fixed bottom-[calc(4rem+env(safe-area-inset-bottom)+1rem)] right-4 z-20 inline-flex size-14 items-center justify-center rounded-full bg-accent text-white shadow-lg hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 sm:bottom-6 sm:right-6">
        <svg aria-hidden="true" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
      </button>}
      <div ref={profileRef} className="@container/profile w-full min-w-0" aria-busy={busy}>
      {/* Large screens use the whole width; two proportional zoom steps grow text, spacing, icons and controls together. */}
      <div className="flex min-w-0 flex-col gap-3 pb-24 @3xl:pb-0 @7xl/profile:[zoom:1.1] @min-[110rem]/profile:[zoom:1.2]">
        <header className="flex min-w-0 items-center gap-3">
          <span aria-hidden="true" className="shrink-0 text-accent"><PersonIcon size={22} /></span>
          <h1 className="min-w-0 flex-1 truncate font-heading text-xl font-bold text-text" title={customerTitle}>{customerTitle}</h1>
          {wideProfile && <button type="button" onClick={startCapture} disabled={currentDetail === undefined}
            className={uiButton("primary", "inline-flex shrink-0 items-center gap-1.5")}>
            <span aria-hidden="true">+</span>Nueva captura
          </button>}
        </header>
        {statusVisible && statusBanner}
        {detailLoading && <p role="status" className="text-sm text-text-muted">Cargando ficha del cliente…</p>}
        {!detailLoading && currentDetail === undefined && error === undefined && <p className="text-sm text-text-muted">No se encontró la ficha. Regresa a Clientes e intenta de nuevo.</p>}
        {currentDetail !== undefined && <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 @3xl:grid-cols-[20rem_minmax(0,1fr)] @5xl:grid-cols-[22rem_minmax(0,1fr)] @7xl/profile:grid-cols-[23.5rem_minmax(0,1fr)] @min-[110rem]/profile:grid-cols-[25rem_minmax(0,1fr)]">
          <ProfileForm key={`${currentDetail.customer.customerId}/${currentDetail.customer.version}`} customer={currentDetail.customer} disabled={locked} onSave={(name, phones) => {
            void run("profile", { ...base(currentDetail.customer.customerId, currentDetail.customer.version), displayName: name, phones });
          }} />
          <div className="flex min-w-0 flex-col gap-3">
            <section className={panelClass} aria-labelledby="customer-address-title">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3">
                <h2 id="customer-address-title" className="font-heading text-base font-semibold">Direcciones ({currentDetail.addresses.length})</h2>
                {!addingAddress && <button type="button" className={`${textActionClass} -my-2.5`} disabled={locked} onClick={() => setAddingAddress(true)}>+ Nueva dirección</button>}
              </div>
              {currentDetail.addressesTruncated && <p role="status" className="mt-3 text-sm">Se muestran las primeras 20 direcciones. Hay más direcciones en la ficha.</p>}
              <div className="@container mt-3">
                <div className={addressCount > 1 ? "grid grid-cols-[minmax(0,1fr)] items-start gap-3 @min-[58rem]:grid-cols-2" : "grid grid-cols-[minmax(0,1fr)] gap-3"}>
                  {currentDetail.addresses.map((address) => <div key={`${address.addressId}/${address.version}`} className={fullRowAddressIds.has(address.addressId) ? "col-span-full min-w-0" : "min-w-0"}>
                    <AddressForm
                      item={address} scope={scope} branchName={branchName} feedback={addressFeedback?.addressId === address.addressId ? addressFeedback : undefined} validating={validatingAddressId === address.addressId} disabled={locked}
                      expanded={expandedAddressIds.has(address.addressId)} onToggle={() => toggleAddress(address.addressId)}
                      onEdit={() => { feedbackSequence.current += 1; setAddressFeedback(current => current?.addressId === address.addressId ? undefined : current); }}
                      onSave={fields => void run("address", { ...base(currentDetail.customer.customerId, address.version), addressId: address.addressId, address: fields })}
                      onValidate={() => void run("validate", { ...base(currentDetail.customer.customerId, address.version), addressId: address.addressId })} />
                  </div>)}
                  {addingAddress && <div key={`new/${currentDetail.customer.customerId}/${currentDetail.addresses.length}`} className="col-span-full min-w-0">
                    <AddressForm scope={scope} disabled={locked} onCancel={() => setAddingAddress(false)}
                      onSave={fields => void run("address", { ...base(currentDetail.customer.customerId, 0), addressId: crypto.randomUUID(), address: fields })} />
                  </div>}
                </div>
              </div>
            </section>
            {marketingConsentEnabled && <CustomerConsentPanel key={`consent/${currentDetail.customer.customerId}`} customerId={currentDetail.customer.customerId} deviceId={deviceId} scope={scope} readAction={consentsReadAction} saveAction={consentsSaveAction} />}
            <CustomerActivityPanel key={`activity/${currentDetail.customer.customerId}`} canReadSegments={canReadSegments}
              customerId={currentDetail.customer.customerId} historyAction={historyAction} openCapturesAction={openCapturesAction}
              scope={scope} timeZone={timeZone} />
          </div>
        </div>}
      </div>
      </div>
      {pendingNav !== undefined && <DiscardDialog onStay={() => setPendingNav(undefined)} onLeave={() => { const next = pendingNav.run; setPendingNav(undefined); next(); }} />}
    </>;
  }

  return <div className="flex min-w-0 flex-col gap-5" aria-busy={busy}>
    {header}
    {statusVisible && statusBanner}
    <section className="min-w-0 rounded-2xl border border-border bg-surface shadow-sm" aria-labelledby="customer-search-title">
      <div className="p-4 sm:p-5">
        <h2 id="customer-search-title" className="sr-only">Buscar cliente</h2>
        <form onSubmit={searchSubmit} className="flex flex-col gap-3 md:flex-row md:items-stretch">
          <div className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-stretch">
            <div className="relative shrink-0">
              <label htmlFor="customer-search-mode" className="sr-only">Buscar por</label>
              <select id="customer-search-mode" name="mode" className="min-h-12 w-full appearance-none rounded-xl border border-border bg-bg pl-4 pr-10 text-sm font-medium text-text focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60 sm:w-44" disabled={locked} value={searchMode} onChange={event => { setSearchMode(event.target.value as CustomerSearchModeV1); searchRequestSequence.current += 1; setSearchSnapshot(undefined); setActiveSuggestion(-1); setSuggestionsOpen(false); }}>
                <option value="phone">Teléfono</option>
                <option value="name">Nombre o alias</option>
                <option value="address">Dirección o referencia</option>
              </select>
              <span aria-hidden="true" className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-text-muted"><ChevronDownIcon size={16} /></span>
            </div>
            <div ref={searchFieldRef} className="relative min-w-0 flex-1">
              <label htmlFor="customer-search-query" className="sr-only">Dato de búsqueda</label>
              <span aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted"><SearchIcon size={20} /></span>
              <input id="customer-search-query" ref={searchInputRef} name="query" required maxLength={200} className="min-h-12 w-full rounded-xl border border-border bg-bg pl-11 pr-11 text-sm text-text placeholder:text-text-muted focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60" disabled={locked} autoComplete="off"
                placeholder={customerSearchPlaceholder(searchMode)}
                role="combobox" aria-autocomplete="list" aria-expanded={suggestionsOpen && optionCount > 0} aria-controls="customer-search-suggestions"
                aria-activedescendant={suggestionsOpen && activeSuggestion >= 0
                  ? `customer-option-${customerOptions[activeSuggestion]?.customerId}` : undefined}
                value={searchQuery} onChange={event => {
                  const value = event.target.value;
                  setSearchQuery(value); searchRequestSequence.current += 1; setSearchSnapshot(undefined); setActiveSuggestion(-1); setSuggestionsOpen(true);
                  if (searchMode !== "address") {
                    const nextMode = value.trim() === "" ? searchMode : detectSearchMode(value);
                    if (nextMode !== searchMode) setSearchMode(nextMode);
                  }
                }}
                onFocus={() => setSuggestionsOpen(true)} onBlur={() => window.setTimeout(() => { if (document.activeElement !== searchInputRef.current) setSuggestionsOpen(false); }, 0)}
                onKeyDown={searchKeyDown} />
              {searchQuery !== "" && <button type="button" disabled={locked} aria-label="Limpiar búsqueda" title="Limpiar búsqueda"
                onMouseDown={event => event.preventDefault()} onClick={clearSearch}
                className="absolute right-2 top-1/2 inline-flex size-9 min-h-9 -translate-y-1/2 items-center justify-center rounded-lg text-text-muted hover:bg-accent-soft hover:text-accent focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60">
                <XIcon size={18} />
              </button>}
              {suggestionsOpen && customerOptions.length > 0 && <ul id="customer-search-suggestions" role="listbox" aria-label="Clientes autorizados"
                style={{ maxHeight: listMaxHeight }}
                className="absolute left-0 right-0 top-full z-30 mt-2 overflow-y-auto rounded-2xl border border-border bg-surface p-0 shadow-xl">
                <li role="presentation" className="border-b border-border px-4 py-2.5 text-xs font-medium text-text-muted">
                  {optionCount} coincidencia{optionCount === 1 ? "" : "s"}
                </li>
                {customerOptions.map((customer, index) => <li key={customer.customerId} role="presentation">
                  <CustomerResultCard active={activeSuggestion === index} customer={customer} disabled={locked}
                    optionId={`customer-option-${customer.customerId}`} query={searchQuery}
                    onOpen={() => acceptCustomer(customer.customerId)}
                    onNewCapture={() => startNewCapture(customer.customerId, customer.displayName)}
                    onPointerMove={() => setActiveSuggestion(index)} />
                </li>)}
              </ul>}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2 sm:flex-nowrap">
            <button type="submit" disabled={locked}
              className={`${uiButton("primary", "min-h-12 rounded-xl")} inline-flex flex-1 items-center justify-center gap-2 sm:flex-none sm:px-5`}>
              <SearchIcon size={18} />
              Buscar
            </button>
            <button type="button" disabled={locked}
              className={`${uiButton("secondary", "min-h-12 rounded-xl")} inline-flex flex-1 items-center justify-center gap-2 sm:flex-none sm:px-4`}
              onClick={() => { setCreateOpen(true); setNotice(""); setError(undefined); }}>
              <UserPlusIcon size={18} />
              Alta rápida
            </button>
          </div>
        </form>
        <p aria-live="polite" className="mt-2 min-h-5 text-xs leading-5 text-text-muted">{autocompleteLoading ? "Buscando coincidencias…" : ""}</p>
        <div className="flex items-start gap-2 text-xs leading-relaxed text-text-muted">
          <span aria-hidden="true" className="mt-0.5 shrink-0"><InfoIcon size={15} /></span>
          <p>Un teléfono puede pertenecer a varias personas. Verifica el nombre y la dirección antes de seleccionar.</p>
        </div>
        {visibleSearchResult !== undefined && <div className="mt-4 flex flex-col gap-2">
          {visibleSearchResult.candidates.length === 0
            ? <p className="rounded-xl border border-dashed border-border bg-bg/40 p-4 text-sm text-text-muted">No hay coincidencias{search === undefined ? "" : ` para «${search.query}»`}. Puedes registrar un cliente nuevo con «Alta rápida».</p>
            : <>
              <p className="text-xs font-medium text-text-muted">{visibleSearchResult.candidates.length} resultado{visibleSearchResult.candidates.length === 1 ? "" : "s"} para «{search?.query ?? ""}»</p>
              <div className="grid gap-2">
                {visibleSearchResult.candidates.map(candidate => <div key={candidate.customerId} className="rounded-xl border border-border bg-surface">
                  <CustomerResultCard customer={candidate} disabled={locked} query={search?.query ?? searchQuery}
                    onOpen={() => acceptCustomer(candidate.customerId)}
                    onNewCapture={() => startNewCapture(candidate.customerId, candidate.displayName)} />
                </div>)}
              </div>
            </>}
          {visibleSearchResult.nextCursor !== null && search !== undefined && <button className={`${buttonClass} self-start`} disabled={locked} onClick={() => void run("search", { schemaVersion: 1, scope, ...search, limit: 20, cursor: visibleSearchResult.nextCursor })}>Siguiente página de coincidencias</button>}
        </div>}
      </div>
      {canReadSegments && <CustomerSegmentsPanel scope={scope} initial={initialDirectoryPage} onOpenCustomer={openCustomer}
        onNewCapture={(customerId, customerName) => startNewCapture(customerId, customerName)} />}
    </section>
    {createOpen && <CustomerCreateModal scope={scope} deviceId={deviceId} action={action}
      onClose={() => setCreateOpen(false)}
      onSaved={(created) => { setCreateOpen(false); openCustomer(created.customerId); }} />}
    {pendingNav !== undefined && <DiscardDialog onStay={() => setPendingNav(undefined)} onLeave={() => { const next = pendingNav.run; setPendingNav(undefined); next(); }} />}
  </div>;
}

function DiscardDialog({ onStay, onLeave }: { readonly onStay: () => void; readonly onLeave: () => void }): ReactNode {
  const titleId = useId();
  const stayRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { stayRef.current?.focus(); }, []);
  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      if (event.key === "Escape") { event.preventDefault(); onStay(); }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onStay]);
  return <div className="fixed inset-0 z-[70] flex items-end justify-center bg-[oklch(10%_0.02_250_/_.45)] p-4 sm:items-center"
    role="dialog" aria-modal="true" aria-labelledby={titleId}>
    <div className="w-full max-w-md rounded-xl border border-border bg-surface p-4 sm:p-5">
      <h2 id={titleId} className="font-heading text-lg font-semibold">Hay cambios sin guardar</h2>
      <p className="mt-2 text-sm text-text-muted">Si sales ahora, se perderán los cambios que no has guardado.</p>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button ref={stayRef} type="button" className={buttonClass} onClick={onStay}>Quedarme</button>
        <button type="button" className={uiButton("danger")} onClick={onLeave}>Salir sin guardar</button>
      </div>
    </div>
  </div>;
}

function CustomerCreateModal({ scope, deviceId, action, onClose, onSaved }: {
  readonly scope: BranchScope;
  readonly deviceId: string;
  readonly action: (operation: CustomerAction, input: unknown) => Promise<CustomerActionResult>;
  readonly onClose: () => void;
  readonly onSaved: (customer: CustomerDirectoryDetailV1["customer"]) => void;
}): ReactNode {
  const [saved, setSaved] = useState<CustomerDirectoryDetailV1>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState("");
  const [addingAddress, setAddingAddress] = useState(false);
  const [addressFeedback, setAddressFeedback] = useState<{ addressId: string; message: string; error: boolean }>();
  const [dirtyParts, setDirtyParts] = useState<Record<string, boolean>>({});
  const [confirmClose, setConfirmClose] = useState(false);
  const dirty = Object.values(dirtyParts).some(Boolean);
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setUnsavedChanges("customer-create-modal", dirty);
    return () => setUnsavedChanges("customer-create-modal", false);
  }, [dirty]);

  const requestClose = (): void => {
    if (busy) return;
    if (hasUnsavedChanges() || dirty) { setConfirmClose(true); return; }
    finishClose();
  };
  const finishClose = (): void => {
    if (saved !== undefined) onSaved(saved.customer);
    else onClose();
  };
  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      if (event.key === "Escape") {
        event.preventDefault();
        if (confirmClose) setConfirmClose(false);
        else requestClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      dialogRef.current?.querySelector<HTMLInputElement>("input[name=displayName]")?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  function base(customerId: string, expectedVersion: number): Record<string, unknown> {
    return { schemaVersion: 1, scope, customerId, expectedVersion, deviceId,
      eventId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(), occurredAt: new Date().toISOString() };
  }
  async function saveProfile(name: string, phones: readonly CustomerPhoneInputV1[]): Promise<void> {
    if (busy) return;
    const customerId = saved?.customer.customerId ?? crypto.randomUUID();
    setBusy(true); setError(undefined); setNotice("");
    try {
      const reply = await action("profile", { ...base(customerId, saved?.customer.version ?? 0), displayName: name, phones })
        .catch(() => ({ ok: false as const, error: "unavailable" as const }));
      if (!reply.ok) { setError(reply.error); return; }
      if (!("customer" in reply.value)) { setError("unavailable"); return; }
      setSaved(reply.value);
      setNotice("Ficha guardada. Puedes agregar una dirección o cerrar para ver al cliente.");
    } finally { setBusy(false); }
  }
  async function saveAddress(fields: CustomerAddressFieldsV1): Promise<void> {
    if (saved === undefined || busy) return;
    const addressId = crypto.randomUUID();
    setBusy(true); setError(undefined); setNotice("");
    try {
      const reply = await action("address", { ...base(saved.customer.customerId, 0), addressId, address: fields })
        .catch(() => ({ ok: false as const, error: "unavailable" as const }));
      if (!reply.ok) { setError(reply.error); return; }
      if (!("customer" in reply.value)) { setError("unavailable"); return; }
      setSaved(reply.value);
      setAddingAddress(false);
      setAddressFeedback(undefined);
      setNotice("Dirección guardada.");
    } finally { setBusy(false); }
  }

  return <div className="fixed inset-0 z-[60] flex items-end justify-center bg-[oklch(35%_0.05_250_/_.55)] p-3 sm:items-center"
    onClick={(event) => { if (event.target === event.currentTarget) requestClose(); }}>
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId}
      className="max-h-[92dvh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-border bg-surface p-4 shadow-2xl sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div><p className="text-xs font-semibold uppercase tracking-widest text-accent">Clientes</p>
          <h2 id={titleId} className="font-heading text-lg font-semibold">Alta rápida</h2></div>
        <button type="button" onClick={requestClose} aria-label="Cerrar alta rápida"
          className="inline-flex size-11 items-center justify-center rounded-lg border border-border text-lg font-bold hover:bg-bg focus-visible:outline-2 focus-visible:outline-accent">×</button>
      </div>
      {error !== undefined && <p role="alert" className="mt-3 rounded-lg border border-border bg-error-bg p-3 text-sm">{messages[error as keyof typeof messages] ?? "No se pudo guardar. Reintenta."}</p>}
      {notice !== "" && <p role="status" className="mt-3 rounded-lg border border-border bg-bg p-3 text-sm">{notice}</p>}
      <div className="mt-4 grid gap-4">
        <ProfileForm key={`modal/${saved?.customer.version ?? "new"}`} customer={saved?.customer} disabled={busy}
          submitLabel={saved === undefined ? "Guardar cliente" : "Guardar cambios de ficha"}
          onDirtyChange={(value) => setDirtyParts((current) => ({ ...current, profile: value }))}
          onSave={(name, phones) => void saveProfile(name, phones)} />
        <section className={panelClass} aria-labelledby="create-address-title">
          <h2 id="create-address-title" className="font-heading text-lg font-semibold">Direcciones</h2>
          {saved === undefined
            ? <p className="mt-2 text-sm text-text-muted">Guarda primero la ficha del cliente para agregar sus direcciones.</p>
            : <>
              {saved.addresses.length === 0 && <p className="mt-2 text-sm text-text-muted">Sin direcciones todavía.</p>}
              <div className="mt-3 grid gap-3">{saved.addresses.map((address) => <div key={`${address.addressId}/${address.version}`} className="rounded-lg border border-border p-3 text-sm">
                <strong className="block">{address.address.label}</strong>
                <span className="block break-words">{[address.address.streetLine, address.address.unit].filter(Boolean).join(" ")}</span>
                <span className="block break-words text-text-muted">{[address.address.neighborhood, address.address.locality, address.address.postalCode].filter(Boolean).join(", ")}</span>
              </div>)}</div>
              {addingAddress && <div className="mt-3"><AddressForm scope={scope} disabled={busy}
                onDirtyChange={(value) => setDirtyParts((current) => ({ ...current, address: value }))}
                onSave={(fields) => void saveAddress(fields)} onCancel={() => setAddingAddress(false)} /></div>}
              {addressFeedback !== undefined && <p role="alert" className="mt-2 text-sm text-error">{addressFeedback.message}</p>}
              {!addingAddress && <button type="button" className={`${buttonClass} mt-3`} disabled={busy} onClick={() => setAddingAddress(true)}>+ Nueva dirección</button>}
            </>}
        </section>
      </div>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {saved !== undefined && <button type="button" className={buttonClass} disabled={busy} onClick={finishClose}>Ver cliente</button>}
        <button type="button" className={buttonClass} disabled={busy} onClick={requestClose}>{saved === undefined ? "Cancelar" : "Cerrar"}</button>
      </div>
      {confirmClose && <div className="fixed inset-0 z-[71] flex items-end justify-center bg-[oklch(10%_0.02_250_/_.45)] p-4 sm:items-center"
        role="dialog" aria-modal="true" aria-labelledby={`${titleId}-discard`}>
        <div className="w-full max-w-md rounded-xl border border-border bg-surface p-4 sm:p-5">
          <h2 id={`${titleId}-discard`} className="font-heading text-lg font-semibold">Hay cambios sin guardar</h2>
          <p className="mt-2 text-sm text-text-muted">Si cierras ahora, se perderán los datos que no has guardado.</p>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <button type="button" className={buttonClass} onClick={() => setConfirmClose(false)}>Seguir capturando</button>
            <button type="button" className={uiButton("danger")} onClick={() => { setConfirmClose(false); finishClose(); }}>Descartar y salir</button>
          </div>
        </div>
      </div>}
    </div>
  </div>;
}

function PhoneRemovalDialog({ phone, customerName, alsoSavesOtherChanges, problem, onCancel, onConfirm }: {  readonly phone: CustomerPhoneInputV1;
  readonly customerName: string | undefined;
  readonly alsoSavesOtherChanges: boolean;
  readonly problem: string | undefined;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}): ReactNode {
  const headingId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelRef.current?.focus();
    return () => { opener?.focus(); };
  }, []);
  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      if (event.key === "Escape") { event.preventDefault(); onCancel(); return; }
      if (event.key !== "Tab" || dialogRef.current === null) return;
      const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>("button, input, select, textarea, [tabindex]")]
        .filter((element) => !element.hasAttribute("disabled") && element.tabIndex >= 0 && element.getClientRects().length > 0);
      const target = trapFocusIndex(focusable.length, focusable.indexOf(document.activeElement as HTMLElement), event.shiftKey);
      if (target !== null) { event.preventDefault(); focusable[target]?.focus(); }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);
  return createPortal(<div className="fixed inset-0 z-[65] flex items-end justify-center bg-[oklch(10%_0.02_250_/_.45)] p-4 sm:items-center"
    role="dialog" aria-modal="true" aria-labelledby={headingId} aria-describedby={`${headingId}-description`}>
    <div ref={dialogRef} className="w-full max-w-md rounded-xl border border-border bg-surface p-4 sm:p-5">
      <h2 id={headingId} className="font-heading text-lg font-semibold">Quitar teléfono</h2>
      <p id={`${headingId}-description`} className="mt-2 text-sm">¿Quitar el teléfono {phone.label.trim() || "sin etiqueta"}: {phone.displayValue.trim() || "sin número"} de la ficha de {customerName ?? "este cliente"}?</p>
      <p className="mt-2 text-sm text-text-muted">La ficha se guarda de inmediato.</p>
      {alsoSavesOtherChanges && <p role="note" className="mt-3 rounded-lg border border-border bg-bg p-3 text-sm font-semibold">También se guardarán los demás cambios que hiciste en la ficha.</p>}
      {problem !== undefined && <p role="alert" className="mt-3 rounded-lg bg-error-bg p-3 text-sm">{problem}</p>}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button ref={cancelRef} type="button" className={buttonClass} onClick={onCancel}>Cancelar</button>
        <button type="button" className={uiButton("danger")} onClick={onConfirm}>Quitar y guardar</button>
      </div>
    </div>
  </div>, document.body);
}

function ProfileForm({ customer, disabled, submitLabel, onSave, onDirtyChange }: {
  readonly customer?: CustomerDirectoryDetailV1["customer"] | undefined; readonly disabled: boolean;
  readonly submitLabel?: string | undefined;
  readonly onSave: (name: string, phones: readonly CustomerPhoneInputV1[]) => void;
  readonly onDirtyChange?: ((dirty: boolean) => void) | undefined;
}): ReactNode {
  // Stored numbers are shown grouped; the same grouped list is the baseline for «unsaved changes».
  const [savedPhones] = useState<readonly CustomerPhoneInputV1[]>(() => (customer?.phones ?? [])
    .map(phone => ({ ...phone, displayValue: formatPhoneForDisplay(phone.displayValue) })));
  const [phones, setPhones] = useState<readonly CustomerPhoneInputV1[]>(() => ensureOnePrimary(savedPhones));
  const addedPhoneId = useRef<string | undefined>(undefined);
  const [dirty, setDirty] = useState(false);
  const [removal, setRemoval] = useState<{ readonly phone: CustomerPhoneInputV1; readonly phones: readonly CustomerPhoneInputV1[]; readonly alsoSavesOtherChanges: boolean }>();
  const [removalProblem, setRemovalProblem] = useState<string>();
  const formRef = useRef<HTMLFormElement>(null);
  const dirtyCallback = useRef(onDirtyChange);
  dirtyCallback.current = onDirtyChange;
  const markDirty = (): void => { setDirty(true); dirtyCallback.current?.(true); };

  useEffect(() => {
    setUnsavedChanges("customer-profile", dirty);
    dirtyCallback.current?.(dirty);
    return () => { setUnsavedChanges("customer-profile", false); };
  }, [dirty]);

  function requestRemoval(phone: CustomerPhoneInputV1): void {
    const displayName = formRef.current === null ? "" : String(new FormData(formRef.current).get("displayName") ?? "");
    const plan = getCustomerPhoneRemoval({ phones, contactId: phone.contactId, displayName,
      savedDisplayName: customer?.displayName ?? "", savedPhones });
    if (plan.blocked) { setRemovalProblem(plan.reason); return; }
    setRemovalProblem(undefined);
    setRemoval({ phone, phones: plan.phones, alsoSavesOtherChanges: plan.alsoSavesOtherChanges });
  }
  function confirmRemoval(): void {
    if (removal === undefined || formRef.current === null) return;
    const displayName = String(new FormData(formRef.current).get("displayName") ?? "").trim();
    if (displayName === "") { setRemovalProblem("Escribe el nombre o alias antes de guardar."); return; }
    if (removal.phones.some(phone => phone.label.trim() === "" || phone.displayValue.trim() === "")) {
      setRemovalProblem("Completa la etiqueta y el número de los demás teléfonos antes de guardar.");
      return;
    }
    const normalized = ensureOnePrimary(removal.phones).map(phone => ({ ...phone, label: phone.label.trim(), displayValue: phone.displayValue.trim() }));
    setPhones(normalized);
    onSave(displayName, normalized);
    setRemoval(undefined);
  }

  // The modal passes its own submit label and keeps a regular button; the profile page uses a text action
  // that turns solid while there are unsaved changes.
  const submitClass = submitLabel !== undefined ? buttonClass : dirty ? uiButton("primary") : textActionClass;

  return <section className={panelClass}>
    <div className="mb-3 flex items-center gap-2 border-b border-border pb-3">
      <span className="shrink-0 text-accent"><IdCardIcon size={18} /></span>
      <h2 className="font-heading text-base font-semibold">Ficha del cliente</h2>
    </div>
    <form ref={formRef} onChange={markDirty} onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const normalized = ensureOnePrimary(phones).map(phone => ({ ...phone, label: phone.label.trim(), displayValue: phone.displayValue.trim() }));
      setPhones(normalized);
      onSave(String(data.get("displayName") ?? "").trim(), normalized);
    }}>
      <fieldset disabled={disabled} className="min-w-0">
        <div className="flex min-w-0 flex-col gap-3">
          <Field className="flex max-w-[460px] flex-col gap-1 text-sm text-text-muted" hint="Cómo identificas al cliente al tomar el pedido; puede ser su nombre o un apodo." label="Nombre o alias">{(id) => <><input id={id} name="displayName" required maxLength={120} defaultValue={customer?.displayName ?? ""} className="min-h-11 w-full rounded-lg border border-transparent bg-bg px-3 py-2 text-sm text-text hover:border-border focus-visible:outline-2 focus-visible:outline-accent" autoComplete="off" /></>}</Field>
          <div className="flex items-center gap-2">
            <h3 className="font-heading text-sm font-semibold">Teléfonos</h3>
            <span className="inline-flex min-w-6 items-center justify-center rounded-full bg-bg px-2 text-xs font-semibold">{phones.length}</span>
            <FieldHint label="Teléfonos" text="Número con el que se encuentra al cliente la próxima vez; escríbelo tal como lo marcarías. La etiqueta (casa, celular, trabajo) indica a cuál llamar." />
          </div>
          {phones.length > 0 && <div className="@container"><div className="grid max-w-[24rem] grid-cols-[minmax(0,1fr)] items-start gap-2 @[34rem]:max-w-[40rem] @[34rem]:grid-cols-2">
            {phones.map((phone, index) => {
              const suffix = phones.length === 1 ? "" : ` de teléfono ${index + 1}`;
              const numberId = `phone-number-${phone.contactId}`;
              const customLabelId = `phone-custom-label-${phone.contactId}`;
              const customLabel = !phoneLabels.includes(phone.label as typeof phoneLabels[number]);
              return <div key={phone.contactId} role="group" aria-label={`Teléfono ${index + 1}`}
                className="flex min-w-0 items-center gap-1 rounded-lg border border-border pl-2 pr-1">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="relative mt-1 inline-flex w-32 max-w-full items-center">
                    <select aria-label={`Etiqueta${suffix}`} className={phoneSelectClass} value={customLabel ? "Otro" : phone.label} onChange={event => {
                      markDirty();
                      const next = changePhoneLabel(phones, phone.contactId, event.target.value);
                      setPhones(ensureOnePrimary(next));
                    }}>{phoneLabels.map(label => <option key={label}>{label}</option>)}<option value="Otro">Otro</option></select>
                    <span aria-hidden="true" className="pointer-events-none absolute right-1.5 text-text-muted"><ChevronDownIcon size={14} /></span>
                  </span>
                  <label htmlFor={numberId} className="sr-only">{phones.length === 1 ? "Teléfono" : `Teléfono ${index + 1}`}</label>
                  <input id={numberId} type="tel" required maxLength={80} placeholder="Número de teléfono" className={phoneInputClass} value={phone.displayValue}
                    ref={element => { if (element !== null && addedPhoneId.current === phone.contactId) { addedPhoneId.current = undefined; element.focus(); } }}
                    onChange={event => { markDirty(); setPhones(phones.map(item => item.contactId === phone.contactId ? { ...item, displayValue: event.target.value } : item)); }}
                    onBlur={() => setPhones(current => current.map(item => item.contactId === phone.contactId ? { ...item, displayValue: formatPhoneForDisplay(item.displayValue) } : item))} />
                  {customLabel && <div className="mt-1 flex min-w-0 flex-col gap-1 pb-1 text-xs text-text-muted">
                    <span className="inline-flex flex-wrap items-center gap-1.5"><label htmlFor={customLabelId}>Otra etiqueta</label><FieldHint label={`Otra etiqueta${suffix}`} text="Escribe cómo quieres llamar a este teléfono, por ejemplo Oficina." /></span>
                    <input id={customLabelId} aria-label={`Otra etiqueta${suffix}`} required maxLength={40} placeholder="Nombre de la etiqueta" className={phoneInputClass} value={phone.label} onChange={event => { markDirty(); setPhones(phones.map(item => item.contactId === phone.contactId ? { ...item, label: event.target.value } : item)); }} />
                  </div>}
                </div>
                {phones.length > 1 && <button type="button" className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-text-muted hover:bg-error-bg hover:text-error focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50" aria-label={`Quitar teléfono ${index + 1} de la ficha`} title="Quitar teléfono" onClick={() => requestRemoval(phone)}><XIcon size={18} /></button>}
              </div>;
            })}
          </div></div>}
          <button type="button" className={textActionClass} disabled={phones.length >= 20} onClick={() => {
            markDirty();
            const contactId = crypto.randomUUID();
            addedPhoneId.current = contactId;
            setPhones(ensureOnePrimary([...phones, { contactId, label: "Secundario", displayValue: "" }]));
          }}>+ Añadir teléfono</button>
          <div className={submitLabel === undefined ? "flex border-t border-border pt-2" : "flex justify-end border-t border-border pt-3"}>
            <button className={submitClass}>{submitLabel ?? "Guardar ficha"}</button>
          </div>
        </div>
      </fieldset>
    </form>
    {removal === undefined && removalProblem !== undefined && <p role="alert" className="mt-3 rounded-lg bg-error-bg p-3 text-sm">{removalProblem}</p>}
    {removal !== undefined && <PhoneRemovalDialog phone={removal.phone} customerName={customer?.displayName} alsoSavesOtherChanges={removal.alsoSavesOtherChanges}
      problem={removalProblem} onCancel={() => { setRemoval(undefined); setRemovalProblem(undefined); }} onConfirm={confirmRemoval} />}
  </section>;
}

function sameSettlementName(left: string, right: string): boolean {
  return left.localeCompare(right, "es", { sensitivity: "base" }) === 0;
}
export function AddressForm({ item, scope, branchName, feedback, validating = false, disabled, onSave, onValidate, onCancel, onEdit, onDirtyChange, expanded = true, onToggle }: {
  readonly item?: CustomerDirectoryDetailAddressV1; readonly scope: BranchScope; readonly disabled: boolean;
  readonly branchName?: string; readonly feedback?: { message: string; error: boolean } | undefined; readonly validating?: boolean;
  readonly onSave: (fields: CustomerAddressFieldsV1) => void; readonly onValidate?: () => void; readonly onCancel?: () => void;
  readonly onEdit?: () => void; readonly onDirtyChange?: ((dirty: boolean) => void) | undefined;
  readonly expanded?: boolean;
  readonly onToggle?: (() => void) | undefined;
}): ReactNode {
  const listId = useId();
  const bodyId = useId();
  const rowStatusId = useId();
  const colonyInputId = useId();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const legacyLookup = useRef(false);
  const [dirty, setDirty] = useState(false);
  const [addressLabel, setAddressLabel] = useState(item?.address.label ?? "Casa");
  const [query, setQuery] = useState(item?.address.neighborhood ?? "");
  const [selected, setSelected] = useState<SettlementSummaryV1>();
  const [branch, setBranch] = useState<SettlementSearchBranchV1>();
  const [options, setOptions] = useState<readonly SettlementSummaryV1[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string>();
  const [outsideMode, setOutsideMode] = useState(item?.address.settlementOutsideCatalog === true);
  const [outsideName, setOutsideName] = useState(item?.address.settlementOutsideCatalog === true ? item.address.neighborhood ?? "" : "");
  const [outsideConfirmed, setOutsideConfirmed] = useState(false);
  const [formError, setFormError] = useState<string>();
  const dirtyCallback = useRef(onDirtyChange);
  dirtyCallback.current = onDirtyChange;
  const deliveryScope = useMemo(() => ({ restaurantId: scope.restaurantId, branchId: scope.branchId }),
    [scope.restaurantId, scope.branchId]);

  useEffect(() => {
    setUnsavedChanges("customer-address", dirty);
    dirtyCallback.current?.(dirty);
    return () => { setUnsavedChanges("customer-address", false); };
  }, [dirty]);

  useEffect(() => {
    if (legacyLookup.current || outsideMode || selected !== undefined || item === undefined) return;
    const { neighborhood, postalCode } = item.address;
    if (item.address.settlementOutsideCatalog === true || neighborhood === null || postalCode === null) return;
    legacyLookup.current = true;
    let cancelled = false;
    void searchSettlements({ schemaVersion: 1, scope: deliveryScope, query: null, postalCode, limit: 50 })
      .then(reply => {
        if (cancelled || !reply.ok) return;
        setBranch(reply.value.branch);
        const matches = reply.value.settlements.filter(settlement => settlement.postalCode === postalCode
          && sameSettlementName(settlement.name, neighborhood));
        const only = matches.length === 1 ? matches[0] : undefined;
        if (only !== undefined) { setSelected(only); setQuery(only.name); }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [deliveryScope.branchId, deliveryScope.restaurantId, item, outsideMode, selected]);

  useEffect(() => {
    const text = query.trim();
    if (outsideMode || selected !== undefined || text.length < 2) {
      setOptions([]); setSearching(false); setSearchError(undefined); return;
    }
    let cancelled = false;
    setSearching(true); setSearchError(undefined);
    const timeout = window.setTimeout(() => {
      void searchSettlements({ schemaVersion: 1, scope: deliveryScope, query: text, postalCode: null, limit: 20 })
        .then(reply => {
          if (cancelled) return;
          if (!reply.ok) {
            setOptions([]);
            setSearchError(reply.error === "denied" ? "Tu sesión ya no permite buscar colonias." : "No se pudo buscar colonias. Reintenta.");
            return;
          }
          setOptions(reply.value.settlements);
          setBranch(reply.value.branch);
          setOpen(document.activeElement === searchInputRef.current);
        })
        .catch(() => { if (!cancelled) { setOptions([]); setSearchError("No se pudo buscar colonias. Reintenta."); } })
        .finally(() => { if (!cancelled) setSearching(false); });
    }, 500);
    return () => { cancelled = true; window.clearTimeout(timeout); };
  }, [deliveryScope.branchId, deliveryScope.restaurantId, outsideMode, query, selected]);

  function markDirty(): void { setDirty(true); dirtyCallback.current?.(true); onEdit?.(); }
  function choose(settlement: SettlementSummaryV1): void {
    setSelected(settlement); setQuery(settlement.name); setOptions([]); setOpen(false); setActive(-1);
    setFormError(undefined); markDirty();
  }
  function startOutside(): void {
    setSelected(undefined); setOutsideMode(true); setOutsideConfirmed(false);
    setOutsideName(query.trim() || item?.address.neighborhood || "");
    setOptions([]); setOpen(false); setFormError(undefined); markDirty();
  }
  function backToCatalog(): void {
    setOutsideMode(false); setOutsideConfirmed(false); setOutsideName("");
    setQuery(""); setOptions([]); setOpen(true); setFormError(undefined); markDirty();
  }
  function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === "Escape") { setOpen(false); setActive(-1); return; }
    if (options.length === 0 || !["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) return;
    if (event.key === "Enter" && (!open || active < 0)) return;
    event.preventDefault();
    if (event.key === "ArrowDown") { setOpen(true); setActive(current => current < options.length - 1 ? current + 1 : 0); return; }
    if (event.key === "ArrowUp") { setOpen(true); setActive(current => current > 0 ? current - 1 : options.length - 1); return; }
    const target = options[active];
    if (target !== undefined) choose(target);
  }

  const postalCode = selected?.postalCode ?? (outsideMode ? null : item?.address.postalCode ?? null);
  const derivedLocality = selected?.municipality ?? branch?.locality ?? item?.address.locality ?? null;
  const derivedRegion = selected?.state ?? branch?.region ?? item?.address.region ?? null;
  const derivedCountry = selected?.countryCode ?? branch?.countryCode ?? item?.address.countryCode ?? null;
  const derivedText = outsideMode ? "La ciudad, el estado y el país se toman de la sucursal."
    : [derivedLocality, derivedRegion, derivedCountry].filter(Boolean).join(", ") || "Se completan al elegir la colonia.";
  const labelClass = "flex min-w-0 flex-col gap-1 text-sm font-semibold";
  const badgeTone = validating ? "border-accent bg-accent-soft text-text"
    : dirty ? "border-border bg-bg text-text-muted"
      : item?.validatedForRequestedBranch ? "border-success bg-success-bg text-text"
        : "border-border bg-bg text-text-muted";
  const statusText = item === undefined ? null
    : validating ? "Validando…" : dirty ? "Cambios sin guardar · revalidar al guardar"
      : item.validatedForRequestedBranch ? <><span aria-hidden="true">✓</span> Revisada · {branchName ?? "Sucursal"}</>
        : "Sin revisar en esta sucursal";
  const statusBadge = item === undefined ? null : (
    <span className={"inline-flex min-h-11 items-center gap-1.5 rounded-xl border px-3 text-sm font-semibold " + badgeTone}
      role={validating ? "status" : undefined}>
      {statusText}
    </span>
  );
  const collapsible = onToggle !== undefined;
  const headingTitle = item === undefined ? "Nueva dirección"
    : [item.address.label, [item.address.streetLine, item.address.unit].filter(Boolean).join(" ")].filter(Boolean).join(" · ");
  const headingSubtitle = item === undefined ? "Agrega los datos de la nueva dirección"
    : [item.address.neighborhood, item.address.postalCode === null ? null : "C.P. " + item.address.postalCode,
      [item.address.locality, item.address.region].filter(Boolean).join(", ")].filter(Boolean).join(" · ");
  const rowSubtitle = item === undefined ? ""
    : [item.address.neighborhood, item.address.postalCode === null ? null : "C.P. " + item.address.postalCode].filter(Boolean).join(" · ")
      || headingSubtitle;
  const headerClass = "flex w-full min-w-0 flex-wrap items-center justify-between gap-3 bg-surface px-4 py-3 text-left";
  const headerContent = <>
    <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-bg text-text">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 10.5 12 3l9 7.5" /><path d="M5.5 9.5V21h13V9.5" /><path d="M9.5 21v-6h5v6" /></svg>
    </span>
    <div className="min-w-0 flex-1 basis-48">
      <h3 className="break-words font-heading text-base font-semibold">{headingTitle}</h3>
      <p className="mt-0.5 break-words text-sm text-text-muted">{headingSubtitle}</p>
    </div>
    {statusBadge}
  </>;
  const rowContent = <>
    <span aria-hidden="true" className="shrink-0 text-accent"><HomeIcon size={18} /></span>
    <span className="min-w-0 flex-1">
      <span className="block break-words font-heading text-sm font-semibold">{headingTitle}</span>
      <span className="block break-words text-xs text-text-muted">{rowSubtitle}</span>
    </span>
    <span aria-hidden="true" className={"shrink-0 text-text " + (expanded ? "rotate-180" : "")}><ChevronDownIcon size={18} /></span>
  </>;

  return <form className={collapsible ? "min-w-0" : "overflow-hidden rounded-xl border border-border bg-surface"} onChange={markDirty} onSubmit={event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (key: string): string | null => {
      const text = String(data.get(key) ?? "").trim();
      return text === "" ? null : text;
    };
    if (!outsideMode && selected === undefined) {
      setFormError("Elige una colonia del catálogo o declara que la colonia está fuera de catálogo.");
      return;
    }
    if (outsideMode && outsideName.trim() === "") {
      setFormError("Escribe el nombre de la colonia.");
      return;
    }
    if (outsideMode && !outsideConfirmed) {
      setFormError("Confirma que la colonia no aparece en el catálogo de la sucursal.");
      return;
    }
    setFormError(undefined);
    onSave({
      label: addressLabel.trim(), streetLine: value("streetLine"), unit: value("unit"),
      neighborhood: outsideMode ? outsideName.trim() : selected?.name ?? null,
      locality: selected?.municipality ?? null, region: selected?.state ?? null,
      countryCode: selected?.countryCode ?? null, postalCode: selected?.postalCode ?? null,
      references: value("references"), instructions: item?.address.instructions ?? null,
      coordinates: item?.address.coordinates ?? null,
      settlementId: selected?.settlementId ?? null, settlementOutsideCatalog: outsideMode,
    });
  }}>
    {collapsible
      ? <>
        <h3>
          <button type="button" className="flex min-h-11 w-full min-w-0 items-center gap-3 rounded-lg bg-accent-soft/50 px-3 py-2 text-left hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-accent" aria-expanded={expanded} aria-controls={bodyId} aria-describedby={rowStatusId} onClick={onToggle}>{rowContent}</button>
        </h3>
        <p id={rowStatusId} className="mt-1.5 text-xs text-text-muted" role={validating ? "status" : undefined}>
          {statusText}
          {/* The inline alert is hidden while collapsed, so a pending form error is repeated on the row. */}
          {!expanded && formError !== undefined && <span role="alert" className="block text-error">{formError}</span>}
        </p>
      </>
      : <div className={headerClass}>{headerContent}</div>}
    <div id={collapsible ? bodyId : undefined} className={collapsible && !expanded ? "hidden" : collapsible ? "mt-2 flex min-w-0 flex-col gap-4 rounded-lg border border-border p-3 @container" : "flex min-w-0 flex-col gap-4 p-4 @container"}>
      {!dirty && feedback !== undefined && <p role={feedback.error ? "alert" : "status"}
        className={"rounded-lg border p-3 text-sm " + (feedback.error ? "border-error bg-error-bg" : "border-success bg-success-bg")}>{feedback.message}</p>}
      <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-3 @7xl/profile:max-w-[60rem] @7xl/profile:@min-[86rem]:grid @7xl/profile:@min-[86rem]:max-w-none @7xl/profile:@min-[86rem]:grid-cols-2 @7xl/profile:@min-[86rem]:items-start">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_7rem] gap-3 @2xl:grid-cols-[200px_minmax(0,1fr)_160px]">
        <div className="col-span-2 flex min-w-0 flex-col gap-2 @2xl:col-span-1">
          <Field className={labelClass} label="Etiqueta">{(id) => <><select id={id} className={inputClass} value={addressLabelOptions.includes(addressLabel as typeof addressLabelOptions[number]) ? addressLabel : "Otro"} onChange={event => setAddressLabel(event.target.value === "Otro" ? "" : event.target.value)}>{addressLabelOptions.map(label => <option key={label}>{label}</option>)}<option>Otro</option></select></>}</Field>
          {!addressLabelOptions.includes(addressLabel as typeof addressLabelOptions[number]) && <Field className={labelClass} label="Otra etiqueta">{(id) => <><input id={id} required maxLength={40} className={inputClass} value={addressLabel} onChange={event => setAddressLabel(event.target.value)} /></>}</Field>}
        </div>
        <Field className={labelClass} label="Calle y número">{(id) => <input id={id} name="streetLine" maxLength={200} defaultValue={item?.address.streetLine ?? ""} autoComplete="off" className={inputClass} />}</Field>
        <Field className={labelClass} label="Interior">{(id) => <input id={id} name="unit" maxLength={200} defaultValue={item?.address.unit ?? ""} autoComplete="off" placeholder="Opcional" className={inputClass} />}</Field>
      </div>
      <div className="grid min-w-0 grid-cols-[7rem_minmax(0,1fr)] gap-3 @2xl:grid-cols-[minmax(0,1.15fr)_150px_minmax(11rem,1fr)]">
        <div className="col-span-2 flex min-w-0 flex-col gap-1 text-sm font-semibold @2xl:col-span-1">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <label htmlFor={colonyInputId}>Colonia</label>
            {!outsideMode
              ? <button type="button" onClick={startOutside} className="text-sm font-medium text-success underline underline-offset-2 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">¿No está en la lista?</button>
              : <button type="button" onClick={backToCatalog} className="text-sm font-medium text-accent underline underline-offset-2 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">Volver a buscar en el catálogo</button>}
          </div>
          {outsideMode ? (
            <input id={colonyInputId} name="outsideNeighborhood" maxLength={200} className={inputClass + " font-normal"} value={outsideName} autoComplete="off" placeholder="Nombre de la colonia"
              onChange={event => { setOutsideName(event.target.value); setFormError(undefined); }} />
          ) : (
            <div className="relative">
              <input id={colonyInputId} ref={searchInputRef} type="text" role="combobox" aria-autocomplete="list" aria-expanded={open && (searching || options.length > 0 || searchError !== undefined)} aria-controls={listId}
                aria-activedescendant={active >= 0 ? listId + "-" + active : undefined} className={inputClass + " font-normal"} value={query} autoComplete="off" placeholder="Escribe parte del nombre de la colonia"
                onChange={event => { setSelected(undefined); setQuery(event.target.value); setOpen(true); setActive(-1); setFormError(undefined); }}
                onFocus={() => setOpen(true)} onBlur={() => window.setTimeout(() => { if (document.activeElement !== searchInputRef.current) setOpen(false); }, 0)}
                onKeyDown={onSearchKeyDown} />
              {open && (searching || options.length > 0 || searchError !== undefined) && <div className="absolute left-0 right-0 top-full z-10 mt-1 max-h-64 overflow-y-auto rounded-lg border border-border bg-surface p-1 shadow-lg">
                {searching && <p role="status" className="px-3 py-2 text-sm font-normal text-text-muted">Buscando colonias…</p>}
                {searchError !== undefined && <p role="alert" className="px-3 py-2 text-sm font-normal">{searchError}</p>}
                {!searching && searchError === undefined && options.length === 0 && query.trim().length >= 2 && <p className="px-3 py-2 text-sm font-normal text-text-muted">Sin coincidencias en el catálogo.</p>}
                {options.length > 0 && <ul id={listId} role="listbox" aria-label="Colonias del catálogo">{options.map((option, index) => <li key={option.settlementId} role="presentation">
                  <button id={listId + "-" + index} type="button" role="option" aria-selected={active === index}
                    className={"min-h-11 w-full rounded-md px-3 py-2 text-left font-normal focus-visible:outline-2 focus-visible:outline-accent " + (active === index ? "bg-bg" : "hover:bg-bg")}
                    onMouseDown={event => event.preventDefault()} onPointerMove={() => setActive(index)} onClick={() => choose(option)}>
                    <span className="block font-semibold">{option.name}</span>
                    <span className="block break-words text-xs text-text-muted">CP {option.postalCode} · {option.settlementType} · {option.municipality}, {option.state}</span>
                  </button>
                </li>)}</ul>}
              </div>}
            </div>
          )}
        </div>
        <Field className={labelClass} label="C. postal">{(id) => <input id={id} className={inputClass + " font-normal"} value={postalCode ?? ""} readOnly aria-readonly="true" />}</Field>
        <Field className={labelClass} label="Localidad, estado y país">{(id) => <input id={id} className={inputClass + " min-w-0 border-border bg-border/40 font-normal text-text-muted"} value={derivedText} readOnly aria-readonly="true" />}</Field>
      </div>
      {outsideMode && <div className="@min-[86rem]:col-span-2 grid min-w-0 gap-2 rounded-lg border border-border bg-bg p-3 text-sm font-normal">
        <p role="note">Colonia fuera del catálogo. El domicilio queda sin zona y el envío requiere cuota manual de un supervisor.</p>
        <label className="flex min-h-11 items-start gap-2"><input type="checkbox" className="mt-1 size-5 shrink-0" checked={outsideConfirmed}
          onChange={event => { setOutsideConfirmed(event.target.checked); setFormError(undefined); }} /><span>Confirmo que esta colonia no aparece en el catálogo de la sucursal.</span></label>
      </div>}
      <Field className={labelClass + " @min-[86rem]:col-span-2"} label="Referencias (opcional)">{(id) => <input id={id} name="references" maxLength={500} defaultValue={item?.address.references ?? ""} autoComplete="off" className={inputClass + " font-normal"} />}</Field>
      {formError !== undefined && <p role="alert" className="@min-[86rem]:col-span-2 rounded-lg bg-error-bg p-3 text-sm font-normal">{formError}</p>}
      <div className="@min-[86rem]:col-span-2 flex min-w-0 flex-col gap-3 @2xl:flex-row @2xl:items-center @2xl:justify-between">
        <p className="max-w-2xl text-xs leading-relaxed text-text-muted">Editar invalida la revisión. Cotiza antes de confirmar.</p>
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          {onCancel !== undefined && <button type="button" className={uiButton("secondary")} onClick={onCancel}>Cancelar</button>}
          {onValidate !== undefined && <button type="button" className={uiButton("secondary")} disabled={disabled || dirty || item?.validatedForRequestedBranch === true} onClick={onValidate}>{validating ? "Validando…" : "Validar dirección"}</button>}
          <button className={uiButton("primary")}>Guardar dirección</button>
        </div>
      </div>
      </fieldset>
    </div>
  </form>;
}
