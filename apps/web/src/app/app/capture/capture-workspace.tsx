"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type {
  BranchScope,
  CaptureAssignmentCandidateV1,
  CaptureDeliveryInstructionSuggestionV1,
  CaptureDeliveryInstructionSuggestionsV1,
  CaptureCustomerSnapshotV1,
  CaptureLineQuoteResultV1,
  CaptureDraftDetailV1,
  CaptureDraftDetailV2,
  CaptureDraftSummaryV1,
  CaptureTrayItemV2,
  CapturePaymentBasisV1,
  CapturePaymentIntentMethodV1,
  CapturePaymentIntentProjectionV1,
  CapturePaymentIntentV1,
  CaptureFulfillmentChannelV1,
  CaptureFulfillmentSnapshotV1,
  CaptureMutationResultV1,
  CaptureRepeatOrderPlanSummaryV1,
  CaptureSelectionPlanProjectionV1,
  CaptureSourceChannelV1,
  CaptureWorkspaceV5,
  CaptureWorkTrayResultV1,
  CaptureWorkTrayResultV2,
  DeliveryQuoteV1,
  DeliveryZoneMatchResultV1,
  CustomerDirectoryDetailV1,
  LineFractionV1,
  MenuCatalogStateV1,
  MenuModifierGroupV1,
  MenuProductV1,
  OrderDetailV1,
} from "@super-restaurant/shared-types";

import { canStartCapture, captureDeviceId, clearPendingCaptureAutosave, persistPendingCaptureAutosave, readPendingCaptureAutosave,
  rehydrateCaptureWorkspace, resolveLinkedCaptureDraft, isRecoverableCaptureDraft, shouldRenewLease,
  type CaptureRequestResult, type RehydratedCaptureWorkspace } from "../../../lib/capture-workspace";
import { Field } from "../../../components/field-hint";
import { formatMinorUnits } from "../../../lib/branch-order-work-tray";
import { captureKitchenResultText, captureKitchenSend, chunkOrderItemIds, type OrderDetailRequestResult, type OrderMutationRequestResult } from "../../../lib/order-detail";
import { draftLinesFromProjection, splitLostMessage } from "../../../lib/line-halves";
import { groupsForProduct } from "../../../lib/menu-groups";
import { applyLineChange, buildSelectionPlan, type SelectionPlanLineDraft,
  type SelectionPlanModifierGroupDraft } from "../../../lib/capture-selection";
import type { CaptureConfirmationContext } from "../../../lib/capture-confirmation-context";
import { captureReadyKey, draftRowHeading, stickyColumnTop } from "../../../lib/capture-ui";
import { ariaKeyShortcut, dispatchShortcut, type ShortcutTable } from "../../../lib/shortcut-dispatch";
import { takePendingCaptureCustomer } from "../../../lib/pending-capture";
import { setUnsavedChanges } from "../../../lib/unsaved-changes";
import { matchDeliveryAddress } from "../delivery-match-action";
import { customerDirectoryAction } from "../customers/actions";
import { CaptureCustomerCard } from "./capture-customer";
import { CaptureCustomerSearch } from "./capture-customer-search";
import {
  deliveryQuoteBlocksConfirm, deliveryQuoteScheduledForInputValue, isSwitchingToAnotherCapture,
  paymentIntentBlocksConfirm,
} from "../../../lib/capture-payment";
import type { CaptureWorkspaceOperation, CaptureWorkspaceResult } from "./actions";
import { useCaptureOrigin } from "./capture-origin";
import { CaptureOriginChooser } from "./capture-origin-chooser";
import { CaptureTableChooser } from "./capture-table-chooser";
import { CaptureTransfer } from "./capture-transfer";
import { CaptureDeliveryInstructions } from "./capture-delivery-instructions";
import { CaptureConfirmed } from "./capture-confirmed";
import { CaptureDeliveryQuote } from "./capture-delivery-quote";
import { useNavigationTrail } from "../navigation-trail";
import { CaptureMenu } from "./capture-menu";
import { CapturePayment } from "./capture-payment";
import { CaptureTicket } from "./capture-ticket";
import { buildKitchenDocuments, type PrintDocument } from "../../../lib/print-documents";
import { PrintPreview } from "../print-preview";
import { ProductSheet } from "./product-sheet";
import type { PizzaLineV2 } from "../../../lib/pizza-capture";
import { uiButton } from "../../../lib/ui-classes";

const panel = "rounded-xl border border-border bg-surface p-4 sm:p-5";
const landingPanel = "min-w-0 rounded-2xl border border-border bg-surface p-5 shadow-sm sm:p-6";
const button = uiButton();
const input = "min-h-11 rounded-lg border border-border bg-bg px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-accent";
const modalityBase = "inline-flex min-h-20 w-full items-center justify-center gap-3 rounded-2xl border-2 px-4 text-base font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60";
const modalitySelected = `${modalityBase} border-[oklch(42%_0.09_205)] bg-[oklch(96%_0.02_205)] text-text shadow-sm`;
const modalityIdle = `${modalityBase} border-border bg-surface text-text hover:bg-bg`;
const messages = {
  invalid: "Revisa la selección. La dirección debe estar completa y validada para esta sucursal.",
  denied: "Tu sesión o permisos ya no permiten operar esta captura.",
  conflict: "Otra estación tomó esta captura o se venció tu tiempo de atención. Vuelve a tomarla.",
  missing: "La captura o ficha ya no está disponible.",
  unavailable: "No se pudo confirmar el resultado. Tu selección local sigue visible; reintenta exactamente la misma operación.",
} as const;
interface CaptureWorkspaceParameters {
  readonly initialDraftId?: string;
  readonly initialCustomerId?: string;
  readonly scope: BranchScope;
  readonly action: (operation: CaptureWorkspaceOperation, input: unknown) => Promise<CaptureWorkspaceResult>;
  readonly quoteLine: (input: unknown) => Promise<CaptureRequestResult<CaptureLineQuoteResultV1>>;
  readonly confirmationContext?: CaptureConfirmationContext;
  readonly canManageAssignment: boolean;
  readonly catalog: MenuCatalogStateV1;
  readonly reloadCatalog: (scope: BranchScope) => Promise<MenuCatalogStateV1 | undefined>;
  readonly orderDetail: (orderId: string) => Promise<OrderDetailRequestResult>;
  readonly sendToKitchen: (orderId: string, expectedVersion: number, orderItemIds: readonly string[], eventId: string,
    idempotencyKey: string, occurredAt: string, deviceId: string) => Promise<OrderMutationRequestResult>;
}
type ActionReply = Awaited<ReturnType<CaptureWorkspaceParameters["action"]>>;
type CaptureStep = "order" | "customer" | "delivery";

export function CaptureWorkspace({ scope, action, quoteLine, confirmationContext, canManageAssignment, catalog: initialCatalog,
  reloadCatalog, orderDetail, sendToKitchen, initialDraftId, initialCustomerId }: CaptureWorkspaceParameters): ReactNode {
  const { setOrigin: setHeaderOrigin, setCustomer: setHeaderCustomer, setTable: setHeaderTable,
    chooserOpen: originChooserOpen, setChooserOpen: setOriginChooserOpen, statusSlot, actionsSlot } = useCaptureOrigin();
  const { pushWithTrail, collapseTrailToCurrent } = useNavigationTrail();
  const [catalog, setCatalog] = useState(initialCatalog);
  const [catalogReloading, setCatalogReloading] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [deviceId] = useState(() => captureDeviceId(typeof window === "undefined" ? undefined : window.localStorage,
    () => crypto.randomUUID()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<keyof typeof messages>();
  const [errorOperation, setErrorOperation] = useState<CaptureWorkspaceOperation>();
  const [errorCode, setErrorCode] = useState<string>();
  const [pending, setPending] = useState<{ operation: CaptureWorkspaceOperation; command: unknown }>();
  const [capture, setCapture] = useState<CaptureDraftDetailV1 | CaptureDraftDetailV2>();
  const [kitchenDetail, setKitchenDetail] = useState<OrderDetailV1>();
  const [printDocuments, setPrintDocuments] = useState<readonly PrintDocument[]>();
  const [kitchenLoading, setKitchenLoading] = useState(false);
  const [kitchenSending, setKitchenSending] = useState(false);
  const [kitchenNotice, setKitchenNotice] = useState<string>();
  const [kitchenSent, setKitchenSent] = useState(false);
  const kitchenInFlight = useRef(false);
  const [leaseClock, setLeaseClock] = useState(() => Date.now());
  const [tray, setTray] = useState<readonly (CaptureDraftSummaryV1 | CaptureTrayItemV2)[]>([]);
  const [showAllDrafts, setShowAllDrafts] = useState(false);
  const [linkedDraft, setLinkedDraft] = useState<RehydratedCaptureWorkspace>();
  const initialLoadStarted = useRef(false);
  const lastInteractionAt = useRef(0);
  const autoQuoteAttempt = useRef<string | null>(null);
  const [assignmentCandidates, setAssignmentCandidates] = useState<readonly CaptureAssignmentCandidateV1[]>([]);
  const [transferTarget, setTransferTarget] = useState("");
  const [transferConfirmed, setTransferConfirmed] = useState(false);
  const [noSaleOpen, setNoSaleOpen] = useState(false);
  const [noSaleReason, setNoSaleReason] = useState("");
  const [deliveryDetailsOpen, setDeliveryDetailsOpen] = useState(false);
  const [moreDetailsOpen, setMoreDetailsOpen] = useState(false);
  const [confirmDetailsOpen, setConfirmDetailsOpen] = useState(false);
  const [noSaleNotice, setNoSaleNotice] = useState(false);
  const [holdNotice, setHoldNotice] = useState(false);
  const [takeoverDraftId, setTakeoverDraftId] = useState("");
  const [takeoverReason, setTakeoverReason] = useState("");
  const [takeoverConfirmed, setTakeoverConfirmed] = useState(false);
  const [customer, setCustomer] = useState<CustomerDirectoryDetailV1>();
  const [customerSnapshot, setCustomerSnapshot] = useState<CaptureCustomerSnapshotV1 | null>(null);
  const [fulfillmentSnapshot, setFulfillmentSnapshot] = useState<CaptureFulfillmentSnapshotV1 | null>(null);
  const [addressMatch, setAddressMatch] = useState<{ snapshotRef: string; value: DeliveryZoneMatchResultV1 | null }>();
  const [repeatOrderPlan, setRepeatOrderPlan] = useState<CaptureRepeatOrderPlanSummaryV1 | null>(null);
  const [addAddressRequest, setAddAddressRequest] = useState(0);
  const [selectedContact, setSelectedContact] = useState<string>();
  const [selectedAddress, setSelectedAddress] = useState<string>();
  const [landingCustomer, setLandingCustomer] = useState<CustomerDirectoryDetailV1>();
  const [landingContactId, setLandingContactId] = useState("");
  const [landingCustomerError, setLandingCustomerError] = useState(false);
  const [preparingDirectCustomer, setPreparingDirectCustomer] = useState(false);
  const [hideCustomerSearch, setHideCustomerSearch] = useState(false);
  const [chooserAfterConfirm, setChooserAfterConfirm] = useState(false);
  const pendingCustomerRef = useRef<string | undefined>(initialCustomerId);
  const cachedCustomerRef = useRef<CustomerDirectoryDetailV1 | undefined>(undefined);
  const detailPrefetchRef = useRef<Promise<CustomerDirectoryDetailV1 | undefined> | undefined>(undefined);
  const phoneOriginRef = useRef<HTMLButtonElement>(null);
  // shortcut: the Capture draft contract has no pickup-name/phone fields yet. The name stays in
  // this landing's local state (it only gates "Nueva captura") until a separate API task can
  // carry it on the draft; it is never invented into a server command here.
  const [pickupName, setPickupName] = useState("");
  const [pickupPhone, setPickupPhone] = useState("");
  const [sourceChannel, setSourceChannel] = useState<CaptureSourceChannelV1>("phone");
  const [fulfillmentChannel, setFulfillmentChannel] = useState<CaptureFulfillmentChannelV1 | null>("delivery");
  const [deliveryInstructions, setDeliveryInstructions] = useState("");
  const [deliveryInstructionSuggestions, setDeliveryInstructionSuggestions] = useState<readonly CaptureDeliveryInstructionSuggestionV1[]>([]);
  const [selectedTableId, setSelectedTableId] = useState("");
  const [tableChooserOpen, setTableChooserOpen] = useState(false);
  const [scheduledFor, setScheduledFor] = useState("");
  const [deliveryQuote, setDeliveryQuote] = useState<DeliveryQuoteV1 | null>(null);
  const [paymentIntent, setPaymentIntentState] = useState<CapturePaymentIntentV1 | null>(null);
  const [paymentProjection, setPaymentProjection] = useState<CapturePaymentIntentProjectionV1 | null>(null);
  // H25: the pricing basis alone (no method/tender/tip), present whenever the lines are priced,
  // even before any payment intent exists -- lets the "Cobro" summary and cash shortcuts show
  // real numbers before the operator picks a method.
  const [paymentBasis, setPaymentBasis] = useState<CapturePaymentBasisV1 | null>(null);
  const [paymentIntentNotice, setPaymentIntentNotice] = useState<string>();
  const [quoteError, setQuoteError] = useState<string>();
  // True once the scheduled-delivery time has been edited after a quote was already frozen for a
  // DIFFERENT time: the frozen quote's fee/coverage/promise were computed for the old time, so it
  // must never be shown as confirmable until a fresh quote replaces it. Never computed locally --
  // just a flag that the confirm button and a re-quote prompt key off of.
  const [quoteRequestedForDiffers, setQuoteRequestedForDiffers] = useState(false);
  const [selectionProjection, setSelectionProjection] = useState<CaptureSelectionPlanProjectionV1 | null>(null);
  const [sheetProduct, setSheetProduct] = useState<MenuProductV1>();
  const [sheetGroups, setSheetGroups] = useState<readonly MenuModifierGroupV1[]>([]);
  const [sheetConfirmedTotalMinor, setSheetConfirmedTotalMinor] = useState<number | null>();
  const [sheetEditLine, setSheetEditLine] = useState<SelectionPlanLineDraft>();
  const [sheetError, setSheetError] = useState<string>();
  const [instructionsFeedback, setInstructionsFeedback] = useState<"saving" | "saved" | string>();
  const instructionsTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const instructionsDebounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const instructionsDirty = useRef(false);
  const instructionsSaver = useRef<(text: string) => Promise<void>>(async () => undefined);
  const instructionsInFlight = useRef(false);
  const instructionsPending = useRef<string | null>(null);
  const instructionsLatest = useRef("");
  const [selectionBusy, setSelectionBusy] = useState(false);
  const [selectionFeedback, setSelectionFeedback] = useState<"saving" | "saved" | string>();
  const selectionFeedbackTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pizzaLines = useRef<ReadonlyMap<string, PizzaLineV2>>(new Map());
  const [selectionBusyLineId, setSelectionBusyLineId] = useState<string>();
  const [noteSheetLineId, setNoteSheetLineId] = useState<string>();
  const [noteSheetDraft, setNoteSheetDraft] = useState("");
  const [mobileStep, setMobileStep] = useState<CaptureStep>("order");
  const stepNavRef = useRef<HTMLElement>(null);
  const stepMounted = useRef(false);
  const productSearchRef = useRef<HTMLInputElement>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const revealedConfirmKey = useRef<string | null>(null);
  const counterStarting = useRef(false);
  const sheetSaving = useRef(false);
  // Identifies the open sheet, so a save that answers late never touches the next one.
  const sheetToken = useRef(0);
  // Set while a saved sheet shows its confirmation.
  const sheetCloseTimer = useRef<number | undefined>(undefined);
  // Desktop menu column: its sticky offset follows its own height (see `stickyColumnTop`).
  const menuColumnRef = useCallback((node: HTMLElement | null) => {
    if (node === null) return;
    const update = (): void => node.style.setProperty("--capture-menu-top",
      `${stickyColumnTop(node.offsetHeight, window.innerHeight)}px`);
    const observer = new ResizeObserver(update);
    observer.observe(node);
    window.addEventListener("resize", update);
    update();
    return () => { observer.disconnect(); window.removeEventListener("resize", update); };
  }, []);

  const closeSheet = useCallback((): void => {
    window.clearTimeout(sheetCloseTimer.current);
    sheetCloseTimer.current = undefined;
    sheetToken.current += 1;
    setSheetProduct(undefined); setSheetGroups([]); setSheetConfirmedTotalMinor(undefined);
    setSheetEditLine(undefined); setSheetError(undefined);
  }, []);
  useEffect(() => closeSheet, [closeSheet]);

  useEffect(() => () => {
    if (selectionFeedbackTimer.current) clearTimeout(selectionFeedbackTimer.current);
    if (instructionsTimer.current) clearTimeout(instructionsTimer.current);
    if (instructionsDebounce.current) clearTimeout(instructionsDebounce.current);
  }, []);
  useEffect(() => { setHeaderOrigin(sourceChannel); }, [setHeaderOrigin, sourceChannel]);
  const selectedTableLabel = selectedTableId === ""
    ? undefined
    : confirmationContext?.tables?.find((table) => table.tableId === selectedTableId)?.name ?? selectedTableId;
  useEffect(() => {
    setHeaderTable(sourceChannel === "table" ? selectedTableLabel : undefined);
  }, [selectedTableLabel, setHeaderTable, sourceChannel]);
  useEffect(() => {
    if (capture === undefined || sourceChannel !== "table" || selectedTableId === "") return;
    rememberDraftTable(scope, capture.captureDraftId, selectedTableId);
  }, [capture?.captureDraftId, scope.restaurantId, scope.branchId, selectedTableId, sourceChannel]);
  useEffect(() => {
    if (capture === undefined || customer === undefined || capture.customerSnapshotRef === null) {
      setHeaderCustomer(undefined);
      return;
    }
    const selectedPhone = customer.customer.phones.find((item) => item.contactId === selectedContact)
      ?? customer.customer.phones[0];
    setHeaderCustomer({
      name: customer.customer.displayName,
      phone: selectedPhone?.displayValue ?? customerSnapshot?.phoneDisplayValue ?? "",
      phoneLabel: selectedPhone?.label,
    });
  }, [capture, customer, customerSnapshot, selectedContact, setHeaderCustomer]);
  // Global Alt+N lands here as `/app/capture?focus=customer`; the search is the first thing the
  // operator wants to type in, so move the caret there once the landing is mounted.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("focus") !== "customer") return;
    const frame = window.requestAnimationFrame(() => searchInputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, []);
  // Each mobile step swaps the visible sections, so start the new step at its own top instead of
  // leaving the operator deep inside the previous one. First render is left untouched.
  useEffect(() => {
    if (!stepMounted.current) { stepMounted.current = true; return; }
    const nav = stepNavRef.current;
    if (nav === null) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    nav.focus({ preventScroll: true });
    nav.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  }, [mobileStep]);
  // Flush unsaved instructions when the capture changes or the workspace unmounts. Cleanups run before
  // the no-deps effect below reassigns the saver, so the ref still holds the previous capture's saver.
  const flushDraftId = capture?.captureDraftId;
  useEffect(() => () => {
    if (instructionsDebounce.current) clearTimeout(instructionsDebounce.current);
    if (flushDraftId !== undefined && instructionsDirty.current) void instructionsSaver.current(instructionsLatest.current);
  }, [flushDraftId]);
  useEffect(() => {
    if (fulfillmentSnapshot === null || fulfillmentChannel !== "delivery") return;
    const snapshotRef = fulfillmentSnapshot.snapshotRef;
    let active = true;
    void matchDeliveryAddress({ schemaVersion: 1, ...scope,
      address: { postalCode: fulfillmentSnapshot.postalCode, locality: fulfillmentSnapshot.locality } })
      .then(reply => { if (active) setAddressMatch({ snapshotRef, value: reply.ok ? reply.value : null }); })
      .catch(() => { if (active) setAddressMatch({ snapshotRef, value: null }); });
    return () => { active = false; };
  }, [fulfillmentSnapshot, fulfillmentChannel, scope]);
  useEffect(() => {
    if (capture?.status !== "draft" || capture.attentionLeaseExpiresAt === null) return;
    const timer = window.setInterval(() => setLeaseClock(Date.now()), 10_000);
    return () => window.clearInterval(timer);
  }, [capture?.status, capture?.attentionLeaseExpiresAt]);
  useEffect(() => {
    lastInteractionAt.current = Date.now();
    const interacted = () => { lastInteractionAt.current = Date.now(); };
    window.addEventListener("pointerdown", interacted);
    window.addEventListener("keydown", interacted);
    return () => {
      window.removeEventListener("pointerdown", interacted);
      window.removeEventListener("keydown", interacted);
    };
  }, []);
  useEffect(() => {
    if (capture?.status !== "draft" || capture.attentionLeaseId === null
      || capture.attentionLeaseExpiresAt === null) return;
    const captureDraftId = capture.captureDraftId;
    const attentionLeaseId = capture.attentionLeaseId;
    let expiresAt = capture.attentionLeaseExpiresAt;
    let lastAttemptAt = 0;
    let inFlight = false;
    let active = true;
    let conflictSeen = false;
    const attemptRenew = (): void => {
      const now = Date.now();
      if (inFlight || conflictSeen || now - lastAttemptAt < 60_000
        || !shouldRenewLease(now, lastInteractionAt.current, document.visibilityState === "visible", expiresAt)) return;
      lastAttemptAt = now;
      inFlight = true;
      void (async () => {
        let reply: ActionReply;
        try { reply = await action("renew", { schemaVersion: 1, scope, captureDraftId, attentionLeaseId }); }
        catch { reply = { ok: false, error: "unavailable" }; }
        inFlight = false;
        if (!active) return;
        if (reply.ok && "attentionLeaseExpiresAt" in reply.value) {
          expiresAt = reply.value.attentionLeaseExpiresAt;
          setCapture((current) => current?.captureDraftId === captureDraftId && current.attentionLeaseId === attentionLeaseId
            ? { ...current, attentionLeaseExpiresAt: expiresAt } : current);
          setLeaseClock(Date.now());
        } else if (!reply.ok && reply.error === "conflict") {
          conflictSeen = true;
          const code = "code" in reply ? reply.code : undefined;
          setError("conflict"); setErrorOperation("renew"); setErrorCode(code);
          if (code === "CAPTURE_CONFLICT") {
            try {
              const fresh = await action("workspace", { schemaVersion: 3, scope, captureDraftId });
              if (active && fresh.ok && "customerSnapshot" in fresh.value) {
                applyWorkspace(fresh.value as CaptureWorkspaceV5);
                setError(undefined); setErrorOperation(undefined); setErrorCode(undefined);
                conflictSeen = false;
                lastAttemptAt = Date.now();
              }
            } catch { /* Keep the conflict visible until the operator returns to the tray. */ }
          }
        }
      })();
    };
    const timer = window.setInterval(attemptRenew, 10_000);
    document.addEventListener("visibilitychange", attemptRenew);
    window.addEventListener("pointerdown", attemptRenew);
    window.addEventListener("keydown", attemptRenew);
    attemptRenew();
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", attemptRenew);
      window.removeEventListener("pointerdown", attemptRenew);
      window.removeEventListener("keydown", attemptRenew);
    };
  }, [capture?.captureDraftId, capture?.attentionLeaseId, capture?.status, action, scope]);

  function invalidateQuote(): void {
    setQuoteError(undefined);
  }

  async function run(operation: CaptureWorkspaceOperation, command: unknown): Promise<ActionReply | undefined> {
    if (busy) return undefined;
    const persistedAutosave = operation === "autosave"
      ? persistPendingCaptureAutosave(typeof window === "undefined" ? undefined : window.localStorage, command)
      : undefined;
    setBusy(true);
    setError(undefined);
    setErrorOperation(undefined);
    setErrorCode(undefined);
    let reply: ActionReply;
    try { reply = await action(operation, command); }
    catch { reply = { ok: false, error: "unavailable", command }; }
    setBusy(false);
    if (!reply.ok) {
      setError(reply.error);
      setErrorOperation(operation);
      setErrorCode("code" in reply ? reply.code : undefined);
      setPending(reply.error === "unavailable" ? { operation, command: reply.command ?? command } : undefined);
      if (persistedAutosave !== undefined && reply.error !== "unavailable") {
        clearPendingCaptureAutosave(window.localStorage, persistedAutosave);
      }
      return reply;
    }
    if (persistedAutosave !== undefined) clearPendingCaptureAutosave(window.localStorage, persistedAutosave);
    setPending(undefined);
    const value = reply.value;
    if (operation === "assignmentCandidates") {
      setAssignmentCandidates((value as { candidates: readonly CaptureAssignmentCandidateV1[] }).candidates);
    }
    else if ("items" in value && "captureDraftId" in value) {
      setDeliveryInstructionSuggestions((value as CaptureDeliveryInstructionSuggestionsV1).items);
    }
    else if ("items" in value) setTray((value as CaptureWorkTrayResultV1 | CaptureWorkTrayResultV2).items);
    else if ("customerSnapshot" in value) applyWorkspace(value as CaptureWorkspaceV5);
    else if ("replayed" in value) {
      const mutation = value as CaptureMutationResultV1;
      if (mutation.detail.captureDraftId !== capture?.captureDraftId
        || mutation.detail.fulfillmentSnapshotRef !== capture.fulfillmentSnapshotRef) {
        invalidateQuote();
        setQuoteRequestedForDiffers(false);
        setDeliveryQuote(null);
        setPaymentIntentState(null);
        setPaymentProjection(null);
      }
      setCapture(mutation.detail);
      if ("deliveryInstructions" in value) {
        setDeliveryInstructions(typeof value.deliveryInstructions === "string" ? value.deliveryInstructions : "");
      }
      setCustomerSnapshot(current => current?.snapshotRef === mutation.detail.customerSnapshotRef ? current : null);
      setFulfillmentSnapshot(current => current?.snapshotRef === mutation.detail.fulfillmentSnapshotRef ? current : null);
      if (mutation.detail.status !== "draft" || mutation.detail.customerSnapshotRef !== customerSnapshot?.snapshotRef) {
        setRepeatOrderPlan(null);
      }
      if (mutation.detail.customerSnapshotRef === null) setSelectedContact(undefined);
      if (mutation.detail.fulfillmentSnapshotRef === null) setSelectedAddress(undefined);
      setSourceChannel(mutation.detail.sourceChannel);
      setFulfillmentChannel(mutation.detail.fulfillmentChannel);
    } else setCustomer(value as CustomerDirectoryDetailV1);
    return reply;
  }

  function applyWorkspace(value: CaptureWorkspaceV5): void {
    const hydrated = rehydrateCaptureWorkspace(value);
    if (hydrated === undefined) {
      setError("unavailable");
      return;
    }
    // H17: opening a DIFFERENT capture must never carry over UI state that only ever meant
    // something for the one just left -- otherwise a scheduled-for time, a stale-quote flag or a
    // cash-tender notice from the previous capture silently applies to this one before its own
    // hydration (below) has a chance to establish the truth.
    if (isSwitchingToAnotherCapture(capture?.captureDraftId, hydrated.detail.captureDraftId)) {
      setScheduledFor("");
      setPaymentIntentNotice(undefined);
      setError(undefined);
      setErrorOperation(undefined);
      setErrorCode(undefined);
      setMobileStep("order");
    }
    setQuoteError(undefined);
    setQuoteRequestedForDiffers(false);
    setLinkedDraft(undefined);
    setCapture(hydrated.detail);
    setCustomerSnapshot(hydrated.customerSnapshot);
    setFulfillmentSnapshot(hydrated.fulfillmentSnapshot);
    setRepeatOrderPlan(hydrated.repeatOrderPlan);
    setSelectionProjection(hydrated.selectionProjection);
    setDeliveryQuote(hydrated.deliveryQuote);
    setPaymentIntentState(hydrated.paymentIntent);
    setPaymentProjection(hydrated.paymentProjection);
    setPaymentBasis(hydrated.paymentBasis);
    setSelectedContact(hydrated.customerSnapshot?.contactId);
    setSelectedAddress(hydrated.fulfillmentSnapshot?.addressId);
    setSourceChannel(hydrated.sourceChannel);
    setFulfillmentChannel(hydrated.fulfillmentChannel);
    if (hydrated.sourceChannel === "table") {
      const remembered = capture?.captureDraftId === hydrated.detail.captureDraftId && selectedTableId !== ""
        ? selectedTableId : readDraftTable(scope, hydrated.detail.captureDraftId);
      setSelectedTableId(remembered ?? "");
    } else {
      setSelectedTableId("");
    }
    setDeliveryInstructions(hydrated.deliveryInstructions ?? "");
    // H15: a rehydrated capture with a scheduled (non-ASAP) frozen quote must prefill the
    // scheduled-for field from that quote -- otherwise the field reads "" (ASAP) while
    // `quoteMatchesRequestedTime` compares against the quote's actual scheduledFor and never
    // matches, permanently blocking confirm. Never clobbers a value the operator already typed.
    const rehydratedScheduledFor = deliveryQuoteScheduledForInputValue(hydrated.deliveryQuote);
    if (rehydratedScheduledFor !== "") {
      setScheduledFor((current) => (current === "" ? rehydratedScheduledFor : current));
    }
  }

  useEffect(() => { void (async () => {
    if (initialLoadStarted.current) return;
    initialLoadStarted.current = true;
    const remembered = takePendingCaptureCustomer();
    const pendingAutosave = readPendingCaptureAutosave(window.localStorage, scope);
    const pendingCustomerId = initialDraftId !== undefined || pendingAutosave !== undefined
      ? undefined : initialCustomerId ?? remembered?.customerId;
    pendingCustomerRef.current = pendingCustomerId;
    if (pendingCustomerId !== undefined) {
      setHideCustomerSearch(true);
      const handoffDetail = remembered?.customerId === pendingCustomerId ? remembered.detail : undefined;
      if (handoffDetail !== undefined) {
        cachedCustomerRef.current = handoffDetail;
        setCustomer(handoffDetail);
      }
    }
    const loadLandingSupport = (): void => {
      void action("tray", { schemaVersion: 2, scope, limit: 20 })
        .then((reply) => {
          if (reply.ok && "items" in reply.value) setTray((reply.value as CaptureWorkTrayResultV1 | CaptureWorkTrayResultV2).items);
        })
        .catch(() => undefined);
      if (canManageAssignment) {
        void action("assignmentCandidates", { schemaVersion: 1, scope })
          .then((reply) => {
            if (reply.ok) setAssignmentCandidates((reply.value as { candidates: readonly CaptureAssignmentCandidateV1[] }).candidates);
          })
          .catch(() => undefined);
      }
    };
    if (pendingAutosave !== undefined) {
      setOriginChooserOpen(false);
      const replay = await run("autosave", pendingAutosave);
      if (replay?.ok) await refreshWorkspace(pendingAutosave.captureDraftId);
      return;
    }
    if (initialDraftId !== undefined) {
      const workspace = await action("workspace", { schemaVersion: 3, scope, captureDraftId: initialDraftId })
        .catch(() => ({ ok: false as const, error: "unavailable" as const }));
      const resolved = resolveLinkedCaptureDraft(workspace);
      if (resolved.ok) {
        setLinkedDraft(resolved.workspace);
      } else {
        setLinkedDraft(undefined);
        setError(resolved.error);
        setErrorOperation("workspace");
      }
      loadLandingSupport();
      return;
    }
    if (pendingCustomerId !== undefined) {
      window.history.replaceState({}, "", "/app/capture");
      if (cachedCustomerRef.current !== undefined) {
        detailPrefetchRef.current = Promise.resolve(cachedCustomerRef.current);
      } else {
        detailPrefetchRef.current = action("detail", { schemaVersion: 1, scope, customerId: pendingCustomerId })
          .then((reply) => {
            if (!reply.ok || !("customer" in reply.value)) return undefined;
            const detail = reply.value as CustomerDirectoryDetailV1;
            cachedCustomerRef.current = detail;
            setCustomer(detail);
            return detail;
          })
          .catch(() => undefined);
      }
      return;
    }
    loadLandingSupport();
  })(); }, []);

  function base(): Record<string, unknown> {
    if (capture === undefined || capture.attentionLeaseId === null) throw new Error("CAPTURE_NOT_EDITABLE");
    return { schemaVersion: 1, scope, captureDraftId: capture.captureDraftId, expectedVersion: capture.version,
      attentionLeaseId: capture.attentionLeaseId, eventId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(),
      deviceId, occurredAt: new Date().toISOString() };
  }

  /** Draft lines of the saved plan, or `undefined` (with a visible notice) if a split line cannot be kept. */
  function selectionDraftLines(): readonly SelectionPlanLineDraft[] | undefined {
    const result = draftLinesFromProjection(selectionProjection?.lines ?? [], catalog.catalog, pizzaLines.current);
    if (result.ok) return result.lines;
    if (selectionFeedbackTimer.current) clearTimeout(selectionFeedbackTimer.current);
    setSelectionFeedback(splitLostMessage(result.lineName));
    return undefined;
  }

  /**
   * Replaces the whole selection plan; on an uncertain transport result it replays exactly once
   * with the same idempotency key. Returns the server-priced projection on success (`null` if the
   * plan is now empty) so callers can show a confirmed amount without ever summing locally.
   */
  async function sendSelectionPlan(
    lines: readonly SelectionPlanLineDraft[],
  ): Promise<CaptureSelectionPlanProjectionV1 | null | undefined> {
    if (capture === undefined || capture.attentionLeaseId === null || catalog.catalog === null) return undefined;
    if (selectionFeedbackTimer.current) clearTimeout(selectionFeedbackTimer.current);
    setSelectionFeedback("saving");
    const command = { ...base(), plan: buildSelectionPlan(lines, catalog.catalog.catalogVersion) };
    let reply = await run("selectionPlan", command);
    if (reply !== undefined && !reply.ok && reply.error === "unavailable") {
      reply = await run("selectionPlan", (reply as { command?: unknown }).command ?? command);
    }
    if (reply?.ok !== true) {
      setSelectionFeedback(reply?.ok === false ? messages[reply.error] : "No se pudo guardar el pedido.");
      return undefined;
    }
    const hydrated = rehydrateCaptureWorkspace(reply.value);
    if (hydrated === undefined) {
      setSelectionFeedback("No se pudo verificar el pedido guardado.");
      return undefined;
    }
    // The projection does not echo a pizza V2 line's picks: keep the ones just accepted to rebuild later plans.
    pizzaLines.current = new Map(lines.flatMap((line) => line.pizza === undefined ? [] : [[line.lineId, line.pizza] as const]));
    setSelectionFeedback("saved");
    selectionFeedbackTimer.current = setTimeout(() => setSelectionFeedback(undefined), 2000);
    return hydrated.selectionProjection;
  }

  function openProduct(product: MenuProductV1, groups: readonly MenuModifierGroupV1[]): void {
    if (locked || selectionBusy) return;
    if (groups.length === 0 && !product.variants?.some((variant) => variant.active) && product.pizzaMode === undefined) {
      void addDirect(product.productId);
      return;
    }
    setSheetProduct(product);
    setSheetGroups(groups);
    setSheetEditLine(undefined);
    setSheetError(undefined);
  }

  function openEditLine(lineId: string): void {
    if (locked || catalog.catalog === null) return;
    const draftLines = selectionDraftLines();
    if (draftLines === undefined) return;
    const line = draftLines.find((candidate) => candidate.lineId === lineId);
    const product = catalog.catalog.products.find((candidate) => candidate.productId === line?.productId);
    if (line === undefined || product === undefined) {
      setError("invalid"); return;
    }
    setSheetEditLine(line);
    setSheetProduct(product);
    setSheetGroups(groupsForProduct(product, catalog.catalog.modifierGroups));
    setSheetError(undefined);
  }

  async function addDirect(productId: string): Promise<void> {
    const currentLines = selectionDraftLines();
    if (currentLines === undefined) return;
    setSelectionBusy(true);
    await sendSelectionPlan(applyLineChange(currentLines,
      { type: "add", lineId: crypto.randomUUID(), productId, variantId: null, quantity: 1, modifierGroups: [], note: null }));
    setSelectionBusy(false);
  }

  async function addFromSheet(
    quantity: number,
    modifierGroups: readonly SelectionPlanModifierGroupDraft[],
    note: string | null,
    variantId: string | null,
    fraction: LineFractionV1 | null = null,
    pizza: PizzaLineV2 | null = null,
  ): Promise<void> {
    // One save at a time, and none while the saved sheet is still closing: one product is never added twice.
    if (sheetProduct === undefined || sheetSaving.current || sheetCloseTimer.current !== undefined) return;
    sheetSaving.current = true;
    const sheet = sheetToken.current;
    try {
      // A pizza line is half A's product, which the sheet lets the operator change.
      const productId = pizza?.halves[0].productId ?? sheetProduct.productId;
      const lineId = sheetEditLine?.lineId ?? crypto.randomUUID();
      const currentLines = selectionDraftLines();
      if (currentLines === undefined) { setSheetError("No se pudo conservar una línea dividida del pedido; recarga el menú."); return; }
      setSelectionBusy(true);
      // One server replacement of the whole plan keeps the edit atomic and preserves its line ID.
      const nextLines = sheetEditLine === undefined
        ? applyLineChange(currentLines, { type: "add", lineId, productId, variantId, quantity, modifierGroups, note,
          ...(fraction === null ? {} : { fraction }), ...(pizza === null ? {} : { pizza }) })
        : currentLines.map((line) => line.lineId === lineId
          ? { lineId, productId, variantId, quantity, modifierGroups, note, ...(fraction === null ? {} : { fraction }), ...(pizza === null ? {} : { pizza }) } : line);
      const projection = await sendSelectionPlan(nextLines);
      setSelectionBusy(false);
      // The sheet was closed while saving: whatever is open now is not this one.
      if (sheet !== sheetToken.current) return;
      if (projection === undefined) { setSheetError(error === "conflict" ? messages.conflict : "No se pudo guardar la línea. Reintenta."); return; }
      // Match by the freshly generated lineId, never by productId+modifiers: a prior line with the
      // same product/selection but a different note (or merged by applyLineChange's own note-aware
      // matching) must not be mistaken for the one just confirmed.
      const matched = (projection?.lines ?? []).find((line) => line.lineId === lineId)
        ?? (projection?.lines ?? []).find((line) => line.productId === productId
          && line.variantId === variantId && sameProjectionModifiers(line.modifiers, modifierGroups) && line.note === note);
      setSheetConfirmedTotalMinor(matched?.lineTotalMinor ?? null);
      sheetCloseTimer.current = window.setTimeout(closeSheet, 900);
    } finally {
      sheetSaving.current = false;
    }
  }

  /** Recovers from a `selectionPlan` conflict caused by a stale `catalogVersion`: re-reads the
   * catalog (read-only) and the workspace, but never retries the write that failed. */
  async function reloadMenu(): Promise<void> {
    if (capture === undefined) return;
    setCatalogReloading(true);
    const fresh = await reloadCatalog(scope);
    if (fresh !== undefined) setCatalog(fresh);
    setCatalogReloading(false);
    setError(undefined);
    setErrorOperation(undefined);
    await refreshWorkspace(capture.captureDraftId);
  }

  async function changeLineQuantity(lineId: string, delta: 1 | -1): Promise<void> {
    const currentLines = selectionDraftLines();
    if (currentLines === undefined) return;
    setSelectionBusyLineId(lineId);
    await sendSelectionPlan(applyLineChange(currentLines, { type: delta === 1 ? "increment" : "decrement", lineId }));
    setSelectionBusyLineId(undefined);
  }

  async function removeLine(lineId: string): Promise<void> {
    const currentLines = selectionDraftLines();
    if (currentLines === undefined) return;
    setSelectionBusyLineId(lineId);
    await sendSelectionPlan(applyLineChange(currentLines, { type: "remove", lineId }));
    setSelectionBusyLineId(undefined);
  }

  function openNoteSheet(lineId: string, currentNote: string | null): void {
    if (locked || selectionBusy) return;
    setNoteSheetLineId(lineId);
    setNoteSheetDraft(currentNote ?? "");
  }
  // The ticket sheet that owns the "Nota" trigger closes before this dialog mounts, so its focus
  // restoration must not leave the keyboard behind the note sheet.
  useEffect(() => {
    if (noteSheetLineId === undefined) return;
    const frame = window.requestAnimationFrame(() => document.getElementById("capture-line-note-text")?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [noteSheetLineId]);

  async function saveLineNote(): Promise<void> {
    const lineId = noteSheetLineId;
    if (lineId === undefined) return;
    const trimmed = noteSheetDraft.trim();
    const currentLines = selectionDraftLines();
    if (currentLines === undefined) return;
    setSelectionBusyLineId(lineId);
    const saved = await sendSelectionPlan(applyLineChange(currentLines,
      { type: "setNote", lineId, note: trimmed.length === 0 ? null : trimmed }));
    setSelectionBusyLineId(undefined);
    if (saved === undefined) return;
    setNoteSheetLineId(undefined);
    setNoteSheetDraft("");
  }

  /** Direct «Nueva orden» from the customer view: opens a delivery draft for that customer
   * without stopping on the landing search step. Falls back to the landing card when the
   * customer cannot be opened or has no phone so the operator sees the reason. */
  async function startCaptureForCustomer(customerId: string, origin: CaptureSourceChannelV1): Promise<void> {
    setSourceChannel(origin);
    let detail = cachedCustomerRef.current?.customer.customerId === customerId ? cachedCustomerRef.current : undefined;
    if (detail === undefined) {
      const prefetched = detailPrefetchRef.current;
      detail = prefetched !== undefined ? await prefetched : undefined;
    }
    if (detail === undefined) {
      const reply = await action("detail", { schemaVersion: 1, scope, customerId }).catch(() => undefined);
      if (!reply?.ok || !("customer" in reply.value)) {
        setLandingCustomer(undefined);
        setLandingContactId("");
        setLandingCustomerError(true);
        return;
      }
      detail = reply.value as CustomerDirectoryDetailV1;
      cachedCustomerRef.current = detail;
    }
    const contactId = detail.customer.phones[0]?.contactId ?? "";
    if (contactId === "") {
      setLandingCustomer(detail);
      setLandingContactId("");
      return;
    }
    setNoSaleNotice(false);
    setHoldNotice(false);
    setLinkedDraft(undefined);
    const created = await run("create", { schemaVersion: 1, scope, captureDraftId: crypto.randomUUID(),
      expectedVersion: 0, sourceChannel: origin, fulfillmentChannel: "delivery", eventId: crypto.randomUUID(),
      idempotencyKey: crypto.randomUUID(), deviceId, occurredAt: new Date().toISOString() });
    if (created === undefined || !created.ok || !("replayed" in created.value)) {
      setLandingCustomer(detail);
      setLandingContactId(contactId);
      return;
    }
    const drafted = created.value.detail;
    if (drafted.attentionLeaseId === null) return;
    setCustomer(detail);
    setSelectedContact(contactId);
    const linked = await run("customer", { schemaVersion: 1, scope, captureDraftId: drafted.captureDraftId,
      expectedVersion: drafted.version, attentionLeaseId: drafted.attentionLeaseId,
      customerId: detail.customer.customerId, contactId, expectedCustomerVersion: detail.customer.version,
      eventId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(), deviceId, occurredAt: new Date().toISOString() });
    if (linked === undefined || !linked.ok) return;
    setSelectedContact(contactId);
    void action("deliveryInstructionSuggestions", { schemaVersion: 1, scope, captureDraftId: drafted.captureDraftId })
      .then((reply) => {
        if (reply.ok && "items" in reply.value) {
          setDeliveryInstructionSuggestions((reply.value as CaptureDeliveryInstructionSuggestionsV1).items);
        }
      })
      .catch(() => undefined);
  }

  /** Opens a draft from the landing only when the chosen fulfillment has what it needs, then
   * links the customer selected on the landing before handing control to the draft. */
  async function createFromLanding(target?: { readonly customer: CustomerDirectoryDetailV1; readonly contactId: string },
    origin: CaptureSourceChannelV1 = sourceChannel,
    channel: CaptureFulfillmentChannelV1 | null = fulfillmentChannel): Promise<void> {
    if (busy) return;
    const chosenCustomer = target?.customer ?? landingCustomer;
    const chosenContactId = target?.contactId ?? landingContactId;
    const hasCustomer = channel === "delivery" && chosenCustomer !== undefined && chosenContactId !== "";
    if (!canStartCapture(channel, hasCustomer, pickupName)) return;
    setOriginChooserOpen(false);
    setNoSaleNotice(false);
    setHoldNotice(false);
    setLinkedDraft(undefined);
    const created = await run("create", { schemaVersion: 1, scope, captureDraftId: crypto.randomUUID(),
      expectedVersion: 0, sourceChannel: origin, fulfillmentChannel: channel, eventId: crypto.randomUUID(),
      idempotencyKey: crypto.randomUUID(), deviceId, occurredAt: new Date().toISOString() });
    if (created === undefined || !created.ok || !("replayed" in created.value)) return;
    const detail = created.value.detail;
    if (channel !== "delivery" || chosenCustomer === undefined || chosenContactId === ""
      || detail.attentionLeaseId === null) return;
    const linked = await run("customer", { schemaVersion: 1, scope, captureDraftId: detail.captureDraftId,
      expectedVersion: detail.version, attentionLeaseId: detail.attentionLeaseId,
      customerId: chosenCustomer.customer.customerId, contactId: chosenContactId,
      expectedCustomerVersion: chosenCustomer.customer.version, eventId: crypto.randomUUID(),
      idempotencyKey: crypto.randomUUID(), deviceId, occurredAt: new Date().toISOString() });
    if (linked?.ok) await refreshWorkspace(detail.captureDraftId);
  }

  /** Creates the landing draft directly from a customer chosen in the search dropdown. */
  async function createFromSearchResult(customerId: string): Promise<void> {
    if (capture !== undefined || busy) return;
    setLandingCustomerError(false);
    const reply = await run("detail", { schemaVersion: 1, scope, customerId });
    if (!reply?.ok || !("customer" in reply.value)) {
      setLandingCustomer(undefined);
      setLandingContactId("");
      setLandingCustomerError(true);
      return;
    }
    const detail = reply.value as CustomerDirectoryDetailV1;
    const contactId = detail.customer.phones[0]?.contactId ?? "";
    cachedCustomerRef.current = detail;
    setLandingCustomer(detail);
    setLandingContactId(contactId);
    await createFromLanding({ contactId, customer: detail });
  }

  /** A counter sale asks for no customer: the chosen origin opens the draft right away. */
  async function startCounterCapture(): Promise<void> {
    if (counterStarting.current) return;
    counterStarting.current = true;
    // Kept on failure, so the landing offers "Nueva captura" for the counter again.
    setSourceChannel("counter");
    setFulfillmentChannel("counter");
    setOriginChooserOpen(false);
    setPreparingDirectCustomer(true);
    try { await createFromLanding(undefined, "counter", "counter"); }
    catch { setError("unavailable"); }
    finally { setPreparingDirectCustomer(false); counterStarting.current = false; }
  }

  function createAfterConfirmation(): void {
    if (kitchenSending) return;
    collapseTrailToCurrent();
    setHideCustomerSearch(false);
    setChooserAfterConfirm(true);
    setOriginChooserOpen(true);
  }

  function chooseCaptureOrigin(origin: CaptureSourceChannelV1 | null): void {
    if (origin === "table") { setTableChooserOpen(true); return; }
    const chosen: CaptureSourceChannelV1 = origin ?? "phone";
    setSourceChannel(chosen);
    if (chooserAfterConfirm) {
      setOriginChooserOpen(false);
      setChooserAfterConfirm(false);
      reset();
      if (chosen === "counter") { void startCounterCapture(); return; }
      void run("create", { schemaVersion: 1, scope, captureDraftId: crypto.randomUUID(), expectedVersion: 0,
        sourceChannel: chosen, fulfillmentChannel: null, eventId: crypto.randomUUID(),
        idempotencyKey: crypto.randomUUID(), deviceId, occurredAt: new Date().toISOString() });
      return;
    }
    const pendingCustomerId = pendingCustomerRef.current;
    if (pendingCustomerId !== undefined) {
      pendingCustomerRef.current = undefined;
      setOriginChooserOpen(false);
      setPreparingDirectCustomer(true);
      void (async () => {
        try { await startCaptureForCustomer(pendingCustomerId, chosen); }
        catch { setError("unavailable"); }
        finally { setPreparingDirectCustomer(false); }
      })();
      return;
    }
    // A pending operation (an unanswered create) is retried as is, never duplicated with a second draft.
    if (chosen === "counter" && capture === undefined && pending === undefined) {
      void startCounterCapture();
      return;
    }
    if (capture !== undefined && capture.attentionLeaseId !== null && chosen !== sourceChannel) autosave(chosen, fulfillmentChannel);
    setOriginChooserOpen(false);
  }

  async function refreshWorkspace(captureDraftId: string): Promise<void> {
    const reply = await run("workspace", { schemaVersion: 3, scope, captureDraftId });
    if (!reply?.ok || !("customerSnapshot" in reply.value) || reply.value.customerSnapshot === null) {
      setDeliveryInstructionSuggestions([]);
      return;
    }
    const knownCustomerId = customer?.customer.customerId;
    if (knownCustomerId !== reply.value.customerSnapshot.customerId) {
      await run("detail", { schemaVersion: 1, scope, customerId: reply.value.customerSnapshot.customerId });
    }
    if (reply.value.detail.fulfillmentChannel === "delivery") {
      await run("deliveryInstructionSuggestions", { schemaVersion: 1, scope, captureDraftId });
    } else {
      setDeliveryInstructionSuggestions([]);
    }
  }

  function recover(item: Pick<CaptureDraftSummaryV1, "captureDraftId" | "version">): void {
    const command = { schemaVersion: 1, scope, captureDraftId: item.captureDraftId, expectedVersion: item.version,
      eventId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(), deviceId, occurredAt: new Date().toISOString() };
    setNoSaleNotice(false);
    setHoldNotice(false);
    void (async () => {
      const reply = await run("claim", command);
      if (reply?.ok) {
        setLinkedDraft(undefined);
        await refreshWorkspace(item.captureDraftId);
      }
    })();
  }

  function transferCapture(): void {
    if (!canManageAssignment || capture === undefined || transferTarget === "" || !transferConfirmed) return;
    void (async () => {
      const reply = await run("transfer", { ...base(), targetMembershipId: transferTarget });
      if (!reply?.ok) return;
      reset();
      await run("tray", { schemaVersion: 2, scope, limit: 20 });
      await run("assignmentCandidates", { schemaVersion: 1, scope });
    })();
  }

  function takeOverCapture(): void {
    const item = tray.find((candidate) => candidate.captureDraftId === takeoverDraftId);
    const reason = takeoverReason.trim();
    if (!canManageAssignment || item === undefined || item.attentionStatus !== "claimed"
      || reason.length === 0 || !takeoverConfirmed) return;
    void (async () => {
      const reply = await run("takeover", { schemaVersion: 1, scope, captureDraftId: item.captureDraftId,
        expectedVersion: item.version, eventId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(),
        deviceId, occurredAt: new Date().toISOString(), reason });
      if (!reply?.ok) return;
      setTakeoverDraftId(""); setTakeoverReason(""); setTakeoverConfirmed(false);
      await refreshWorkspace(item.captureDraftId);
      await run("tray", { schemaVersion: 2, scope, limit: 20 });
    })();
  }

  function openNoSale(): void {
    if (locked) return;
    setNoSaleReason("");
    setNoSaleOpen(true);
  }

  function holdCapture(): void {
    if (locked) return;
    void (async () => {
      const reply = await run("hold", base());
      if (!reply?.ok) return;
      reset();
      setHoldNotice(true);
      await run("tray", { schemaVersion: 2, scope, limit: 20 });
    })();
  }

  function cancelNoSale(): void {
    setNoSaleOpen(false);
    setNoSaleReason("");
  }

  /** Shared success handler for `noSale`, reached from both the first attempt and a later
   * retry of a `pending` (lost-response) command: either way, a successful close must return
   * to the tray with the same notice exactly once. */
  async function afterNoSaleApplied(): Promise<void> {
    setNoSaleOpen(false);
    setNoSaleReason("");
    reset();
    setNoSaleNotice(true);
    await run("tray", { schemaVersion: 2, scope, limit: 20 });
  }

  function confirmNoSale(): void {
    const reason = noSaleReason.trim();
    if (capture === undefined || reason.length === 0) return;
    void (async () => {
      const reply = await run("noSale", { ...base(), reason });
      if (reply?.ok) await afterNoSaleApplied();
    })();
  }

  function autosave(nextSource: CaptureSourceChannelV1, nextFulfillment: CaptureFulfillmentChannelV1 | null): void {
    if (capture === undefined || capture.attentionLeaseId === null) return;
    const command = { ...base(), sourceChannel: nextSource, fulfillmentChannel: nextFulfillment,
      customerSnapshotRef: capture.customerSnapshotRef, fulfillmentSnapshotRef: capture.fulfillmentSnapshotRef };
    void run("autosave", command);
  }

  function chooseFulfillment(next: CaptureFulfillmentChannelV1 | null): void {
    setFulfillmentChannel(next);
    if (next !== "delivery") setDeliveryInstructions("");
    if (next !== "delivery") setDeliveryInstructionSuggestions([]);
    invalidateQuote();
    autosave(sourceChannel, next);
  }

  function changeFulfillment(event: ChangeEvent<HTMLSelectElement>): void {
    chooseFulfillment(event.target.value === "" ? null : event.target.value as CaptureFulfillmentChannelV1);
  }

  function changeDeliveryInstructions(text: string): void {
    setDeliveryInstructions(text);
    instructionsLatest.current = text;
    instructionsDirty.current = true;
    if (instructionsDebounce.current) clearTimeout(instructionsDebounce.current);
    instructionsDebounce.current = setTimeout(() => { void instructionsSaver.current(text); }, 700);
  }

  function flushDeliveryInstructions(): void {
    if (!instructionsDirty.current) return;
    if (instructionsDebounce.current) clearTimeout(instructionsDebounce.current);
    void instructionsSaver.current(instructionsLatest.current);
  }

  async function saveDeliveryInstructions(text: string): Promise<void> {
    if (capture === undefined || fulfillmentChannel !== "delivery") return;
    if (instructionsInFlight.current) { instructionsPending.current = text; return; }
    instructionsInFlight.current = true;
    instructionsDirty.current = false;
    const normalized = text.trim();
    const command = { ...base(), deliveryInstructions: normalized === "" ? null : normalized };
    if (instructionsTimer.current) clearTimeout(instructionsTimer.current);
    setInstructionsFeedback("saving");
    const reply = await run("deliveryInstructions", command);
    instructionsInFlight.current = false;
    const queued = instructionsPending.current;
    instructionsPending.current = null;
    if (queued !== null) { await saveDeliveryInstructions(queued); return; }
    if (reply?.ok) {
      setInstructionsFeedback("saved");
      instructionsTimer.current = setTimeout(() => setInstructionsFeedback(undefined), 2000);
    } else {
      instructionsDirty.current = true;
      setInstructionsFeedback(reply?.ok === false ? messages[reply.error] : "No se pudieron guardar las instrucciones.");
    }
  }
  useEffect(() => { instructionsSaver.current = saveDeliveryInstructions; });

  async function requestDeliveryQuote(): Promise<void> {
    if (capture === undefined || capture.attentionLeaseId === null || fulfillmentChannel !== "delivery"
      || fulfillmentSnapshot === null) return;
    const scheduledDate = scheduledFor === "" ? null : new Date(scheduledFor);
    if (scheduledDate !== null && !Number.isFinite(scheduledDate.getTime())) {
      setQuoteError("Introduce una fecha y hora válidas."); return;
    }
    const scheduled = scheduledDate?.toISOString() ?? null;
    const now = Date.now();
    if (scheduled !== null && (Date.parse(scheduled) - now < 30 * 60_000
      || Date.parse(scheduled) - now > 7 * 24 * 60 * 60_000)) {
      setQuoteError("Programa entre 30 minutos y 7 días a partir de ahora."); return;
    }
    setQuoteError(undefined);
    const command = { ...base(), scheduledFor: scheduled };
    let reply = await run("deliveryQuote", command);
    if (reply !== undefined && !reply.ok && reply.error === "unavailable") {
      reply = await run("deliveryQuote", (reply as { command?: unknown }).command ?? command);
    }
    if (reply !== undefined && !reply.ok) setQuoteError(messages[reply.error]);
  }

  /**
   * Fixes/replaces the stated payment intent. A `CAPTURE_PAYMENT_INTENT_INSUFFICIENT` conflict is
   * a normal outcome of choosing too small a cash tender, not a lease/version conflict: it must not
   * lock the workspace or force a return to the tray, only surface a local notice next to the step.
   */
  // H27: reports success back to the caller (rather than firing and forgetting) so a rejected
  // custom cash tender (e.g. insufficient) never gets recorded as "already applied" -- the
  // operator must be able to immediately retype/resend the same amount once it would actually
  // cover the total (a later tip change, for instance), instead of it staying stuck as a no-op.
  async function setPaymentIntent(
    method: CapturePaymentIntentMethodV1,
    tenderedAmountMinor: number | null,
    tipMinor: number,
  ): Promise<boolean> {
    if (capture === undefined || capture.attentionLeaseId === null) return false;
    const command = { ...base(), method, tenderedAmountMinor, tipMinor };
    let reply = await run("paymentIntent", command);
    if (reply !== undefined && !reply.ok && reply.error === "unavailable") {
      reply = await run("paymentIntent", (reply as { command?: unknown }).command ?? command);
    }
    if (reply !== undefined && !reply.ok && reply.error === "conflict" && reply.code === "CAPTURE_PAYMENT_INTENT_INSUFFICIENT") {
      setError(undefined);
      setErrorOperation(undefined);
      setPaymentIntentNotice("El monto no cubre el total.");
      return false;
    }
    if (reply?.ok === true) setPaymentIntentNotice(undefined);
    return reply?.ok === true;
  }

  function refreshPaymentIntent(): void {
    if (paymentIntent === null) return;
    void setPaymentIntent(paymentIntent.method, paymentIntent.tenderedAmountMinor, paymentIntent.tipMinor);
  }

  function confirmCapture(): void {
    if (capture === undefined || capture.status !== "draft" || capture.attentionLeaseId === null
      || confirmationContext === undefined || fulfillmentChannel === null || activeShift === undefined
      || (fulfillmentChannel === "dine_in" && selectedTableId === "")
      || (fulfillmentChannel === "delivery" && (customerSnapshot === null || fulfillmentSnapshot === null))) return;
    void run("confirm", {
      ...base(),
      schemaVersion: 2,
      orderId: crypto.randomUUID(),
      shiftId: activeShift.shiftId,
      tableId: fulfillmentChannel === "dine_in" ? selectedTableId : null,
      currency: confirmationContext.currency,
      timeZone: confirmationContext.timeZone,
    });
  }

  useEffect(() => {
    const orderId = capture?.status === "confirmed" ? capture.confirmedOrderId : null;
    if (orderId === null) return;
    let active = true;
    setKitchenDetail(undefined);
    setKitchenNotice(undefined);
    setKitchenSent(false);
    setKitchenLoading(true);
    void orderDetail(orderId).then((reply) => {
      if (!active) return;
      if (reply.ok) setKitchenDetail(reply.value);
      else setKitchenNotice("No se pudo leer la orden para enviarla a cocina. Puedes verla en Órdenes.");
    }).catch(() => {
      if (active) setKitchenNotice("No se pudo leer la orden para enviarla a cocina. Puedes verla en Órdenes.");
    }).finally(() => { if (active) setKitchenLoading(false); });
    return () => { active = false; };
  }, [capture?.status, capture?.confirmedOrderId, orderDetail]);

  async function sendConfirmedOrder(): Promise<void> {
    const command = kitchenDetail === undefined ? undefined : captureKitchenSend(kitchenDetail);
    if (command === undefined || kitchenInFlight.current || kitchenSent) return;
    kitchenInFlight.current = true;
    setKitchenSending(true);
    setKitchenNotice(undefined);
    let expectedVersion = command.expectedVersion;
    let sentLines = 0;
    try {
      for (const itemIds of chunkOrderItemIds(command.orderItemIds)) {
        const attempt = { eventId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(), occurredAt: new Date().toISOString() };
        const send = async (): Promise<OrderMutationRequestResult> => {
          try { return await sendToKitchen(command.orderId, expectedVersion, itemIds, attempt.eventId,
            attempt.idempotencyKey, attempt.occurredAt, deviceId); }
          catch { return { ok: false, error: "unavailable" }; }
        };
        let reply = await send();
        if (!reply.ok && reply.error === "unavailable") reply = await send();
        if (!reply.ok) {
          setKitchenNotice(captureKitchenResultText(sentLines, reply.error));
          setKitchenDetail(undefined);
          return;
        }
        sentLines += itemIds.length;
        expectedVersion = reply.version;
      }
      setKitchenNotice(captureKitchenResultText(sentLines));
      setKitchenSent(true);
      try {
        const printed = await orderDetail(command.orderId);
        if (printed.ok) setKitchenDetail(printed.value);
      } catch { /* The kitchen send succeeded; the print button can use the confirmed detail. */ }
    } finally {
      kitchenInFlight.current = false;
      setKitchenSending(false);
    }
  }

  /** Resolves the customer picked on the landing and keeps its first phone as the contact that
   * will be linked when the draft opens; a multi-phone customer can change it on the landing. */
  function selectLandingCustomer(customerId: string): void {
    void (async () => {
      setLandingCustomerError(false);
      const reply = await run("detail", { schemaVersion: 1, scope, customerId });
      if (!reply?.ok || !("customer" in reply.value)) {
        setLandingCustomer(undefined);
        setLandingContactId("");
        setLandingCustomerError(true);
        return;
      }
      const detail = reply.value as CustomerDirectoryDetailV1;
      setLandingCustomer(detail);
      setLandingContactId(detail.customer.phones[0]?.contactId ?? "");
    })();
  }

  function read(customerId: string): void {
    void (async () => {
      const reply = await run("detail", { schemaVersion: 1, scope, customerId });
      if (!reply?.ok || !("customer" in reply.value)) return;
      const detail = reply.value as CustomerDirectoryDetailV1;
      const only = detail.customer.phones.length === 1 ? detail.customer.phones[0] : undefined;
      // `run` already cleared `busy`; this closure still sees the pre-request value (false), so the
      // follow-up `run("customer")` is not discarded. `detail` is passed explicitly because the
      // `customer` state is not yet updated in this closure.
      if (only !== undefined) selectCustomer(only.contactId, detail);
    })();
  }

  function selectCustomer(contactId: string, loaded?: CustomerDirectoryDetailV1): void {
    const chosen = loaded ?? customer;
    if (chosen === undefined || capture === undefined) return;
    setSelectedContact(contactId);
    setSelectedAddress(undefined);
    invalidateQuote();
    const command = { ...base(), customerId: chosen.customer.customerId, contactId,
      expectedCustomerVersion: chosen.customer.version };
    void (async () => {
      const reply = await run("customer", command);
      if (reply?.ok) await refreshWorkspace(capture.captureDraftId);
    })();
  }

  async function selectAddress(addressId: string, version: number): Promise<"ok" | "busy" | "error"> {
    if (capture?.customerSnapshotRef === null || capture?.customerSnapshotRef === undefined) return "error";
    setSelectedAddress(addressId);
    invalidateQuote();
    const command = { ...base(), customerSnapshotRef: capture.customerSnapshotRef, addressId,
      expectedAddressVersion: version };
    const reply = await run("fulfillment", command);
    if (reply === undefined) return "busy"; // run() discards the call while another operation is in flight
    if (reply.ok) await refreshWorkspace(capture.captureDraftId);
    return reply.ok ? "ok" : "error";
  }

  function goToCustomer(): void {
    setMobileStep("customer");
    // The customer section may still be hidden by the previous mobile step until React re-renders.
    window.requestAnimationFrame(() => {
      const target = document.getElementById("capture-customer-section");
      if (target === null) return;
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
      target.focus({ preventScroll: true });
    });
  }

  function retryPending(): void {
    if (pending === undefined) return;
    void (async () => {
      const reply = await run(pending.operation, pending.command);
      if (reply?.ok && ["autosave", "claim", "customer", "deliveryInstructions", "fulfillment", "repeatOrder", "takeover"].includes(pending.operation)) {
        const target = typeof pending.command === "object" && pending.command !== null && "captureDraftId" in pending.command
          ? pending.command.captureDraftId : undefined;
        if (typeof target === "string") await refreshWorkspace(target);
      }
      if (reply?.ok && pending.operation === "transfer") {
        reset();
        await run("tray", { schemaVersion: 2, scope, limit: 20 });
        await run("assignmentCandidates", { schemaVersion: 1, scope });
      }
      if (reply?.ok && pending.operation === "noSale") await afterNoSaleApplied();
      if (reply?.ok && pending.operation === "hold") {
        reset();
        setHoldNotice(true);
        await run("tray", { schemaVersion: 2, scope, limit: 20 });
      }
    })();
  }

  function reset(): void {
    setKitchenDetail(undefined); setKitchenNotice(undefined); setKitchenSent(false); setKitchenLoading(false);
    invalidateQuote();
    setQuoteRequestedForDiffers(false);
    setDeliveryQuote(null); setPaymentIntentState(null); setPaymentProjection(null); setPaymentBasis(null);
    setPaymentIntentNotice(undefined);
    setLinkedDraft(undefined);
    setCapture(undefined); setCustomer(undefined); setCustomerSnapshot(null);
    setFulfillmentSnapshot(null); setSelectedContact(undefined); setSelectedAddress(undefined); setPending(undefined);
    setRepeatOrderPlan(null);
    setSelectionProjection(null); closeSheet(); setSelectionBusy(false); setSelectionBusyLineId(undefined);
    if (selectionFeedbackTimer.current) clearTimeout(selectionFeedbackTimer.current);
    setSelectionFeedback(undefined);
    setError(undefined); setErrorOperation(undefined); setErrorCode(undefined); setSourceChannel("phone"); setFulfillmentChannel("delivery");
    setLandingCustomer(undefined); setLandingContactId(""); setLandingCustomerError(false);
    setPickupName(""); setPickupPhone("");
    setDeliveryInstructions("");
    setDeliveryInstructionSuggestions([]);
    setSelectedTableId("");
    setScheduledFor("");
    setTransferTarget("");
    setTransferConfirmed(false);
    setNoSaleOpen(false);
    setNoSaleReason("");
    setMobileStep("order");
  }

  const locked = busy || capture?.status !== "draft" || capture?.attentionLeaseId === null
    || error === "denied" || error === "conflict";
  const leaseExpired = capture?.status === "draft" && capture.attentionLeaseExpiresAt !== null
    && Date.parse(capture.attentionLeaseExpiresAt) <= leaseClock;
  const paymentBlocksConfirm = paymentIntentBlocksConfirm(paymentIntent, paymentProjection);
  const multipleShifts = (confirmationContext?.shifts.length ?? 0) > 1;
  const activeShift = confirmationContext?.shifts.length === 1 ? confirmationContext.shifts[0] : undefined;
  // H21: covers every fact that can make a delivery quote unusable at confirm time -- missing,
  // never covered, already expired by the client's own clock (a courtesy warning; the server is
  // still the one that actually enforces expiry, H14), or simply for a different requested time
  // -- not just the time comparison this used to be limited to. `quoteRequestedForDiffers` is
  // still OR'd in separately: it is local-only UI state (set the instant the operator edits the
  // field, before `deliveryQuote` itself changes) that `deliveryQuoteBlocksConfirm`'s pure
  // comparison against the server's frozen facts can't see, and applyWorkspace clears it on any
  // unrelated mutation, so it never masks a legitimate re-quote (H11).
  const quoteBlockReason = deliveryQuoteBlocksConfirm(fulfillmentChannel, deliveryQuote, scheduledFor, new Date());
  const quoteBlocksConfirm = fulfillmentChannel === "delivery"
    && (quoteRequestedForDiffers || quoteBlockReason !== null);
  useEffect(() => {
    if (capture?.status !== "draft" || capture.attentionLeaseId === null || fulfillmentChannel !== "delivery"
      || fulfillmentSnapshot === null || busy || quoteError !== undefined) return;
    if ((selectionProjection?.lines.length ?? 0) === 0 && repeatOrderPlan === null) return;
    const autoQuotable = quoteRequestedForDiffers || quoteBlockReason === "missing"
      || quoteBlockReason === "expired" || quoteBlockReason === "time_mismatch";
    if (!autoQuotable) return;
    const key = [capture.captureDraftId, capture.attentionLeaseId, fulfillmentSnapshot.snapshotRef, scheduledFor,
      quoteBlockReason ?? "", quoteRequestedForDiffers ? "differs" : "", deliveryQuote?.quoteId ?? "none",
      deliveryQuote?.expiresAt ?? ""].join("|");
    if (autoQuoteAttempt.current === key) return;
    autoQuoteAttempt.current = key;
    void requestDeliveryQuote();
  }, [busy, capture?.attentionLeaseId, capture?.captureDraftId, capture?.status, deliveryQuote?.expiresAt,
    deliveryQuote?.quoteId, fulfillmentChannel, fulfillmentSnapshot, quoteBlockReason, quoteError, quoteRequestedForDiffers,
    repeatOrderPlan, scheduledFor, selectionProjection?.lines.length]);
  const canConfirm = confirmationContext !== undefined && activeShift !== undefined && fulfillmentChannel !== null
    && (fulfillmentChannel !== "dine_in" || selectedTableId !== "")
    && (fulfillmentChannel !== "delivery" || (customerSnapshot !== null && fulfillmentSnapshot !== null))
    && !paymentBlocksConfirm && !quoteBlocksConfirm;
  const confirmReadyKey = captureReadyKey({
    captureDraftId: capture?.captureDraftId,
    canConfirm: capture?.status === "draft" && !locked && canConfirm,
    hasOrder: (selectionProjection?.lines.length ?? 0) > 0 || repeatOrderPlan !== null,
    paymentMethod: paymentIntent?.method ?? null,
    tenderedAmountMinor: paymentIntent?.tenderedAmountMinor ?? null,
    orderTotalMinor: paymentProjection?.orderTotalMinor ?? null,
  });
  // Opens "Confirmar" once when the capture becomes ready. It waits for a pause in typing and never moves focus.
  useEffect(() => {
    if (confirmReadyKey === null || revealedConfirmKey.current === confirmReadyKey) return;
    let timer: number | undefined;
    const stop = (): void => {
      window.clearTimeout(timer);
      window.removeEventListener("input", wait, true);
      window.removeEventListener("keydown", wait, true);
    };
    const reveal = (): void => {
      stop();
      revealedConfirmKey.current = confirmReadyKey;
      setConfirmDetailsOpen(true);
      window.requestAnimationFrame(() => {
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        confirmButtonRef.current?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "nearest" });
      });
    };
    function wait(): void {
      window.clearTimeout(timer);
      timer = window.setTimeout(reveal, 600);
    }
    window.addEventListener("input", wait, true);
    window.addEventListener("keydown", wait, true);
    wait();
    return stop;
  }, [confirmReadyKey]);
  // A counter draft without a customer never asks for one: no search, no customer step.
  const counterSale = capture !== undefined && fulfillmentChannel === "counter"
    && customer === undefined && customerSnapshot === null;
  const tableOrigin = sourceChannel === "table";
  const skipCustomerStep = counterSale || tableOrigin;
  // Mobile shows one step at a time; `contents` keeps desktop exactly as it was (all sections visible).
  const stepVisible = (step: CaptureStep): string =>
    capture?.status !== "draft" || mobileStep === step ? "contents" : "hidden sm:contents";
  const recoverableDrafts = tray.filter(isRecoverableCaptureDraft);
  const visibleDrafts = showAllDrafts ? recoverableDrafts : recoverableDrafts.slice(0, 4);
  useEffect(() => {
    const shortcuts: ShortcutTable = busy || kitchenSending ? { dismiss: ariaKeyShortcut("dismiss") }
      : { reset: ariaKeyShortcut("reset"), dismiss: ariaKeyShortcut("dismiss"),
          ...(capture?.status === "draft" && !locked && !skipCustomerStep ? { search: ariaKeyShortcut("search") } : {}) };
    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented || event.repeat) return;
      // Escape runs a layer stack: the combobox and the product sheet close themselves first and
      // call preventDefault, so only the note/no-sale dialogs and the focus reset remain here.
      const bareEscape = (event.key === "Escape" || event.code === "Escape")
        && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
      if (bareEscape && noteSheetLineId !== undefined) {
        event.preventDefault();
        setNoteSheetLineId(undefined); setNoteSheetDraft("");
        return;
      }
      if (bareEscape && noSaleOpen) { event.preventDefault(); cancelNoSale(); return; }
      const target = event.target instanceof Element ? event.target : null;
      const id = dispatchShortcut({ key: event.key, code: event.code, ctrlKey: event.ctrlKey,
        metaKey: event.metaKey, altKey: event.altKey, shiftKey: event.shiftKey, targetTag: target?.tagName,
        targetIsEditable: target instanceof HTMLElement && target.isContentEditable }, shortcuts);
      if (id === undefined) return;
      // With nothing else open, Escape never navigates or discards; it only releases the focus of
      // the active field so the next keystroke stops typing into it.
      if (id === "dismiss") {
        if (document.activeElement instanceof HTMLElement) {
          event.preventDefault();
          document.activeElement.blur();
        }
        return;
      }
      if (pending !== undefined && id !== "search") return;
      event.preventDefault();
      if (id === "reset") { if (capture === undefined) void run("tray", { schemaVersion: 2, scope, limit: 20 }); else reset(); }
      else {
        if (window.matchMedia("(max-width: 639px)").matches && mobileStep !== "customer") setMobileStep("customer");
        window.requestAnimationFrame(() => searchInputRef.current?.focus());
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });
  const originalNote = selectionProjection?.lines.find((line) => line.lineId === noteSheetLineId)?.note ?? "";
  const unsavedCapture = busy || pending !== undefined || selectionBusy || selectionBusyLineId !== undefined
    || kitchenSending || sheetProduct !== undefined
    || (noteSheetLineId !== undefined && noteSheetDraft !== originalNote)
    || (capture !== undefined && fulfillmentChannel === "delivery" && (instructionsDirty.current || instructionsFeedback === "saving"
      || scheduledFor !== deliveryQuoteScheduledForInputValue(deliveryQuote)))
    || (capture === undefined && fulfillmentChannel === "pickup" && (pickupName !== "" || pickupPhone !== ""));
  useEffect(() => {
    setUnsavedChanges("capture-workspace", unsavedCapture);
    return () => setUnsavedChanges("capture-workspace", false);
  }, [unsavedCapture]);
  if (originChooserOpen && tableChooserOpen) {
    return <CaptureTableChooser context={confirmationContext} onClose={() => setTableChooserOpen(false)} onChoose={(tableId) => {
      if (busy || pending !== undefined || (!chooserAfterConfirm && capture !== undefined && capture.attentionLeaseId === null)) return;
      setTableChooserOpen(false);
      if (chooserAfterConfirm) { reset(); setChooserAfterConfirm(false); }
      setSelectedTableId(tableId);
      setSourceChannel("table");
      setFulfillmentChannel("dine_in");
      setOriginChooserOpen(false);
      if (!chooserAfterConfirm && capture !== undefined) autosave("table", "dine_in");
      else void createFromLanding(undefined, "table", "dine_in");
    }} />;
  }
  if (originChooserOpen) {
    return <CaptureOriginChooser busy={busy} disabled={busy}
      focusRef={phoneOriginRef} onChoose={chooseCaptureOrigin} />;
  }
  if (preparingDirectCustomer) {
    return <div className="flex flex-col gap-4" aria-busy="true">
      <div role="status" className="text-sm text-text-muted">Preparando la captura…</div>
      <section className={`${panel} flex min-h-[360px] flex-col`} aria-label="Pedido">
        <h2 className="p-4 font-heading text-lg font-semibold">Pedido</h2>
        <p role="status" className="p-4 text-sm text-text-muted">Cargando la captura…</p>
      </section>
    </div>;
  }
  const menuConflict = error === "conflict" && errorOperation === "selectionPlan";
  // H10: confirm_capture_draft_v3 refused to confirm a delivery order because the frozen quote is
  // missing, expired, or never covered the address; the fix is always the same -- re-quote.
  const confirmQuoteInvalid = error === "conflict" && errorOperation === "confirm"
    && errorCode === "CAPTURE_DELIVERY_QUOTE_INVALID";
  const statusBlock = <div role={error === undefined ? "status" : "alert"} aria-live="polite"
    className={error === undefined ? "min-w-0 flex-1 text-sm text-text-muted" : "min-w-0 flex-1 rounded-lg border border-border bg-error-bg p-4 text-sm"}>
    {busy ? "Guardando en el servidor…" : error === undefined ? capture === undefined
      ? linkedDraft === undefined ? "Crea o recupera un borrador para comenzar." : "Borrador cargado; pulsa Retomar para continuar."
      : <span className="sr-only">Borrador abierto.</span>
      : menuConflict ? "El menú cambió; vuelve a cargar."
      : confirmQuoteInvalid ? "La cotización de entrega falta, venció o no cubre la dirección"
      : errorOperation === "renew" && errorCode === "CAPTURE_LEASE_TAKEN" ? "Otra estación tomó esta captura"
      : messages[error]}
    {menuConflict && <button className={`${button} ml-3`} disabled={busy || catalogReloading}
      onClick={() => void reloadMenu()}>{catalogReloading ? "Recargando…" : "Recargar menú"}</button>}
    {confirmQuoteInvalid && <button className={`${button} ml-3`} disabled={busy}
      onClick={() => void requestDeliveryQuote()}>Cotizar entrega</button>}
    {!menuConflict && !confirmQuoteInvalid && pending !== undefined && <button className={`${button} ml-3`} onClick={retryPending}>Reintentar misma operación</button>}
    {!menuConflict && error === "conflict" && <button className={`${button} ml-3`} disabled={busy}
      onClick={() => { reset(); void run("tray", { schemaVersion: 2, scope, limit: 20 }); }}>{errorCode === "CAPTURE_LEASE_TAKEN" ? "Ver borradores" : "Retomar"}</button>}
  </div>;
  const actionButtons = customer !== undefined && capture !== undefined ? <>
    <button type="button" onClick={() => pushWithTrail(`/app/customers?customerId=${encodeURIComponent(customer.customer.customerId)}`)}
      className="min-h-11 text-sm text-accent underline underline-offset-2 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">Abrir el cliente en Directorio</button>
    <button type="button" className={button} disabled={locked} onClick={() => setAddAddressRequest((current) => current + 1)}>Agregar dirección</button>
  </> : null;
  const statusPortalTarget = error === undefined ? statusSlot : null;
  // Customer actions live at the top of the customer card; without that card they stay in the header.
  const actionsInCard = actionButtons !== null && !counterSale && !tableOrigin;
  const actionsPortalTarget = actionButtons === null || actionsInCard ? null : actionsSlot;
  const inlineStatus = statusPortalTarget === null;
  const inlineActions = actionButtons !== null && !actionsInCard && actionsPortalTarget === null;
  return <div className={`flex flex-col gap-4 ${capture?.status === "draft" && mobileStep === "order" ? "pb-24 sm:pb-0" : ""}`} aria-busy={busy}>
    {capture?.status === "draft" && <nav ref={stepNavRef} tabIndex={-1} aria-label="Pasos de la captura"
      className="sticky top-0 z-10 flex items-center gap-2 rounded-xl border border-border bg-surface p-2 focus-visible:outline-2 focus-visible:outline-accent sm:hidden">
      <button type="button" className={`${button} ${mobileStep === "order" ? "invisible" : ""}`} disabled={mobileStep === "order"}
        aria-hidden={mobileStep === "order"}
        onClick={() => setMobileStep(mobileStep === "delivery" && !skipCustomerStep ? "customer" : "order")}>Atrás</button>
      <p role="status" aria-live="polite" className="grow basis-0 text-center text-sm font-semibold">
        {mobileStep === "order" ? "Pedido" : mobileStep === "customer" ? "Cliente" : skipCustomerStep ? "Confirmar" : "Entrega"}
        <span className="block text-xs font-normal text-text-muted">Paso {mobileStep === "order" ? 1 : mobileStep === "customer" || skipCustomerStep ? 2 : 3} de {skipCustomerStep ? 2 : 3}</span>
      </p>
      <button type="button" className={`${button} ${mobileStep === "delivery" ? "invisible" : ""}`} disabled={mobileStep === "delivery"}
        aria-hidden={mobileStep === "delivery"}
        onClick={() => setMobileStep(mobileStep === "order" && !skipCustomerStep ? "customer" : "delivery")}>Continuar</button>
    </nav>}
    {statusPortalTarget !== null && createPortal(statusBlock, statusPortalTarget)}
    {actionsPortalTarget !== null && actionButtons !== null && createPortal(actionButtons, actionsPortalTarget)}
    {(inlineStatus || inlineActions) && <div className="flex flex-wrap items-center justify-between gap-3">
      {inlineStatus && statusBlock}
      {inlineActions && <div className="flex shrink-0 flex-wrap items-center gap-3">{actionButtons}</div>}
    </div>}
    {leaseExpired && error !== "conflict" && <div role="alert" className="rounded-lg border border-border bg-error-bg p-3 text-sm">
      Se venció tu tiempo de atención; vuelve a tomarla.
      <button type="button" className={`${button} ml-3`} disabled={busy}
        onClick={() => { reset(); void run("tray", { schemaVersion: 2, scope, limit: 20 }); }}>Retomar</button>
    </div>}
    <div className={capture === undefined ? "grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]" : "contents"}>
    {(capture === undefined || (customerSnapshot === null && customer === undefined && !counterSale && !tableOrigin)) && <section className={capture === undefined ? landingPanel : panel} aria-label="Cliente y canal de la captura">
      {capture === undefined ? (
        <>
          {!hideCustomerSearch && !tableOrigin && <CaptureCustomerSearch scope={scope} disabled={busy} inputRef={searchInputRef}
            onNewCapture={(customerId) => void createFromSearchResult(customerId)}
            onSelect={selectLandingCustomer} />}
          {landingCustomer !== undefined && <div className="mt-4 rounded-xl border border-border bg-bg p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm">Cliente: <strong>{landingCustomer.customer.displayName}</strong></p>
                {landingCustomer.customer.phones.length > 1
                  ? <Field className="mt-2 grid gap-1 text-sm" hint="Teléfono con el que se contactará a este cliente en la captura." label="Teléfono de contacto">{(id) => <select id={id} className={input} value={landingContactId}
                      disabled={busy} onChange={(event) => setLandingContactId(event.target.value)}>
                      {landingCustomer.customer.phones.map((phone) => <option key={phone.contactId} value={phone.contactId}>
                        {phone.label} · {phone.displayValue}
                      </option>)}
                    </select>}</Field>
                  : landingCustomer.customer.phones.length === 1
                    ? <p className="mt-1 text-xs text-text-muted">{landingCustomer.customer.phones[0]?.label} · {landingCustomer.customer.phones[0]?.displayValue}</p>
                    : <p role="alert" className="mt-1 text-sm">Este cliente no tiene teléfono; agrégalo en el directorio antes de capturar un domicilio.</p>}
              </div>
              <button type="button" className={button} onClick={() => void createFromLanding()}
                disabled={busy || !canStartCapture(fulfillmentChannel, landingCustomer !== undefined && landingContactId !== "", pickupName)}>
                Nueva captura
              </button>
            </div>
          </div>}
          {landingCustomerError && <p role="alert" className="mt-2 text-sm">
            {hideCustomerSearch ? "No se pudo cargar el cliente." : "No se pudo cargar el cliente. Reintenta la búsqueda."}
          </p>}
          <div className={hideCustomerSearch ? "mt-4" : "mt-5 border-t border-border pt-5"}>
            <h2 className="font-heading text-xl font-bold text-text sm:text-2xl">Modalidad de pedido</h2>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2" role="group" aria-label="Modalidad de pedido">
              <button type="button" aria-pressed={fulfillmentChannel === "delivery"} disabled={busy} onClick={() => chooseFulfillment("delivery")}
                className={fulfillmentChannel === "delivery" ? modalitySelected : modalityIdle}>
                <TruckIcon />Domicilio
              </button>
              <button type="button" aria-pressed={fulfillmentChannel === "pickup"} disabled={busy} onClick={() => chooseFulfillment("pickup")}
                className={fulfillmentChannel === "pickup" ? modalitySelected : modalityIdle}>
                <TakeoutBagIcon />Para llevar
              </button>
            </div>
            <label className="mt-3 flex flex-wrap items-center gap-2 text-xs text-text-muted">
              <span>Otra modalidad</span>
              <select aria-label="Cumplimiento" value={fulfillmentChannel ?? ""} onChange={changeFulfillment}
                disabled={busy} className="min-h-11 rounded-xl border border-border bg-surface px-3 text-xs text-text focus-visible:outline-2 focus-visible:outline-accent">
                <option value="">Sin definir</option><option value="delivery">Domicilio</option>
                <option value="pickup">Para llevar</option><option value="counter">Mostrador</option>
                <option value="dine_in">Mesa</option>
              </select>
            </label>
            {fulfillmentChannel !== null && fulfillmentChannel !== "delivery" && <div className="mt-4 grid gap-3 border-t border-border pt-4">
              {fulfillmentChannel === "pickup" && <div className="grid gap-3 sm:grid-cols-2">
                <Field className="grid gap-1 text-sm" hint="Nombre de quien recogerá el pedido; se usa para llamarle al entregarlo." id="capture-pickup-name" label="Nombre de quien recoge">{() => <input id="capture-pickup-name" required maxLength={120} autoComplete="off" className={input}
                  value={pickupName} onChange={(event) => setPickupName(event.target.value)} disabled={busy} />}</Field>
                <Field className="grid gap-1 text-sm" hint="Teléfono para avisarle cuando el pedido esté listo. Opcional." id="capture-pickup-phone" label="Teléfono (opcional)">{() => <input id="capture-pickup-phone" type="tel" maxLength={80} autoComplete="off" className={input}
                  value={pickupPhone} onChange={(event) => setPickupPhone(event.target.value)} disabled={busy} />}</Field>
              </div>}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-text-muted">
                  {fulfillmentChannel === "pickup" ? "Para llevar: escribe el nombre de quien recoge el pedido."
                    : fulfillmentChannel === "counter" ? "Mostrador: abre la captura y agrega los productos."
                      : "Mesa: abre la captura y elige la mesa al confirmar."}
                </p>
                {landingCustomer === undefined && <button type="button" className={button} onClick={() => void createFromLanding()}
                  disabled={busy || !canStartCapture(fulfillmentChannel, false, pickupName)}>
                  Nueva captura
                </button>}
              </div>
            </div>}
          </div>
        </>
      ) : (
        !hideCustomerSearch && !tableOrigin && <CaptureCustomerSearch scope={scope} disabled={locked} inputRef={searchInputRef} onSelect={read} />
      )}
    </section>}
    {capture === undefined && <div className="grid min-w-0 content-start gap-4">
      {holdNotice && <div role="status" className="rounded-lg border border-border bg-surface p-3 text-sm">Captura guardada para después.</div>}
      {noSaleNotice && <div role="status" className="rounded-lg border border-border bg-surface p-3 text-sm">
        Captura cancelada.
      </div>}
      {linkedDraft !== undefined && <section className={landingPanel} aria-labelledby="capture-linked-draft-title" data-testid="linked-capture-draft">
        <h2 id="capture-linked-draft-title" className="font-heading text-lg font-semibold">Borrador seleccionado · {linkedDraft.detail.folio}</h2>
        <p className="mt-1 text-sm text-text-muted">
          {linkedDraft.detail.status === "draft"
            ? "Revisa este borrador antes de tomarlo. No se reclama ni guarda ningún cambio hasta que pulses Retomar."
            : "Este borrador ya no está abierto y no se puede retomar."}
        </p>
        <div className="mt-3 rounded-lg border border-border bg-bg p-3 text-sm">
          <strong className="block break-words">{linkedDraft.customerSnapshot !== null ? linkedDraft.customerSnapshot.displayName : "Sin cliente"}</strong>
          {linkedDraft.customerSnapshot !== null && <span className="block break-all text-sm">{linkedDraft.customerSnapshot.phoneDisplayValue}</span>}
          <span className="block text-xs text-text-muted">
            {sourceLabel(linkedDraft.sourceChannel)} · {linkedDraft.fulfillmentChannel ? fulfillmentLabel(linkedDraft.fulfillmentChannel) : "Sin entrega"} · {formatDate(linkedDraft.detail.updatedAt, confirmationContext?.timeZone)} · versión {linkedDraft.detail.version}
          </span>
          {linkedDraft.selectionProjection !== null && <span className="block text-sm">
            Ítems ({linkedDraft.selectionProjection.lineCount}): {formatMinorUnits(linkedDraft.selectionProjection.itemsTotalMinor, linkedDraft.selectionProjection.currency)}
          </span>}
          {linkedDraft.detail.ownerMembershipId !== null && <span className="block text-xs text-text-muted">
            Asignada a {assignmentCandidates.find((candidate) => candidate.membershipId === linkedDraft.detail.ownerMembershipId)?.displayLabel ?? "otro operador"}
          </span>}
        </div>
        <div className="mt-4 flex flex-wrap gap-3">
          {linkedDraft.detail.status === "draft" && <button type="button" className={button} disabled={busy}
            onClick={() => recover(linkedDraft.detail)}>Retomar</button>}
          {linkedDraft.detail.status === "confirmed" && linkedDraft.detail.confirmedOrderId !== null && <a
            className={`${button} inline-flex items-center`}
            href={`/app/orders?orderId=${encodeURIComponent(linkedDraft.detail.confirmedOrderId)}`}>Ver orden</a>}
          <button type="button" className={button} disabled={busy} onClick={() => setLinkedDraft(undefined)}>Ocultar borrador</button>
        </div>
      </section>}
      <section className={landingPanel} aria-labelledby="capture-recoverable-drafts-title">
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="text-text"><DraftsHeadingIcon /></span>
          <div className="min-w-0">
            <h2 id="capture-recoverable-drafts-title" className="font-heading text-xl font-bold text-text sm:text-2xl">Borradores recuperables</h2>
            <p className="text-sm text-text-muted">De esta sucursal.</p>
          </div>
        </div>
        {recoverableDrafts.length === 0 ? <p role="status" className="mt-4 text-sm text-text-muted">No hay borradores recuperables en esta sucursal.</p> : <div className="mt-3">
          {visibleDrafts.map((item) => {
            const customer = "customer" in item && item.customer !== null ? item.customer : undefined;
            const heading = draftRowHeading(customer?.displayName,
              customer === undefined || customer.phone.trim() === "" ? undefined : formatDraftPhone(customer.phone));
            return <button key={item.captureDraftId} type="button" disabled={busy} onClick={() => recover(item)}
              className="flex min-h-16 w-full min-w-0 items-start justify-between gap-3 border-b border-border/70 py-3 text-left transition-colors last:border-b-0 hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60">
              <span className="min-w-0 flex-1">
                <strong className="block break-words font-heading text-[15px] font-bold leading-tight text-text">{heading.title}</strong>
                <span className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-text-muted">
                  {heading.phone !== undefined && <>
                    <span className="inline-flex min-w-0 items-center gap-1"><PhoneSmallIcon /><span className="break-all">{heading.phone}</span></span>
                    <span aria-hidden="true">·</span>
                  </>}
                  <span>{formatDate(item.updatedAt, confirmationContext?.timeZone)}</span>
                </span>
              </span>
              {item.ownerMembershipId !== null && <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-lg bg-bg px-2 py-1 text-[11px] font-semibold text-text-muted"><LockBadgeIcon />Otro operador</span>}
            </button>;
          })}
        </div>}
        {recoverableDrafts.length > 4 && <div className="mt-3 flex justify-end">
          <button type="button" onClick={() => setShowAllDrafts((current) => !current)}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-surface px-4 text-xs font-semibold text-text transition-colors hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            {showAllDrafts ? "Ver menos borradores" : "Ver todos los borradores"}<ArrowRightIcon />
          </button>
        </div>}
        {canManageAssignment && tray.some((item) => item.attentionStatus === "claimed") && <details className="mt-4 border-t border-border pt-3">
          <summary className="inline-flex min-h-11 cursor-pointer items-center font-heading text-sm font-semibold text-text">Apropiación supervisada</summary>
          <p className="mt-1 text-sm text-text-muted">Úsala sólo cuando otro operador no pueda continuar. El motivo queda auditado y la captura pasa a tu atención.</p>
          <div className="mt-3 grid gap-3">
            <Field className="grid gap-1 text-sm" hint="Captura de otro operador que vas a tomar para continuarla tú." id="capture-takeover-draft" label="Captura asignada">{() => <><select id="capture-takeover-draft" className={input} value={takeoverDraftId}
                onChange={(event) => setTakeoverDraftId(event.target.value)} disabled={busy}>
                <option value="">Selecciona una captura</option>
                {tray.filter((item) => item.attentionStatus === "claimed").map((item) => <option
                  key={item.captureDraftId} value={item.captureDraftId}>{item.folio} · versión {item.version}</option>)}
              </select>
            </>}</Field>
            <Field className="grid gap-1 text-sm" hint="Por qué tomas esta captura; queda registrado en la auditoría." id="capture-takeover-reason" label="Motivo obligatorio">{() => <><textarea id="capture-takeover-reason" className={`${input} min-h-24 resize-y`} maxLength={500}
                value={takeoverReason} onChange={(event) => setTakeoverReason(event.target.value)} disabled={busy} />
            </>}</Field>
            <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="min-h-5 min-w-5 shrink-0 focus-visible:outline-2 focus-visible:outline-accent"
              checked={takeoverConfirmed} onChange={(event) => setTakeoverConfirmed(event.target.checked)} disabled={busy} />
              Confirmo que el operador actual no puede continuar y que esta reasignación quedará auditada.
            </label>
            <button type="button" className={button} onClick={takeOverCapture}
              disabled={busy || takeoverDraftId === "" || takeoverReason.trim().length === 0 || !takeoverConfirmed}>
              Tomar control de la captura
            </button>
          </div>
        </details>}
      </section>
    </div>}
    </div>
    {capture !== undefined && <>
      {capture.status === "confirmed" && <CaptureConfirmed orderId={capture.confirmedOrderId}
        kitchenLoading={kitchenLoading} kitchenNotice={kitchenNotice} kitchenSent={kitchenSent} kitchenDetail={kitchenDetail}
        kitchenSending={kitchenSending} busy={busy} onSend={() => void sendConfirmedOrder()}
        onPrint={(detail) => setPrintDocuments(buildKitchenDocuments(detail))} onCreate={createAfterConfirmation} />}
      {printDocuments !== undefined && <PrintPreview documents={printDocuments} onClose={() => setPrintDocuments(undefined)} />}
      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(24rem,28rem)] lg:items-start">
      <div className={stepVisible("order")}>
      {capture.status === "draft" && <section ref={menuColumnRef} className={`${panel} flex min-h-[520px] min-w-0 flex-col overflow-hidden p-0 lg:sticky lg:top-[var(--capture-menu-top,0px)]`} data-testid="capture-menu-section">
        <h2 className="sr-only">Pedido</h2>
        {selectionFeedback !== undefined && <p className="px-4 pb-2 text-sm" role={selectionFeedback === "saving" || selectionFeedback === "saved" ? "status" : "alert"}>
          {selectionFeedback === "saving" ? "Guardando pedido…" : selectionFeedback === "saved" ? "Pedido guardado" : selectionFeedback}
        </p>}
        <CaptureMenu catalog={catalog.catalog} currency={catalog.catalog?.currency ?? "MXN"}
          lineQuantities={(selectionProjection?.lines ?? []).reduce(
            (map, line) => map.set(line.productId, (map.get(line.productId) ?? 0) + line.quantity),
            new Map<string, number>())}
          busy={selectionBusy || selectionBusyLineId !== undefined} searchInputRef={productSearchRef}
          onSelectProduct={openProduct} />
      </section>}
      </div>
      <div className="grid min-w-0 content-start gap-3">
      {!counterSale && !tableOrigin && <div className={stepVisible("customer")}>
      <section id="capture-customer-section" tabIndex={-1} aria-label="Cliente" className={`${panel} scroll-mt-20 focus-visible:outline-2 focus-visible:outline-accent`}>
        {customer === undefined ? <h2 className="font-heading text-lg font-semibold">Cliente</h2> : <CaptureCustomerCard scope={scope} deviceId={deviceId} locked={locked} detail={customer} toolbar={actionsInCard ? actionButtons : undefined}
          selectedContact={selectedContact} selectedAddress={fulfillmentSnapshot?.addressId} addAddressRequest={addAddressRequest}
          customerSaved={capture?.customerSnapshotRef !== null && capture?.customerSnapshotRef !== undefined
            && (customerSnapshot === null || customerSnapshot.customerId === customer.customer.customerId)}
          directoryAction={customerDirectoryAction} onDetail={setCustomer}
          onSelectPhone={(contactId) => selectCustomer(contactId)} onUseAddress={async (addressId, version) => {
            const saved = await selectAddress(addressId, version);
            if (saved === "ok") setMobileStep("delivery");
            return saved;
          }} />}
      </section>
      </div>}
      <div className={stepVisible("order")}>
      {capture.status === "draft" && <div className="min-w-0 sm:overflow-hidden sm:rounded-xl sm:border sm:border-border sm:bg-surface">
          <CaptureTicket projection={selectionProjection} catalog={catalog.catalog} busyLineId={selectionBusyLineId} locked={locked}
            onEdit={openEditLine}
            onIncrement={(lineId) => void changeLineQuantity(lineId, 1)}
            onDecrement={(lineId) => void changeLineQuantity(lineId, -1)}
            onRemove={(lineId) => void removeLine(lineId)}
            onEditNote={openNoteSheet}
            onHold={holdCapture} onNoSale={openNoSale}
            continueLabel={skipCustomerStep ? "Continuar a confirmar" : "Continuar con cliente"}
            onContinue={() => setMobileStep(skipCustomerStep ? "delivery" : "customer")} />
      </div>}
      </div>
      {noteSheetLineId !== undefined && <div className="fixed inset-0 z-30 flex items-end justify-center bg-[oklch(10%_0.02_250_/_.45)] sm:items-center"
        role="dialog" aria-modal="true" aria-labelledby="capture-line-note-title"
        onClick={(event) => { if (event.target === event.currentTarget) { setNoteSheetLineId(undefined); setNoteSheetDraft(""); } }}>
        <div className="grid w-full max-w-md gap-3 rounded-t-2xl bg-surface p-4 sm:rounded-2xl">
          <h2 id="capture-line-note-title" className="font-heading text-lg font-semibold">Nota para cocina</h2>
          <Field className="grid gap-1 text-sm" hint="Indicación para cocina sobre este producto, por ejemplo sin cebolla. Aparece en la comanda." id="capture-line-note-text" label="Instrucción (opcional)">{() => <><textarea id="capture-line-note-text" className={`${input} min-h-24 resize-y`} maxLength={200}
              value={noteSheetDraft} onChange={(event) => setNoteSheetDraft(event.target.value.slice(0, 200))} />
          </>}</Field>
          <span className="text-xs text-text-muted">{noteSheetDraft.length}/200</span>
          {selectionFeedback !== undefined && <p role={selectionFeedback === "saving" || selectionFeedback === "saved" ? "status" : "alert"} className="text-sm">
            {selectionFeedback === "saving" ? "Guardando…" : selectionFeedback === "saved" ? "Guardado" : selectionFeedback}
          </p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="min-h-11 min-w-11 rounded-lg border border-border bg-surface px-4 py-2 text-sm font-semibold hover:bg-bg focus-visible:outline-2 focus-visible:outline-accent"
              onClick={() => { setNoteSheetLineId(undefined); setNoteSheetDraft(""); }}>Cancelar</button>
            <button type="button" className="min-h-11 min-w-11 rounded-lg border border-border bg-accent px-4 py-2 text-sm font-semibold text-white hover:opacity-90 focus-visible:outline-2 focus-visible:outline-accent"
              disabled={selectionBusyLineId !== undefined} onClick={() => void saveLineNote()}>Guardar</button>
          </div>
        </div>
      </div>}
      {noSaleOpen && <div className="fixed inset-0 z-30 flex items-end justify-center bg-[oklch(10%_0.02_250_/_.45)] sm:items-center"
        role="dialog" aria-modal="true" aria-labelledby="capture-no-sale-title"
        onClick={(event) => { if (event.target === event.currentTarget) cancelNoSale(); }}>
        <div className="grid w-full max-w-md gap-3 rounded-t-2xl bg-surface p-4 sm:rounded-2xl">
          <h2 id="capture-no-sale-title" className="font-heading text-lg font-semibold">Cancelar captura</h2>
          <p className="text-sm text-text-muted">Queda registrada como cancelada con el motivo. Esta acción no se puede deshacer.</p>
          <Field className="grid gap-1 text-sm" hint="Por qué se descarta esta captura sin venta (cliente colgó, se arrepintió, error). Queda registrado." id="capture-no-sale-reason" label="Motivo obligatorio">{() => <><textarea id="capture-no-sale-reason" className={`${input} min-h-24 resize-y`} maxLength={500}
              value={noSaleReason} onChange={(event) => setNoSaleReason(event.target.value)} disabled={busy} autoFocus />
          </>}</Field>
          <div className="flex justify-end gap-2">
            <button type="button" className={button} disabled={busy} onClick={cancelNoSale}>Volver</button>
            <button type="button" className={button} disabled={busy || noSaleReason.trim().length === 0}
              onClick={confirmNoSale}>Confirmar</button>
          </div>
        </div>
      </div>}
      {sheetProduct !== undefined && <ProductSheet key={`${sheetProduct.productId}:${sheetEditLine?.lineId ?? "new"}`} product={sheetProduct} groups={sheetGroups}
        scope={scope} catalogVersion={catalog.catalog?.catalogVersion ?? null} quoteLine={quoteLine}
        currency={catalog.catalog?.currency ?? "MXN"} busy={selectionBusy} confirmedTotalMinor={sheetConfirmedTotalMinor}
        initialLine={sheetEditLine} error={sheetError} showVariants
        catalogProducts={catalog.catalog?.products} catalogGroups={catalog.catalog?.modifierGroups}
        onClose={closeSheet}
        onAdd={(quantity, modifierGroups, note, variantId, fraction, pizza) => void addFromSheet(quantity, modifierGroups, note, variantId, fraction, pizza)} />}
      <div className={stepVisible("delivery")}>
      {fulfillmentChannel === "delivery" && <details open={deliveryDetailsOpen} onToggle={(event) => setDeliveryDetailsOpen(event.currentTarget.open)} className="rounded-xl border border-border bg-surface p-4">
        <summary className="min-h-11 cursor-pointer font-heading font-semibold">Entrega</summary>
      {fulfillmentChannel === "delivery" && <CaptureDeliveryInstructions suggestions={deliveryInstructionSuggestions}
        locked={locked} instructions={deliveryInstructions} feedback={instructionsFeedback}
        onChange={changeDeliveryInstructions} onBlur={flushDeliveryInstructions}
        onRetry={() => { void instructionsSaver.current(instructionsLatest.current); }} />}
      {fulfillmentChannel === "delivery" && fulfillmentSnapshot !== null && capture.status === "draft" && <CaptureDeliveryQuote
        fulfillmentSnapshot={fulfillmentSnapshot} selectedAddress={selectedAddress} addressMatch={addressMatch}
        scheduledFor={scheduledFor} busy={busy} quoteError={quoteError} quoteBlocksConfirm={quoteBlocksConfirm}
        quoteBlockReason={quoteBlockReason} deliveryQuote={deliveryQuote} onQuote={() => void requestDeliveryQuote()}
        onScheduleChange={(value) => { setScheduledFor(value); invalidateQuote(); if (deliveryQuote !== null) setQuoteRequestedForDiffers(true); }} />}
      </details>}
      {capture.status === "draft" && (selectionProjection !== null && selectionProjection.lines.length > 0
        || repeatOrderPlan !== null) && <>
        {/* H28: keyed by captureDraftId so React remounts it (and resets its local
          customTender/appliedTenderMinor) on every capture switch, instead of carrying state from
          the capture the operator just left onto the one they just opened. */}
        <CapturePayment key={capture.captureDraftId}
          projection={paymentProjection} basis={paymentBasis} intent={paymentIntent} deliveryQuote={deliveryQuote}
          fulfillment={fulfillmentChannel}
          currency={paymentProjection?.currency ?? paymentBasis?.currency ?? confirmationContext?.currency ?? "MXN"}
          busy={busy} onSetIntent={setPaymentIntent}
          onRefreshIntent={refreshPaymentIntent}
          errorNotice={paymentIntentNotice ?? (errorOperation === "paymentIntent" && error !== undefined ? messages[error] : undefined)} />
        {paymentIntentNotice !== undefined && <p role="alert" className="rounded-lg bg-error-bg p-3 text-sm">{paymentIntentNotice}</p>}
      </>}
      <details open={moreDetailsOpen} onToggle={(event) => setMoreDetailsOpen(event.currentTarget.open)} className={panel}><summary className="min-h-11 cursor-pointer font-semibold">Más</summary>
      {capture.status === "draft" && canManageAssignment && <CaptureTransfer assignmentCandidates={assignmentCandidates}
        locked={locked} transferTarget={transferTarget} transferConfirmed={transferConfirmed}
        setTransferTarget={setTransferTarget} setTransferConfirmed={setTransferConfirmed}
        holdCapture={holdCapture} transferCapture={transferCapture} />}
      </details>
      {capture.status === "draft" && <details open={confirmDetailsOpen} onToggle={(event) => setConfirmDetailsOpen(event.currentTarget.open)} className={panel} data-testid="capture-confirmation">
        <summary className="min-h-11 cursor-pointer font-heading font-semibold">Confirmar</summary>
        <div className="mt-2">
        {confirmationContext === undefined ? <p role="alert" className="text-sm text-text-muted">
          No fue posible leer el turno, moneda o zona horaria de esta sucursal. Recarga antes de confirmar.
        </p> : <>
          <p className="mt-2 text-sm text-text-muted">
            La orden usará {confirmationContext.currency} y {confirmationContext.timeZone}, definidos por el servidor.
          </p>
          {activeShift !== undefined && <p className="mt-2 text-sm">Turno: <strong>{activeShift.name}</strong></p>}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {fulfillmentChannel === "dine_in" && <Field className="grid gap-1 text-sm" hint="Mesa a la que se asigna la orden; sólo se ofrecen las del plano de la sucursal." id="capture-table" label="Mesa">{() => <><select id="capture-table" className={input} value={selectedTableId}
                onChange={(event) => setSelectedTableId(event.target.value)}
                disabled={locked || confirmationContext.tables === null}>
                <option value="">Selecciona una mesa</option>
                {confirmationContext.tables?.map((table) => <option key={table.tableId} value={table.tableId}>
                  {table.name} · {table.capacity} personas
                </option>)}
              </select>
            </>}</Field>}
          </div>
          {confirmationContext.shifts.length === 0 && <p role="alert" className="mt-2 text-sm text-text-muted">
            No hay turno abierto. <a href="/app/caja" className="font-semibold text-accent underline">Abrir turno en Caja</a>.
          </p>}
          {multipleShifts && <p role="alert" className="mt-2 text-sm text-error">
            Hay más de un turno abierto; avisa al administrador.
          </p>}
          {fulfillmentChannel === "dine_in" && confirmationContext.tables === null && <p role="alert" className="mt-2 text-sm text-text-muted">
            No fue posible leer el plano de mesas; la confirmación permanece bloqueada.
          </p>}
          {fulfillmentChannel === "delivery" && (customerSnapshot === null || fulfillmentSnapshot === null) && <p className="mt-2 text-sm text-text-muted">
            Falta {customerSnapshot === null && fulfillmentSnapshot === null ? "guardar un cliente y una dirección validada"
              : customerSnapshot === null ? "guardar un cliente" : "guardar una dirección validada"} para confirmar el domicilio.
            <button type="button" className={`${button} ml-2`} onClick={goToCustomer}>Ir a la dirección</button>
            <a href={`/app/customers${customerSnapshot === null ? "" : `?customerId=${encodeURIComponent(customerSnapshot.customerId)}`}`} className="ml-3 text-sm text-accent underline">Directorio</a>
          </p>}
          {repeatOrderPlan !== null && <p role="status" className="mt-2 text-sm text-text-muted">
            El servidor volverá a cotizar este pedido con el catálogo vigente. Si algún producto o modificador ya no es válido, la confirmación se detendrá sin crear una orden parcial.
          </p>}
          {quoteBlocksConfirm && <div className="mt-2 grid gap-2">
            <p role="alert" className="text-sm text-text-muted">
              {quoteBlockReason === "not_covered"
                ? "La dirección no tiene cobertura de entrega; revisa la dirección o solicita revisión."
                : quoteBlockReason === "expired" || quoteBlockReason === "time_mismatch" || quoteRequestedForDiffers
                  ? "La cotización de entrega cambió o venció; cotízala de nuevo."
                  : "Falta cotizar la entrega antes de convertir la captura en orden."}
            </p>
            <button type="button" className={button} disabled={busy || locked} onClick={() => void requestDeliveryQuote()}>
              Cotizar entrega
            </button>
          </div>}
          {paymentBlocksConfirm && <div className="mt-2 grid gap-2">
            <p role="alert" className="text-sm text-text-muted">
              {paymentProjection === null || paymentProjection.status === "stale"
                ? "Cambió el pedido: confirma de nuevo el cobro antes de convertir la captura en orden."
                : "El monto no cubre el total: ajusta el cobro antes de convertir la captura en orden."}
            </p>
            <div className="flex flex-wrap gap-2">
              {paymentIntent !== null && (paymentProjection === null || paymentProjection.status === "stale") &&
                <button type="button" className={button} disabled={busy || locked} onClick={refreshPaymentIntent}>
                  {paymentProjection === null ? "Actualizar cobro" : "Confirmar cobro de nuevo"}
                </button>}
              {paymentProjection?.status === "insufficient" || (paymentProjection?.status === "stale"
                && paymentProjection.tenderedAmountMinor !== null
                && paymentProjection.tenderedAmountMinor < paymentProjection.orderTotalMinor) ? (
                paymentIntent?.method === "cash" &&
                  <button type="button" className={button} disabled={busy || locked}
                    onClick={() => void setPaymentIntent("cash", paymentProjection.orderTotalMinor, paymentIntent.tipMinor)}>
                    Cobrar exacto ({formatMinorUnits(paymentProjection.orderTotalMinor, paymentProjection.currency)})
                  </button>
              ) : null}
              <button type="button" className={button} disabled={busy}
                onClick={() => document.querySelector('[data-testid="capture-payment"]')?.scrollIntoView({ behavior: "smooth", block: "center" })}>
                Ir al cobro
              </button>
            </div>
          </div>}
          <button ref={confirmButtonRef} type="button" className={`${button} mt-4 scroll-mb-24`} onClick={confirmCapture} disabled={locked || !canConfirm}>
            {multipleShifts ? "Hay más de un turno abierto; avisa al administrador"
              : activeShift === undefined ? "No hay turno abierto" : "Convertir captura en orden"}
          </button>
        </>}
        </div>
      </details>}
      {capture.status === "draft" && <aside className="rounded-xl border border-[oklch(80%_0.08_75)] bg-[oklch(96%_0.03_75)] p-4 text-sm"><strong>Captura abierta.</strong> Los cambios se guardan en el servidor. Si se vence tu tiempo de atención, vuelve a tomarla desde la bandeja.</aside>}
      </div>
      </div>
      </div>
    </>}
    {capture !== undefined && <p className="text-xs text-text-muted">Borrador {capture.folio} · versión {capture.version}</p>}
  </div>;
}

/** Best-effort UI match between a projected line's flat modifiers and the requested draft groups; only used to pick which confirmed amount to show, never to compute money. */
function sameProjectionModifiers(
  projected: readonly { readonly groupId: string; readonly optionId: string; readonly quantity: number }[],
  requested: readonly SelectionPlanModifierGroupDraft[],
): boolean {
  const canonical = (entries: readonly { readonly groupId: string; readonly optionId: string; readonly quantity: number }[]) =>
    [...entries].map((entry) => `${entry.groupId}:${entry.optionId}:${entry.quantity}`).sort();
  const projectedKeys = canonical(projected);
  const requestedKeys = canonical(requested.flatMap((group) => group.selections.map((selection) =>
    ({ groupId: group.groupId, optionId: selection.optionId, quantity: selection.quantity }))));
  return projectedKeys.length === requestedKeys.length && projectedKeys.every((key, index) => key === requestedKeys[index]);
}

function TruckIcon(): ReactNode {
  return <svg aria-hidden="true" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h11v10H3zM14 10h4l3 3v3h-7zM6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM18 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM2 9h3M2 12h2" /></svg>;
}

function TakeoutBagIcon(): ReactNode {
  return <svg aria-hidden="true" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M5 8h14l1 13H4L5 8Z" /><path d="M9 8V6a3 3 0 0 1 6 0v2" /></svg>;
}

function DraftsHeadingIcon(): ReactNode {
  return <svg aria-hidden="true" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M7 3h8l4 4v14H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" /><path d="M15 3v4h4" /><circle cx="10" cy="14" r="3" /><path d="M10 12.5V14l1 .8" /></svg>;
}

function PhoneSmallIcon(): ReactNode {
  return <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.5 2.1L8 10a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.7 2Z" /></svg>;
}

function LockBadgeIcon(): ReactNode {
  return <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>;
}

function ArrowRightIcon(): ReactNode {
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>;
}

function rememberDraftTable(scope: BranchScope, captureDraftId: string, tableId: string): void {
  if (typeof window === "undefined") return;
  try { window.sessionStorage.setItem(draftTableKey(scope, captureDraftId), tableId); } catch { /* Storage unavailable. */ }
}

function readDraftTable(scope: BranchScope, captureDraftId: string): string | undefined {
  if (typeof window === "undefined") return undefined;
  try { return window.sessionStorage.getItem(draftTableKey(scope, captureDraftId)) ?? undefined; } catch { return undefined; }
}

function draftTableKey(scope: BranchScope, captureDraftId: string): string {
  return `superrestaurant.capture.table.v1:${scope.restaurantId}:${scope.branchId}:${captureDraftId}`;
}

function formatDraftPhone(value: string): string {
  const digits = value.replace(/\D/gu, "");
  return digits.length === 10 ? `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}` : value;
}

function formatDate(value: string, timeZone?: string): string {
  return new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short", timeZone }).format(new Date(value));
}

function fulfillmentLabel(value: CaptureFulfillmentChannelV1): string {
  return { counter: "Mostrador", delivery: "Domicilio", dine_in: "Mesa", pickup: "Para recoger" }[value];
}

function sourceLabel(value: CaptureSourceChannelV1): string {
  return { phone: "Teléfono", whatsapp_manual: "WhatsApp", counter: "Mostrador", table: "Mesa", self_service: "Autoservicio", integration: "Integración" }[value];
}
