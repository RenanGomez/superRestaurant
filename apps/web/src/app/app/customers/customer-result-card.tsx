"use client";

import type { CustomerSearchCandidateV1, CustomerSearchModeV1 } from "@super-restaurant/shared-types";
import type { ReactNode } from "react";

import { customerAddressLabel, customerInitials, highlightCustomerMatch } from "../../../lib/customer-search-ui";
import { ChevronRightIcon, HomeIcon, NewCaptureIcon, PersonIcon, PhoneIcon } from "./customer-ui-icons";

function Highlighted({ mode, query, text }: { readonly mode: CustomerSearchModeV1; readonly query: string; readonly text: string }): ReactNode {
  return <>{highlightCustomerMatch(text, query, mode).map((part, index) => (
    part.match
      ? <mark key={index} className="rounded bg-accent-soft px-0.5 text-accent-hover">{part.text}</mark>
      : <span key={index}>{part.text}</span>
  ))}</>;
}

export interface CustomerResultCardProps {
  readonly customer: CustomerSearchCandidateV1;
  /** Last submitted or typed query, used only to highlight the matching fragment. */
  readonly query: string;
  readonly active?: boolean;
  readonly disabled: boolean;
  /** When present the primary button becomes a listbox option (`customer-option-*`). */
  readonly optionId?: string;
  readonly onOpen: () => void;
  readonly onNewCapture: () => void;
  readonly onPointerMove?: () => void;
}

/**
 * Search hit shared by the autocomplete dropdown and the submitted results: avatar, highlighted
 * name/phones/addresses and the two clear actions (open the file or start a new capture).
 */
export function CustomerResultCard({ active = false, customer, disabled, optionId, onNewCapture, onOpen, onPointerMove, query }: CustomerResultCardProps): ReactNode {
  const initials = customerInitials(customer.displayName);
  const nameHighlightMode: CustomerSearchModeV1 = "name";
  const addressHighlightMode: CustomerSearchModeV1 = "name";
  const addresses = customer.addresses.slice(0, 4);
  const hiddenAddresses = customer.addresses.length - addresses.length;
  return <div className={`flex min-w-0 flex-col gap-2 rounded-xl px-3 py-3 transition-colors sm:flex-row sm:items-start sm:gap-3 sm:px-4 ${active ? "bg-bg" : "hover:bg-bg/70"}`}>
    <button id={optionId} type="button" role={optionId === undefined ? undefined : "option"} aria-selected={optionId === undefined ? undefined : active}
      className="flex min-h-11 min-w-0 flex-1 items-start gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      onMouseDown={(event) => event.preventDefault()} onPointerMove={onPointerMove} onClick={onOpen}>
      <span aria-hidden="true" className="mt-0.5 inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[13px] font-bold text-accent-hover">
        {initials === "" ? <PersonIcon size={20} /> : initials}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[15px] font-semibold leading-snug text-text">
          <Highlighted mode={nameHighlightMode} query={query} text={customer.displayName} />
        </span>
        <span className="mt-1 grid gap-1">
          {customer.phones.length === 0
            ? <span className="flex items-center gap-2 text-[13px] text-text-muted"><PhoneIcon size={15} /><span>Sin teléfono</span></span>
            : customer.phones.map((phone) => <span key={phone.contactId} className="flex min-w-0 items-start gap-2 text-[13px] font-medium text-text" title={phone.label}>
              <span className="mt-0.5 shrink-0 text-text-muted"><PhoneIcon size={15} /></span>
              <span className="break-words"><Highlighted mode="phone" query={query} text={phone.displayValue} /></span>
            </span>)}
        </span>
        <span className="mt-1 grid gap-1">
          {addresses.length === 0
            ? <span className="flex items-center gap-2 text-[12.5px] text-text-muted"><HomeIcon size={15} /><span>Sin direcciones</span></span>
            : addresses.map((address) => {
              const text = customerAddressLabel(address);
              return <span key={address.addressId} className="flex min-w-0 items-start gap-2 text-[12.5px] text-text-muted">
                <span className="mt-0.5 shrink-0"><HomeIcon size={15} /></span>
                <span className="break-words"><Highlighted mode={addressHighlightMode} query={query} text={text === "" ? "Dirección sin datos" : text} /></span>
              </span>;
            })}
          {hiddenAddresses > 0 && <span className="pl-7 text-[12px] text-text-muted">+{hiddenAddresses} dirección{hiddenAddresses === 1 ? "" : "es"} más</span>}
        </span>
      </span>
    </button>
    <div className="flex shrink-0 flex-row items-stretch gap-2 pl-14 sm:flex-col sm:items-end sm:justify-center sm:gap-1 sm:pl-0">
      <button type="button" disabled={disabled}
        className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-accent bg-accent px-3 text-[12.5px] font-semibold text-white hover:border-accent-hover hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-70 sm:flex-none"
        aria-label={`Nueva captura para ${customer.displayName}`}
        onMouseDown={(event) => event.preventDefault()} onPointerMove={onPointerMove}
        onClick={(event) => {
          event.stopPropagation();
          onNewCapture();
        }}>
        <NewCaptureIcon size={16} />
        Nueva captura
      </button>
      <button type="button" disabled={disabled}
        className="inline-flex min-h-11 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-lg px-2 text-[12px] font-semibold text-text-muted hover:bg-bg hover:text-accent focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-70 sm:flex-none"
        aria-label={`Ver ficha de ${customer.displayName}`}
        onMouseDown={(event) => event.preventDefault()} onPointerMove={onPointerMove}
        onClick={(event) => {
          event.stopPropagation();
          onOpen();
        }}>
        Ver ficha
        <ChevronRightIcon size={15} />
      </button>
    </div>
  </div>;
}
