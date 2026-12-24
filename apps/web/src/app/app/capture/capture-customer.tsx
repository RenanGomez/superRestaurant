"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type {
  BranchScope,
  CustomerAddressFieldsV1,
  CustomerDirectoryDetailAddressV1,
  CustomerDirectoryDetailV1,
} from "@super-restaurant/shared-types";
import { uiButton } from "../../../lib/ui-classes";
import { matchDeliveryAddress } from "../delivery-match-action";
import { AddressForm, type CustomerAction, type CustomerActionResult } from "../customers/customer-editor";

const button = uiButton();

type RowNote = { readonly key: string; readonly text: string; readonly conflict: boolean; readonly blocked: "coverage" | "validation" | false;
  /** Address version plus content; a note only belongs to the snapshot it described. */
  readonly signature?: string };

function addressSignature(item: CustomerDirectoryDetailAddressV1): string {
  return JSON.stringify([item.version, item.address]);
}

function coverageReason(item: CustomerDirectoryDetailAddressV1): string {
  const { postalCode, locality } = item.address;
  if (postalCode !== null && locality !== null) return `CP ${postalCode} sin zona en ${locality}`;
  if (postalCode !== null) return `CP ${postalCode} sin zona`;
  if (locality !== null) return `Sin zona en ${locality}`;
  return "Sin zona para esta dirección";
}

const errorTexts = {
  invalid: "Revisa los datos de la dirección.",
  denied: "Tu sesión o permisos ya no permiten editar este cliente.",
  conflict: "Estos datos cambiaron en otra estación. Actualiza antes de continuar.",
  missing: "El cliente o la dirección ya no está disponible.",
  unavailable: "No se pudo confirmar el resultado. Reintenta.",
} as const;

export interface CaptureCustomerCardProps {
  readonly scope: BranchScope;
  readonly deviceId: string;
  readonly locked: boolean;
  readonly detail: CustomerDirectoryDetailV1;
  /** The phone currently saved in the capture for this customer, if any. */
  readonly selectedContact: string | undefined;
  /** True only when the capture already holds a customer snapshot for this very customer. */
  readonly customerSaved: boolean;
  readonly selectedAddress: string | undefined;
  readonly directoryAction: (operation: CustomerAction, input: unknown) => Promise<CustomerActionResult>;
  readonly onDetail: (detail: CustomerDirectoryDetailV1) => void;
  readonly onSelectPhone: (contactId: string) => void;
  readonly onUseAddress: (addressId: string, version: number) => Promise<"ok" | "busy" | "error">;
  /** Incremented by the toolbar action to open the new-address form. */
  readonly addAddressRequest?: number | undefined;
  /** Customer actions shown in one row at the top of the card. */
  readonly toolbar?: ReactNode;
}

export function CaptureCustomerCard({ scope, deviceId, locked, detail, selectedContact, customerSaved, selectedAddress,
  directoryAction, onDetail, onSelectPhone, onUseAddress, addAddressRequest, toolbar }: CaptureCustomerCardProps): ReactNode {
  const [working, setWorking] = useState<string>();
  const [note, setNote] = useState<RowNote>();
  const [editing, setEditing] = useState<string>();
  const [showAllAddresses, setShowAllAddresses] = useState(false);
  const handledAddRequest = useRef(addAddressRequest ?? 0);
  const previousSelectedAddress = useRef(selectedAddress);
  const customerId = detail.customer.customerId;
  const phone = detail.customer.phones.find((item) => item.contactId === selectedContact);
  const disabled = locked || working !== undefined;
  const canUse = customerSaved && !disabled;

  useEffect(() => {
    if (addAddressRequest === undefined || addAddressRequest === handledAddRequest.current) return;
    handledAddRequest.current = addAddressRequest;
    setNote(undefined);
    setEditing("new");
  }, [addAddressRequest]);

  useEffect(() => {
    if (previousSelectedAddress.current === selectedAddress) return;
    previousSelectedAddress.current = selectedAddress;
    setShowAllAddresses(false);
  }, [selectedAddress]);

  function command(expectedVersion: number): Record<string, unknown> {
    return { schemaVersion: 1, scope, customerId, expectedVersion, deviceId, eventId: crypto.randomUUID(),
      idempotencyKey: crypto.randomUUID(), occurredAt: new Date().toISOString() };
  }

  async function refresh(): Promise<void> {
    setWorking("refresh");
    try {
      const reply = await directoryAction("detail", { schemaVersion: 1, scope, customerId });
      if (reply.ok && "customer" in reply.value) { onDetail(reply.value); setNote(undefined); }
      else setNote({ key: "card", text: errorTexts.unavailable, conflict: false, blocked: false });
    } catch { setNote({ key: "card", text: errorTexts.unavailable, conflict: false, blocked: false }); }
    setWorking(undefined);
  }

  function fail(key: string, reply: Extract<CustomerActionResult, { ok: false }>): void {
    setNote({ key, text: errorTexts[reply.error], conflict: reply.error === "conflict", blocked: false });
  }

  /** validate (when needed) -> informational coverage -> select for the capture, all in one tap. */
  async function useAddress(item: CustomerDirectoryDetailAddressV1): Promise<void> {
    const key = item.addressId;
    setNote(undefined);
    let current = item;
    if (!item.validatedForRequestedBranch) {
      let reply: CustomerActionResult;
      try { reply = await directoryAction("validate", { ...command(item.version), addressId: item.addressId }); }
      catch { reply = { ok: false, error: "unavailable" }; }
      if (!reply.ok) { fail(key, reply); return; }
      if (!("customer" in reply.value)) { setNote({ key, text: errorTexts.unavailable, conflict: false, blocked: false }); return; }
      onDetail(reply.value);
      const fresh = reply.value.addresses.find((entry) => entry.addressId === item.addressId);
      if (fresh === undefined || !fresh.validatedForRequestedBranch) {
        const text = "La dirección no quedó validada para esta sucursal.";
        setNote(fresh === undefined ? { key, text, conflict: false, blocked: "validation" }
          : { key, text, conflict: false, blocked: "validation", signature: addressSignature(fresh) });
        return;
      }
      current = fresh;
    }
    try {
      const match = await matchDeliveryAddress({ schemaVersion: 1, ...scope,
        address: {
          settlementId: current.address.settlementId ?? null,
          neighborhood: current.address.neighborhood,
          postalCode: current.address.postalCode,
          locality: current.address.locality,
          settlementOutsideCatalog: current.address.settlementOutsideCatalog ?? false,
        } });
      if (match.ok && match.value.coverageStatus === "not_covered") {
        const reason = match.value.reason?.message ?? `${coverageReason(current)}. Esta sucursal no entrega ahí.`;
        setNote({ key, text: `${reason} Pide a un supervisor para autorizar la cuota manual.`, conflict: false, blocked: "coverage",
          signature: addressSignature(current) });
        return;
      }
    } catch { /* Coverage is informational here; the quote step confirms it. */ }
    let saved = await onUseAddress(current.addressId, current.version);
    if (saved === "busy") {
      setNote({ key, text: "Espera a que termine la operación en curso.", conflict: false, blocked: false });
      await new Promise<void>((resolve) => { setTimeout(resolve, 300); });
      saved = await onUseAddress(current.addressId, current.version);
    }
    if (saved === "ok") setNote(undefined);
    else setNote({ key, text: saved === "busy" ? "Espera a que termine la operación en curso." : errorTexts.unavailable, conflict: false, blocked: false });
  }

  async function saveAddress(existing: CustomerDirectoryDetailAddressV1 | undefined, fields: CustomerAddressFieldsV1): Promise<void> {
    const key = existing?.addressId ?? "new";
    const addressId = existing?.addressId ?? crypto.randomUUID();
    setWorking(key); setNote(undefined);
    try {
      let reply: CustomerActionResult;
      try { reply = await directoryAction("address", { ...command(existing?.version ?? 0), addressId, address: fields }); }
      catch { reply = { ok: false, error: "unavailable" }; }
      if (!reply.ok) { fail(key, reply); return; }
      if (!("customer" in reply.value)) { setNote({ key, text: errorTexts.unavailable, conflict: false, blocked: false }); return; }
      onDetail(reply.value);
      setEditing(undefined);
      const saved = reply.value.addresses.find((entry) => entry.addressId === addressId);
      if (saved !== undefined) await useAddress(saved);
    } finally { setWorking(undefined); }
  }

  async function chooseAddress(item: CustomerDirectoryDetailAddressV1): Promise<void> {
    setWorking(item.addressId);
    try { await useAddress(item); } finally { setWorking(undefined); }
  }

  const noteBox = (value: RowNote | undefined): ReactNode => value !== undefined && <div role="alert" className="mt-2 text-sm text-error">
    <p>{value.text}</p>
    {value.conflict && <button type="button" className={`${button} mt-2`} disabled={working !== undefined} onClick={() => void refresh()}>Actualizar</button>}
  </div>;

  const noteFor = (key: string): ReactNode => noteBox(note?.key === key ? note : undefined);

  /** A row note stops applying as soon as its address changes version or content. */
  const noteForAddress = (item: CustomerDirectoryDetailAddressV1): RowNote | undefined => note?.key === item.addressId
    && (note.signature === undefined || note.signature === addressSignature(item)) ? note : undefined;
  const activeAddress = selectedAddress === undefined
    ? undefined : detail.addresses.find((item) => item.addressId === selectedAddress);

  const toolbarRow = toolbar !== undefined && toolbar !== null
    && <div className="mb-3 flex flex-wrap items-center justify-between gap-2">{toolbar}</div>;

  if (customerSaved && phone !== undefined && activeAddress !== undefined && editing === undefined && !showAllAddresses) {
    return <div data-testid="capture-customer-card">
      {toolbarRow}
      <div className={toolbarRow === false ? "-m-4 rounded-xl bg-success-bg p-4 sm:-m-5 sm:p-5" : "rounded-lg bg-success-bg p-3"}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
          <span className="font-semibold">{detail.customer.displayName}</span>
          <span>{phone.displayValue}</span>
          <span className="font-semibold">Dirección</span>
          <span className="break-words">{[activeAddress.address.streetLine, activeAddress.address.unit].filter(Boolean).join(" ")}</span>
          <span className="break-words text-text-muted">{[activeAddress.address.neighborhood, activeAddress.address.locality, activeAddress.address.postalCode].filter(Boolean).join(", ")}</span>
          <span className="font-semibold">{activeAddress.address.label}</span>
        </p>
        <button type="button" className={`${button} shrink-0`} disabled={disabled}
          onClick={() => { setNote(undefined); setShowAllAddresses(true); }}>Cambiar</button>
      </div>
      {noteFor("card")}
      </div>
    </div>;
  }

  return <div data-testid="capture-customer-card">
    {toolbarRow}
    {!(customerSaved && phone !== undefined) && <div className="mb-4">
      <h3 className="font-heading text-base font-semibold">{detail.customer.displayName}</h3>
      <p className="mt-1 text-sm text-text-muted">{detail.customer.phones.length > 1 ? "Elige el teléfono del cliente para este pedido." : "Usa el teléfono del cliente para este pedido."}</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">{detail.customer.phones.map((item) => <button key={item.contactId} type="button" className={`${button} text-left`}
        disabled={locked || working !== undefined} onClick={() => onSelectPhone(item.contactId)}>{item.label}: {item.displayValue}</button>)}</div>
    </div>}
    <h4 className="sr-only">Direcciones</h4>
    {!customerSaved && detail.addresses.length > 0 && <p className="mt-1 text-xs text-text-muted">Elige primero el teléfono para poder usar una dirección.</p>}
    {detail.addresses.length === 0 && <p className="mt-2 text-sm">Este cliente no tiene direcciones. Agrega una para el domicilio.</p>}
    <div className="mt-2 grid gap-2">{detail.addresses.map((item) => {
      const rowNote = noteForAddress(item);
      const blocked = rowNote !== undefined && rowNote.blocked !== false;
      const inUse = selectedAddress === item.addressId;
      return <article key={`${item.addressId}/${item.version}`} className="flex flex-col gap-3 rounded-lg border border-border p-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
            <strong className="font-semibold">{item.address.label}</strong>
            <span className="break-words">{[item.address.streetLine, item.address.unit].filter(Boolean).join(" ")}</span>
            <span className="break-words text-text-muted">{[item.address.neighborhood, item.address.locality, item.address.postalCode].filter(Boolean).join(", ")}</span>
            <span className="basis-full text-xs font-semibold">{rowNote?.blocked === "coverage" ? rowNote.text
              : item.validatedForRequestedBranch && rowNote?.blocked !== "validation" ? "Validada para esta sucursal" : "Sin validar"}{inUse ? " · En uso en esta captura" : ""}</span>
          </p>
          {editing === item.addressId && <div className="mt-3"><AddressForm item={item} scope={scope} disabled={disabled}
            onSave={(fields) => void saveAddress(item, fields)} onCancel={() => setEditing(undefined)} /></div>}
          {noteBox(rowNote)}
        </div>
        {editing !== item.addressId && <div className="flex shrink-0 flex-wrap justify-end gap-2">
          <button type="button" className={button} disabled={!canUse || blocked} onClick={() => void chooseAddress(item)}>
            {working === item.addressId ? "Validando…" : "Usar esta dirección"}</button>
          <button type="button" className={button} disabled={disabled} onClick={() => { setNote(undefined); setEditing(item.addressId); }}>Editar</button>
        </div>}
      </article>;
    })}</div>
    {detail.addressesTruncated && <p role="status" className="mt-2 text-xs text-text-muted">Se muestran las primeras 20 direcciones.</p>}
    {editing === "new" && <div className="mt-3"><AddressForm scope={scope} disabled={disabled} onSave={(fields) => void saveAddress(undefined, fields)} onCancel={() => setEditing(undefined)} /></div>}
    {noteFor("new")}{noteFor("card")}
  </div>;
}
