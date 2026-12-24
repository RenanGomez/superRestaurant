"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CAPTURE_SELECTION_LINE_MAX_QUANTITY, type BranchScope, type CaptureLineQuoteRequestV1, type CaptureLineQuoteResultV1, type LineFractionHalfV1, type LineFractionV1, type MenuModifierGroupV1, type MenuModifierOptionV1, type MenuProductV1 } from "@super-restaurant/shared-types";
import { Field } from "../../../components/field-hint";
import { formatMinorUnits } from "../../../lib/branch-order-work-tray";
import { lineQuoteRejectionMessage, visibleLineEstimate } from "../../../lib/capture-quote";
import type { CaptureRequestResult } from "../../../lib/capture-workspace";
import { buildLineFraction, builtHalfIngredientLimit, effectiveHalvesSetup, estimateHalvesUnitMinor, halfExtraPriceMinor, halfLabel,
  halvesDraftFromFraction, HALF_MAX_EXTRAS, pickHalfFlavor, setHalfBuilt, toggleHalfEntry, validateHalvesDraft,
  type HalvesDraft } from "../../../lib/line-halves";
import { allocateGroupFreeQuota, countModifierSelections, estimateSelectionMinor, estimateSelectionWithQuotaMap, expandModifierSelections, toggleOrStepOption,
  validateModifierSelection, type SelectionPlanLineDraft, type SelectionPlanModifierGroupDraft } from "../../../lib/capture-selection";
import { useMenuImageBaseUrl } from "../../../lib/menu-image-url-context";
import { menuImagePublicUrl } from "../../../lib/menu-images";
import { groupsForProduct } from "../../../lib/menu-groups";
import { freeGroupQuantityMap } from "../../../lib/menu-packages";
import { autoSelectSingleChoiceGroups, effectiveGroupQuota, effectivePackageGroups, packageSlotOptionImagePaths,
  prunePackageSelections, selectedPackageComponents } from "../../../lib/package-components";
import { uiButton, uiOption } from "../../../lib/ui-classes";
import { trapFocusIndex } from "../../../lib/focus-trap";
import { matchingVariantId, buildPizzaLine, isPizzaProduct, mirrorPizzaShared, normalizePizzaChoices, pizzaDraftFromLine, pizzaDraftUnitMinor, pizzaHalfSetup, pizzaOrdinarySummary, pizzaIngredientGroupIds, pizzaSharedOptions, type PizzaBuildResult, type PizzaDraft, type PizzaLineV2 } from "../../../lib/pizza-capture";
import { OptionSearch } from "./option-search";
import { PizzaSection } from "./pizza-section";
import { GroupBowlIcon, LayersIcon, NoteField, OptionThumb, packageTile, quotaCard, selectionHint, SheetFooter, SheetFrame, sheetAddButton, sheetIconButton } from "./sheet-parts";

const button = uiButton("secondary", "min-w-11");
const bigButton = uiButton("secondary", "min-w-11 text-base");
/** Full-width option row; the selected state is a complete variant (white on accent), never layered over surface. */
const optionButton = (selected: boolean, extra = "") => uiOption(selected, `flex w-full items-center justify-between gap-2 px-3 text-left${extra === "" ? "" : ` ${extra}`}`);
const optionChip = (selected: boolean, extra = "") => uiOption(selected, `flex items-center justify-between gap-2 px-3 text-left${extra === "" ? "" : ` ${extra}`}`);
const optionCard = (selected: boolean, inactive: boolean) => `grid gap-2 rounded-lg border p-2 text-sm ${selected ? "border-accent bg-accent text-white" : "border-border bg-surface text-text"}${inactive ? " opacity-50" : ""}`;
const packageProgress = (complete: boolean) => complete ? "h-1.5 flex-1 rounded-full bg-success" : "h-1.5 flex-1 rounded-full bg-border";

interface ProductSheetProps {
  readonly product: MenuProductV1;
  readonly scope?: BranchScope;
  readonly catalogVersion?: string | null;
  readonly quoteLine?: (input: CaptureLineQuoteRequest) => Promise<CaptureRequestResult<CaptureLineQuoteResultV1>>;
  /** Pizza V2: every product and group of the catalog (the second half is another product). */
  readonly catalogProducts?: readonly MenuProductV1[] | undefined;
  readonly catalogGroups?: readonly MenuModifierGroupV1[] | undefined;
  readonly groups: readonly MenuModifierGroupV1[];
  readonly currency: string;
  readonly busy: boolean;
  readonly showNote?: boolean;
  readonly showVariants?: boolean;
  readonly busyLabel?: string;
  readonly addLabel?: string;
  readonly lockSelection?: boolean;
  readonly closeDisabled?: boolean;
  /** `undefined` while nothing was just confirmed; `null` once added if no matching server line
   * was found; a minor-unit amount taken directly from the server's `selectionProjection` line. */
  readonly confirmedTotalMinor?: number | null | undefined;
  readonly initialLine?: SelectionPlanLineDraft | undefined;
  readonly initialVariantId?: string | null;
  readonly error?: string | undefined;
  readonly onClose: () => void;
  readonly onAdd: (quantity: number, modifierGroups: readonly SelectionPlanModifierGroupDraft[], note: string | null, variantId: string | null, fraction: LineFractionV1 | null, pizza: PizzaLineV2 | null) => void;
}

/** A line quote request; `pizza` (V2) is exclusive with `fraction`. */
type CaptureLineQuoteRequest = CaptureLineQuoteRequestV1 & { readonly pizza?: PizzaLineV2 };

const MAX_NOTE_LENGTH = 200;

/** In-app "hoja" for choosing a product's modifier groups; never uses `window.prompt`. */
export function ProductSheet({ product: openedProduct, scope, catalogVersion, quoteLine, catalogProducts, catalogGroups, groups, currency, busy, busyLabel = "Calculando…", addLabel, lockSelection = false, closeDisabled = false, showNote = true, showVariants = false, confirmedTotalMinor, initialLine, initialVariantId, error, onClose, onAdd }: ProductSheetProps) {
  const supabaseUrl = useMenuImageBaseUrl();
  const confirmed = confirmedTotalMinor !== undefined;
  const [quantity, setQuantity] = useState(initialLine?.quantity ?? 1);
  const [pizzaDraft, setPizzaDraft] = useState<PizzaDraft>(() => pizzaDraftFromLine(initialLine?.pizza, openedProduct.productId));
  // A pizza is sold as the product of its half A, which may differ from the one that opened the sheet.
  const product = (isPizzaProduct(openedProduct) && pizzaDraft.a.productId !== openedProduct.productId
    ? catalogProducts?.find((candidate) => candidate.productId === pizzaDraft.a.productId) : undefined) ?? openedProduct;
  const activeVariants = showVariants ? (product.variants ?? []).filter((variant) => variant.active).sort((a, b) => a.displayOrder - b.displayOrder) : [];
  const [chosenVariantId, setVariantId] = useState<string | null>(() => {
    const wanted = initialVariantId ?? initialLine?.variantId ?? null;
    return activeVariants.some((variant) => variant.variantId === wanted) ? wanted : null;
  });
  // A single size is not a choice: it is selected without asking.
  const variantId = activeVariants.length === 1 ? activeVariants[0]?.variantId ?? null : chosenVariantId;
  const variantRequired = activeVariants.length > 0;
  const sizeMissing = variantRequired && !activeVariants.some((variant) => variant.variantId === variantId);
  const [selections, setSelections] = useState<Record<string, readonly string[]>>(() => {
    const initial = Object.fromEntries(
      (initialLine?.modifierGroups ?? []).map((group) => [group.groupId,
        expandModifierSelections(group.selections)]));
    // A required slot with a single product is the obvious pick: never force the operator to tap it.
    return product.package === undefined ? initial : autoSelectSingleChoiceGroups(groups, initial);
  });
  const [quotaSubmitWarning, setQuotaSubmitWarning] = useState(false);
  // Every blocked attempt moves focus to the warning again, also the second and later ones.
  const [quotaAttempt, setQuotaAttempt] = useState<{ readonly count: number; readonly groupId: string } | null>(null);
  const quotaAlertRef = useRef<HTMLParagraphElement>(null);
  const [note, setNote] = useState(initialLine?.note ?? "");
  const [splitChosen, setSplitChosen] = useState(initialLine?.fraction !== undefined);
  const [halves, setHalves] = useState<HalvesDraft>(() => halvesDraftFromFraction(initialLine?.fraction));
  const pizzaActive = isPizzaProduct(product) && catalogGroups !== undefined;
  const closeRef = useRef<HTMLButtonElement>(null);
  const [serverEstimate, setServerEstimate] = useState<{ readonly key: string; readonly value: CaptureLineQuoteResultV1 } | null>(null);
  const [catalogConflictKey, setCatalogConflictKey] = useState<string | null>(null);
  const [quoteRejection, setQuoteRejection] = useState<{ readonly key: string; readonly message: string } | null>(null);
  const [failedPhotoUrl, setFailedPhotoUrl] = useState<string | null>(null);
  const photoUrl = menuImagePublicUrl(supabaseUrl, product.imagePath);
  const assignedGroups = groupsForProduct(product, product === openedProduct ? groups : catalogGroups ?? groups);
  const freeGroupQuotas = useMemo(() => freeGroupQuantityMap(product), [product]);

  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    return () => { opener?.focus(); };
  }, []);
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape") { event.preventDefault(); if (!closeDisabled) onClose(); return; }
      if (event.key !== "Tab" || dialogRef.current === null) return;
      const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, [tabindex]")]
        .filter((element) => !element.hasAttribute("disabled") && element.tabIndex >= 0 && element.getClientRects().length > 0);
      const target = trapFocusIndex(focusable.length, focusable.indexOf(document.activeElement as HTMLElement), event.shiftKey);
      if (target !== null) { event.preventDefault(); focusable[target]?.focus(); }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, closeDisabled]);
  // Touch scrolling must stay inside the sheet; desktop keeps its page scroll untouched.
  useEffect(() => {
    if (!window.matchMedia("(max-width: 639px)").matches) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, []);

  useEffect(() => {
    if (quotaAttempt === null) return;
    quotaAlertRef.current?.focus({ preventScroll: true });
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // `start`: centring a tall group would leave its title and warning above the visible area.
    dialogRef.current?.querySelector(`[data-quota-group="${quotaAttempt.groupId}"]`)
      ?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  }, [quotaAttempt]);

  function changeOption(group: MenuModifierGroupV1, optionId: string, maximumQuantity: number | null, delta: -1 | 1): void {
    if (delta === 1) setQuotaSubmitWarning(false);
    setSelections((current) => {
      const chosen = current[group.groupId] ?? [];
      if (group.maximumQuantity === 1 && delta === 1) {
        return { ...current, [group.groupId]: chosen.includes(optionId) ? [] : [optionId] };
      }
      const next = toggleOrStepOption(chosen, optionId, delta, maximumQuantity);
      return (group.maximumQuantity !== 0 && next.length > group.maximumQuantity) || next === chosen ? current : { ...current, [group.groupId]: next };
    });
  }

  function chooseVariant(nextId: string): void {
    const previous = effectiveHalvesSetup(product, activeVariants.find((variant) => variant.variantId === variantId));
    const next = effectiveHalvesSetup(product, activeVariants.find((variant) => variant.variantId === nextId));
    // Flavors and extras belong to a size's own groups: another setup invalidates the picks.
    if (previous?.flavorGroupId !== next?.flavorGroupId || previous?.extraGroupId !== next?.extraGroupId) setHalves(halvesDraftFromFraction(undefined));
    setVariantId(nextId);
  }

  const selectedVariant = activeVariants.find((variant) => variant.variantId === variantId);
  // The product's own setup (also without sizes); a size's legacy setup only while the product has none.
  const fractionSetup = pizzaActive ? undefined : effectiveHalvesSetup(product, selectedVariant);
  const pizzaOtherProducts = useMemo(() => (catalogProducts ?? []).filter((candidate) => candidate.active && isPizzaProduct(candidate)), [catalogProducts]);
  const pizzaProducts = new Map([...(catalogProducts ?? []), openedProduct].map((entry) => [entry.productId, entry] as const));
  // Crust, dressing… are picked once and travel on both halves.
  const sharedOffer = (productId: string | undefined) => {
    const half = productId === undefined ? undefined : pizzaProducts.get(productId);
    return half === undefined || catalogGroups === undefined ? []
      : pizzaSharedOptions(pizzaHalfSetup(half, catalogGroups), pizzaIngredientGroupIds([...pizzaProducts.values()], catalogGroups));
  };
  const choiceDraft = pizzaActive ? normalizePizzaChoices(pizzaDraft, pizzaProducts, catalogGroups ?? []) : pizzaDraft;
  const effectivePizzaDraft = pizzaActive ? mirrorPizzaShared(choiceDraft, sharedOffer(choiceDraft.a.productId), sharedOffer(choiceDraft.b?.productId)) : pizzaDraft;
  const pizzaBuild: PizzaBuildResult | null = pizzaActive
    ? buildPizzaLine(effectivePizzaDraft, { catalogGroups, productsById: pizzaProducts,
      sizeName: selectedVariant?.name ?? null, variantIdA: variantId })
    : null;
  const pizzaMissing = pizzaBuild !== null && !pizzaBuild.ok;
  const pizzaLine = pizzaBuild?.ok === true ? pizzaBuild.pizza : null;
  // The server prices the base groups plus the group offering each loose extra, the same groups it requires empty
  // in `modifierGroups`; the sheet must not list them twice.
  const pizzaOwnGroups = pizzaActive ? pizzaHalfSetup(product, catalogGroups ?? []) : undefined;
  const pizzaGroupIds = new Set<string>([
    ...(pizzaOwnGroups?.baseGroups.map(({ group }) => group.groupId) ?? []),
    ...(pizzaOwnGroups?.choiceGroups.map(({ group }) => group.groupId) ?? []),
    ...(pizzaOwnGroups?.extraOptions.map(({ group }) => group.groupId) ?? []),
  ]);
  const basePriceMinor = selectedVariant?.unitPriceMinor ?? product.unitPriceMinor;
  const halvesActive = fractionSetup !== undefined && splitChosen;
  const flavorGroup = assignedGroups.find((group) => group.groupId === fractionSetup?.flavorGroupId);
  const extraGroup = assignedGroups.find((group) => group.groupId === fractionSetup?.extraGroupId);
  const excludableIngredients = useMemo(() => {
    if (!fractionSetup) return [];
    const lockedSet = new Set(fractionSetup.lockedIngredientOptionIds ?? []);
    return (extraGroup?.options ?? [])
      .filter((option) => option.active && !lockedSet.has(option.optionId))
      .map((option) => ({ id: option.optionId, name: option.name }));
  }, [fractionSetup, extraGroup]);
  // With halves the flavor and extra groups live in the two columns, not in the ordinary list.
  // The pizza V2 base and extra groups are handled by the pizza section; the server needs them empty in `modifierGroups`.
  const packageLayout = product.package !== undefined && !pizzaActive && !halvesActive;
  // Package lines also offer the groups configured on their selected component products (e.g. a Mini Pizza slot).
  const packageEntries = packageLayout
    ? effectivePackageGroups(product, catalogProducts ?? [], catalogGroups ?? groups, selections)
    : [];
  const listedGroups = packageLayout ? packageEntries.map((entry) => entry.group)
    : pizzaActive ? assignedGroups.filter((group) => !pizzaGroupIds.has(group.groupId))
      : halvesActive ? assignedGroups.filter((group) => group.groupId !== flavorGroup?.groupId && group.groupId !== extraGroup?.groupId) : assignedGroups;
  const listedQuotas = new Map<string, number>();
  for (const group of listedGroups) {
    if (packageLayout) {
      const entry = packageEntries.find((candidate) => candidate.group.groupId === group.groupId);
      listedQuotas.set(group.groupId, entry === undefined ? 0 : effectiveGroupQuota(entry));
    } else {
      const value = freeGroupQuotas.get(group.groupId) ?? 0;
      listedQuotas.set(group.groupId, value > 0 && group.options.some((option) => option.active && option.unitPriceMinor > 0) ? value : 0);
    }
  }
  const halvesValidation = validateHalvesDraft(halves);
  const lineFraction = halvesActive ? buildLineFraction(halves) : null;

  const groupDrafts: readonly SelectionPlanModifierGroupDraft[] = listedGroups.map((group) => ({
    groupId: group.groupId,
    selections: countModifierSelections(selections[group.groupId] ?? []),
  })).filter((group) => group.selections.length > 0);

  const validations = listedGroups.map((group) => ({
    group,
    validation: validateModifierSelection(group, countModifierSelections(selections[group.groupId] ?? [])),
  }));
  const allValid = validations.every((entry) => entry.validation.valid);
  // A pizza V2 is estimated apart, with its halves rule.
  const wholeEstimateMinor = pizzaActive ? null : packageLayout
    ? estimateSelectionWithQuotaMap(product, listedGroups, listedQuotas, selections, quantity, variantId)
    : estimateSelectionMinor(product, listedGroups, selections, quantity, variantId);
  const wholeUnitMinor = pizzaActive ? null : packageLayout
    ? estimateSelectionWithQuotaMap(product, listedGroups, listedQuotas, selections, 1, variantId)
    : estimateSelectionMinor(product, listedGroups, selections, 1, variantId);
  const halvesUnitMinor = halvesActive && wholeUnitMinor !== null
    ? estimateHalvesUnitMinor({ variantPriceMinor: basePriceMinor, flavorGroup, extraGroup, draft: halves,
      otherModifiersMinor: wholeUnitMinor - basePriceMinor })
    : null;
  // Live pizza total until the quote arrives. The server ignores free quotas on the ordinary groups of a pizza,
  // so with one of those chosen there is no safe estimate.
  const pizzaUnitMinor = pizzaActive ? pizzaDraftUnitMinor(effectivePizzaDraft,
    { catalogGroups, productsById: pizzaProducts, sizeName: selectedVariant?.name ?? null }) : null;
  const pizzaExtrasUnitMinor = !pizzaActive || listedGroups.some((group) => (listedQuotas.get(group.groupId) ?? 0) > 0
    && (selections[group.groupId]?.length ?? 0) > 0) ? null
    : estimateSelectionWithQuotaMap(product, listedGroups, new Map(), selections, 1, variantId);
  const pizzaEstimateMinor = pizzaUnitMinor === null || pizzaExtrasUnitMinor === null || sizeMissing
    ? null : (pizzaUnitMinor + pizzaExtrasUnitMinor - basePriceMinor) * quantity;
  const estimatedMinor = pizzaActive ? pizzaEstimateMinor : halvesActive ? (halvesUnitMinor === null ? null : halvesUnitMinor * quantity) : wholeEstimateMinor;
  const halvesMissing = halvesActive && !halvesValidation.valid;
  const quoteRequest: CaptureLineQuoteRequest | null = scope !== undefined && catalogVersion != null && quoteLine !== undefined && allValid && !sizeMissing && !halvesMissing
    && !pizzaMissing && (pizzaActive || estimatedMinor !== null) && quantity <= CAPTURE_SELECTION_LINE_MAX_QUANTITY
    ? { schemaVersion: 1, scope, catalogVersion, productId: product.productId, variantId,
      modifierGroups: groupDrafts, fraction: lineFraction, quantity, ...(pizzaLine === null ? {} : { pizza: pizzaLine }) }
    : null;
  const quoteKey = quoteRequest === null ? null : JSON.stringify(quoteRequest);
  const visibleEstimate = visibleLineEstimate(estimatedMinor, quoteKey, serverEstimate);

  useEffect(() => {
    if (quoteKey === null || quoteLine === undefined) return;
    let active = true;
    const timer = window.setTimeout(() => {
      const request = JSON.parse(quoteKey) as CaptureLineQuoteRequest;
      void quoteLine(request).then((result) => {
        if (!active) return;
        if (result.ok) {
          setServerEstimate({ key: quoteKey, value: result.value });
          setCatalogConflictKey(null);
        } else if (result.error === "conflict" && result.code === "catalog_version_mismatch") {
          setServerEstimate(null);
          setCatalogConflictKey(quoteKey);
        } else {
          const message = lineQuoteRejectionMessage(result.code);
          if (message !== undefined) setQuoteRejection({ key: quoteKey, message });
        }
      }).catch(() => { /* Local estimate stays visible when the server is unavailable. */ });
    }, 300);
    return () => { active = false; window.clearTimeout(timer); };
  }, [quoteKey, quoteLine]);

  const incompleteRequired = validations.filter(({ group, validation }) => group.minimumQuantity > 0 && !validation.valid).length;
  const packageLeftGroups = packageLayout ? listedGroups.filter((group) => {
    const entry = packageEntries.find((candidate) => candidate.group.groupId === group.groupId);
    return entry !== undefined && !entry.isSlotGroup
      && ((listedQuotas.get(group.groupId) ?? 0) > 0 || entry.componentProductIds.length > 0);
  }) : [];
  const packageLeftIds = new Set(packageLeftGroups.map((group) => group.groupId));
  const packageTopGroups = packageLayout
    ? packageLeftGroups.filter((group) => packageEntries.find((entry) => entry.group.groupId === group.groupId)?.componentProductIds.length === 0)
    : [];
  const isSingleRequiredChoice = (group: MenuModifierGroupV1): boolean => group.active
    && group.minimumQuantity === 1 && group.maximumQuantity === 1
    && group.options.filter((option) => option.active).length === 1;
  // Auto-selected single-product slots go first so the progress reads 1, 2, 3, 4 in order.
  const packageComponentGroups = packageLayout
    ? listedGroups.filter((group) => !packageLeftIds.has(group.groupId))
      .sort((left, right) => Number(isSingleRequiredChoice(right)) - Number(isSingleRequiredChoice(left)))
    : [];
  const packageQuotaEntries = packageLayout
    ? packageEntries.filter((entry) => !entry.isSlotGroup && effectiveGroupQuota(entry) > 0)
    : [];
  const missingQuotaEntries = packageQuotaEntries.filter((entry) => (selections[entry.group.groupId]?.length ?? 0) === 0);
  const quotaWarningVisible = quotaSubmitWarning && missingQuotaEntries.length > 0;
  const quotaWarningText = "Agrega al menos 1 ingrediente gratis para continuar.";
  const missingQuotaNames = missingQuotaEntries.map((entry) => {
    const component = (catalogProducts ?? []).find((candidate) => candidate.productId === entry.componentProductIds[0]);
    return `${entry.group.name || "Opciones"}${component === undefined ? "" : ` (${component.name})`}`;
  });
  const selectedComponents = packageLayout
    ? selectedPackageComponents(product, catalogProducts ?? [], catalogGroups ?? groups, selections)
    : [];
  const slotOptionImages = packageLayout
    ? packageSlotOptionImagePaths(product, catalogProducts ?? [], catalogGroups ?? groups)
    : new Map<string, string | null>();
  const packageComponentSections = selectedComponents.flatMap((component) => {
    const entries = packageEntries.filter((entry) => entry.componentProductIds[0] === component.product.productId);
    return entries.length === 0 ? [] : [{ component, entries }];
  });
  const packageTwoColumn = packageLayout;
  const packageSubmitLabel = busy ? busyLabel : confirmed ? (confirmedTotalMinor === null ? "Agregado" : `Agregado · ${formatMinorUnits(confirmedTotalMinor, currency)}`)
    : sizeMissing ? "Elige un tamaño" : pizzaBuild !== null && !pizzaBuild.ok ? pizzaBuild.message : halvesMissing ? (halvesValidation.message ?? "Elige los dos sabores")
      : !allValid ? (incompleteRequired > 1 ? `Completa ${incompleteRequired} grupos obligatorios` : incompleteRequired === 1 ? "Completa 1 grupo obligatorio" : "Completa lo obligatorio")
        : addLabel ?? (initialLine ? "Guardar cambios" : "Agregar");

  function toggleGroupOption(group: MenuModifierGroupV1, option: MenuModifierOptionV1): void {
    setSelections((current) => {
      let next: Record<string, readonly string[]>;
      if (group.maximumQuantity === 1) {
        const chosen = current[group.groupId] ?? [];
        next = { ...current, [group.groupId]: chosen.includes(option.optionId) ? [] : [option.optionId] };
      } else {
        const chosen = current[group.groupId] ?? [];
        const selectedCount = chosen.filter((id) => id === option.optionId).length;
        if (selectedCount > 0) next = { ...current, [group.groupId]: chosen.filter((id) => id !== option.optionId) };
        else if (group.maximumQuantity !== 0 && chosen.length >= group.maximumQuantity) return current;
        else if (option.maximumQuantity !== null && selectedCount >= option.maximumQuantity) return current;
        else next = { ...current, [group.groupId]: [...chosen, option.optionId] };
      }
      // Switching/unselecting a package component drops the previous component's own modifiers.
      return product.package === undefined
        ? next
        : { ...prunePackageSelections(product, catalogProducts ?? [], catalogGroups ?? groups, next) };
    });
  }

  /** A new flavor on half A is another product: the same size is one of its own variants. */
  function changePizza(next: PizzaDraft): void {
    const nextProduct = next.a.productId === product.productId ? undefined : pizzaProducts.get(next.a.productId);
    if (nextProduct !== undefined) setVariantId(matchingVariantId(nextProduct, selectedVariant?.name ?? null) ?? null);
    setPizzaDraft(next);
  }

  const locked = busy || confirmed || lockSelection;
  const noteField = showNote && <NoteField value={note} maxLength={MAX_NOTE_LENGTH} disabled={locked} onChange={setNote} />;
  const sheetFooter = <>
    {quotaWarningVisible && <p key={quotaAttempt?.count} ref={quotaAlertRef} role="alert" tabIndex={-1}
      className="mx-4 mb-2 rounded-lg border border-error/50 bg-error-bg px-3 py-2 text-sm font-semibold text-error focus-visible:outline-2 focus-visible:outline-accent sm:mx-6">
      {quotaWarningText} Falta: {missingQuotaNames.join(", ")}.
    </p>}
    {quoteRejection !== null && quoteRejection.key === quoteKey && <p role="alert" className="mx-4 mb-2 rounded-lg bg-error-bg p-3 text-sm sm:mx-6">{quoteRejection.message}</p>}
    {error && <p role="alert" className="mx-4 mb-2 rounded-lg bg-error-bg p-3 text-sm sm:mx-6">{error}</p>}
    {confirmed && <p role="status" aria-live="polite" className="mx-4 mb-2 rounded-lg bg-success-bg px-3 py-2 text-sm font-semibold text-text sm:mx-6">
      {confirmedTotalMinor === null ? (initialLine ? "Guardado" : "Agregado") : `${initialLine ? "Guardado" : "Agregado"} · ${formatMinorUnits(confirmedTotalMinor, currency)}`}
    </p>}
    <SheetFooter quantity={quantity} quantityDisabled={locked} onQuantity={setQuantity} currency={currency}
      totalMinor={visibleEstimate.minor} taxMinor={visibleEstimate.taxMinor}
      catalogConflict={quoteKey !== null && catalogConflictKey === quoteKey}
      submitDisabled={busy || confirmed || !allValid || sizeMissing || halvesMissing || pizzaMissing} submitLabel={packageSubmitLabel}
      onSubmit={() => {
        if (packageLayout && missingQuotaEntries.length > 0) {
          setQuotaSubmitWarning(true);
          const missing = missingQuotaEntries[0];
          if (missing !== undefined) {
            setQuotaAttempt((current) => ({ count: (current?.count ?? 0) + 1, groupId: missing.group.groupId }));
          }
          return;
        }
        onAdd(quantity, groupDrafts, note.trim().length === 0 ? null : note.trim(), variantId, lineFraction, pizzaLine);
      }} />
  </>;
  // A size picker only when there is a real choice.
  const sizePicker = activeVariants.length > 1 && <fieldset className="flex flex-wrap items-center gap-2">
    <legend className="sr-only">Tamaño · obligatorio</legend>
    <span aria-hidden="true" className="text-sm font-semibold">Tamaño</span>
    {activeVariants.map((variant) => <button key={variant.variantId} type="button"
      disabled={locked} aria-pressed={variantId === variant.variantId}
      className={optionChip(variantId === variant.variantId, "min-w-0")}
      onClick={() => chooseVariant(variant.variantId)}>
      <span className="min-w-0 break-words">{variant.name}</span><span className="shrink-0">{formatMinorUnits(variant.unitPriceMinor, currency)}</span>
    </button>)}
  </fieldset>;

  if (pizzaActive && catalogGroups !== undefined) {
    return <SheetFrame name={product.name} photoUrl={photoUrl} dialogRef={dialogRef} closeRef={closeRef} closeDisabled={closeDisabled} onClose={onClose} footer={sheetFooter}>
      <PizzaSection catalogGroups={catalogGroups} currency={currency} disabled={locked}
        draft={effectivePizzaDraft} otherProducts={pizzaOtherProducts} product={product} quantity={quantity}
        serverQuote={serverEstimate !== null && serverEstimate.key === quoteKey ? serverEstimate.value : null}
        sizeName={selectedVariant?.name ?? null} sizeMissing={sizeMissing} sizePicker={sizePicker} onChange={changePizza}
        message={pizzaBuild !== null && !pizzaBuild.ok && !sizeMissing ? pizzaBuild.message : null} note={noteField}
        additionalChips={pizzaOrdinarySummary(listedGroups, selections).map(({ group, ...item }) => ({ ...item,
          key: `${group.groupId}:${item.optionId}`, kind: "extra" as const,
          onRemove: () => changeOption(group, item.optionId, null, -1) }))}
        additionalPanels={listedGroups.length > 0 && <div className="grid gap-4">
          {listedGroups.map((group) => <AdditionalGroup key={group.groupId} group={group}
            chosen={selections[group.groupId] ?? []} freeQuota={listedQuotas.get(group.groupId) ?? 0}
            currency={currency} supabaseUrl={supabaseUrl} disabled={locked} onStep={changeOption} />)}
        </div>} />
    </SheetFrame>;
  }

  if (packageTwoColumn) {
    return <SheetFrame name={product.name} photoUrl={photoUrl} dialogRef={dialogRef} closeRef={closeRef} closeDisabled={closeDisabled} onClose={onClose} footer={sheetFooter}>
          {sizePicker}
          <div className={`grid items-start gap-5 ${packageTopGroups.length > 0 || packageComponentSections.length > 0 ? "lg:grid-cols-[minmax(0,1.75fr)_minmax(21rem,1fr)]" : ""}`}>
            {(packageTopGroups.length > 0 || packageComponentSections.length > 0) && <div className="grid content-start gap-3">
              {packageTopGroups.map((group) => <QuotaGroupPanel key={group.groupId} group={group}
                chosen={selections[group.groupId] ?? []} freeQuota={listedQuotas.get(group.groupId) ?? 0}
                currency={currency} supabaseUrl={supabaseUrl} disabled={locked}
                warning={quotaWarningVisible && missingQuotaEntries.some((entry) => entry.group.groupId === group.groupId)
                  ? quotaWarningText : undefined}
                onStep={changeOption} />)}
              {packageComponentSections.map(({ component, entries }) => <section key={component.slot.slotId}
                className="grid gap-3" aria-label={`Opciones de ${component.product.name}`}>
                {entries.map((entry) => <QuotaGroupPanel key={entry.group.groupId} group={entry.group}
                  componentName={component.product.name}
                  chosen={selections[entry.group.groupId] ?? []} freeQuota={listedQuotas.get(entry.group.groupId) ?? 0}
                  currency={currency} supabaseUrl={supabaseUrl} disabled={locked}
                  warning={quotaWarningVisible && missingQuotaEntries.some((missing) => missing.group.groupId === entry.group.groupId)
                    ? quotaWarningText : undefined}
                  onStep={changeOption} />)}
              </section>)}
            </div>}
            <aside className="grid content-start gap-4">
              <PackageComponentsPanel groups={packageComponentGroups} selections={selections} currency={currency}
                supabaseUrl={supabaseUrl} slotOptionImages={slotOptionImages} disabled={locked} onToggle={toggleGroupOption}>
                {noteField}
              </PackageComponentsPanel>
            </aside>
          </div>
    </SheetFrame>;
  }


  return createPortal(<div ref={dialogRef} className="fixed inset-0 z-50 flex items-end justify-center bg-[oklch(10%_0.02_250_/_.45)] sm:items-center"
    role="dialog" aria-modal="true" aria-labelledby="product-sheet-title"
    onClick={(event) => { if (event.target === event.currentTarget && !closeDisabled) onClose(); }}>
    <div className={`flex max-h-[92dvh] w-full ${halvesActive ? "max-w-[96rem]" : "max-w-6xl"} flex-col rounded-t-2xl bg-surface shadow-xl sm:rounded-2xl`}>
      <header className="flex items-center gap-2 border-b border-border p-4">
        <h2 id="product-sheet-title" className="font-heading text-lg font-semibold">{product.name}</h2>
        <span className="grow" />
        <button ref={closeRef} type="button" className={button} aria-label="Cerrar (Esc)" disabled={closeDisabled} onClick={onClose}>✕</button>
      </header>
      <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto overscroll-contain p-4">
        {photoUrl !== null && failedPhotoUrl !== photoUrl
          ? <img src={photoUrl} alt="" loading="lazy" onError={() => setFailedPhotoUrl(photoUrl)} className="h-16 w-16 rounded-lg bg-bg/40 object-contain" />
          : <span aria-hidden="true" className="flex h-16 w-16 items-center justify-center rounded-lg bg-accent-soft text-2xl font-bold text-accent">{product.name.trim().charAt(0).toLocaleUpperCase("es-MX")}</span>}
        {activeVariants.length > 1 && <fieldset className="grid gap-2">
          <legend className="text-sm font-semibold">Tamaño · obligatorio</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {activeVariants.map((variant) => <button key={variant.variantId} type="button"
              disabled={busy || confirmed || lockSelection} aria-pressed={variantId === variant.variantId}
              className={optionButton(variantId === variant.variantId, "min-w-0")}
              onClick={() => chooseVariant(variant.variantId)}>
              <span className="min-w-0 break-words">{variant.name}</span><span className="shrink-0">{formatMinorUnits(variant.unitPriceMinor, currency)}</span>
            </button>)}
          </div>
        </fieldset>}
        {fractionSetup !== undefined && <fieldset className="grid gap-2">
          <legend className="text-sm font-semibold">¿Cómo la quieres?</legend>
          <div className="grid grid-cols-2 gap-2">
            {([["Entera", false], ["Mitad y mitad", true]] as const).map(([label, split]) => <button key={label} type="button"
              disabled={busy || confirmed || lockSelection} aria-pressed={splitChosen === split}
              className={optionButton(splitChosen === split, "justify-center")}
              onClick={() => setSplitChosen(split)}>{label}</button>)}
          </div>
        </fieldset>}
        {halvesActive && <div className="grid gap-3 sm:grid-cols-2" aria-label="Mitad y mitad">
          {(["half-a", "half-b"] as const).map((half) => <HalfColumn key={half} half={half} draft={half === "half-a" ? halves.a : halves.b}
            flavorGroup={flavorGroup} extraGroup={extraGroup} excludable={excludableIngredients}
            currency={currency} variantPriceMinor={basePriceMinor}
            otherHalfBuilt={(half === "half-a" ? halves.b : halves.a).built}
            disabled={busy || confirmed || lockSelection}
            onFlavor={(optionId) => setHalves((current) => pickHalfFlavor(current, half, optionId))}
            onBuilt={(built) => setHalves((current) => setHalfBuilt(current, half, built))}
            onEntry={(list, id, limit) => setHalves((current) => toggleHalfEntry(current, half, list, id, limit))} />)}
        </div>}
        {halvesActive && !halvesValidation.valid &&
          <p role="status" className="text-sm text-text-muted">{halvesValidation.message}</p>}
        {listedGroups.map((group) => {
          const displayedQuota = freeGroupQuotas.get(group.groupId) ?? 0;
          const quota = displayedQuota > 0 && group.options.some((option) => option.active && option.unitPriceMinor > 0)
            ? displayedQuota : 0;
          const groupChosen = selections[group.groupId] ?? [];
          const quotaAllocation = allocateGroupFreeQuota(group, groupChosen, displayedQuota);
          return <fieldset key={group.groupId} className="grid gap-2">
            <legend className="flex w-full items-center justify-between text-sm font-semibold">
              <span>{group.name}</span>
              <span className="text-xs font-normal text-text-muted">
                {group.minimumQuantity > 0 ? "obligatorio" : "opcional"} · {group.maximumQuantity === 0 ? "sin máximo" : `máx ${group.maximumQuantity}`}
                {quota > 0 ? ` · ${quota} gratis` : ""}
              </span>
            </legend>
            {quota > 0 && <p className="text-xs text-text-muted">
              {quota === 1
                ? "La primera opción elegida no cuesta; las adicionales cobran su precio."
                : `Las primeras ${quota} opciones elegidas no cuestan; las adicionales cobran su precio.`}
            </p>}
            <OptionSearch options={group.options} label={group.name || "Opciones"}>{(visible) => <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {visible.map((option) => {
                const chosen = groupChosen;
                const selectedCount = chosen.filter((id) => id === option.optionId).length;
                const freeUnits = quotaAllocation.freeUnitsByOption.get(option.optionId) ?? 0;
                const displayFree = displayedQuota > 0 && option.alwaysCharged !== true
                  && (!quotaAllocation.quotaExhausted || (selectedCount > 0 && freeUnits >= selectedCount));
                const priceText = displayedQuota > 0
                  ? (displayFree || option.unitPriceMinor === 0
                    ? formatMinorUnits(0, currency)
                    : `+${formatMinorUnits(option.unitPriceMinor, currency)}`)
                  : (option.unitPriceMinor > 0 ? `+${formatMinorUnits(option.unitPriceMinor, currency)}` : null);
                const repeatable = (group.maximumQuantity === 0 || group.maximumQuantity > 1) && (option.maximumQuantity === null || option.maximumQuantity > 1);
                const label = <><span className="flex min-w-0 items-center gap-2">
                    <OptionPhoto imagePath={option.imagePath} name={option.name} supabaseUrl={supabaseUrl} />
                    <span>{option.name}</span>
                  </span>
                  {priceText !== null && <span className={displayFree ? "text-xs font-normal text-success" : "text-xs font-normal"}>{priceText}</span>}</>;
                return repeatable ? <div key={option.optionId} className={optionCard(selectedCount > 0, !option.active)}>
                  <div className="flex min-h-11 flex-wrap items-center justify-between gap-1">{label}</div>
                  <div className="flex items-center justify-between gap-2">
                    <button type="button" className={button} aria-label={`Quitar una unidad de ${option.name}`}
                      disabled={!option.active || busy || confirmed || lockSelection || selectedCount === 0}
                      onClick={() => changeOption(group, option.optionId, option.maximumQuantity, -1)}>−</button>
                    <span className="min-w-6 text-center font-semibold" aria-label={`${selectedCount} unidades de ${option.name}`}>{selectedCount}</span>
                    <button type="button" className={button} aria-label={`Agregar una unidad de ${option.name}`}
                      disabled={!option.active || busy || confirmed || lockSelection || (group.maximumQuantity !== 0 && chosen.length >= group.maximumQuantity)
                        || (option.maximumQuantity !== null && selectedCount >= option.maximumQuantity)}
                      onClick={() => changeOption(group, option.optionId, option.maximumQuantity, 1)}>+</button>
                  </div>
                </div> : <button key={option.optionId} type="button"
                  disabled={!option.active || busy || confirmed || lockSelection || (group.maximumQuantity > 1 && selectedCount === 0 && chosen.length >= group.maximumQuantity)}
                  className={optionButton(selectedCount > 0, option.active ? "" : "opacity-50")}
                  aria-pressed={selectedCount > 0} onClick={() => changeOption(group, option.optionId, option.maximumQuantity, 1)}>
                  {label}
                </button>;
              })}
            </div>}</OptionSearch>
          </fieldset>;
        })}
        {showNote && <Field className="grid gap-1 text-sm font-semibold" hint="Indicación extra para este producto, por ejemplo término de cocción o sin picante. Aparece en la comanda." label="Nota para cocina">{(id) => <>
          <textarea id={id} className="min-h-11 rounded-lg border border-border bg-surface px-3 py-2 text-sm font-normal focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
            rows={2} maxLength={MAX_NOTE_LENGTH} disabled={busy || confirmed || lockSelection} placeholder="Ej. sin cebolla, bien cocida"
            value={note} onChange={(event) => setNote(event.target.value.slice(0, MAX_NOTE_LENGTH))} />
          <span className="text-xs font-normal text-text-muted">{note.length}/{MAX_NOTE_LENGTH}</span></>}</Field>}
      </div>
      <div className="px-4 py-2" role="status">
        <p className="text-sm font-semibold">{visibleEstimate.label}: {visibleEstimate.minor === null ? "se confirma al agregar" : formatMinorUnits(visibleEstimate.minor, currency)}</p>
        {visibleEstimate.taxMinor !== null && visibleEstimate.taxMinor > 0 &&
          <p className="text-xs text-text-muted">Incluye IVA {formatMinorUnits(visibleEstimate.taxMinor, currency)}</p>}
        {quoteKey !== null && catalogConflictKey === quoteKey && <p className="text-xs text-error">El menú cambió, recarga.</p>}
      </div>
      {error && <p role="alert" className="mx-4 rounded-lg bg-error-bg p-3 text-sm">{error}</p>}
      {confirmed && <p role="status" aria-live="polite" className="mx-4 rounded-lg bg-success-bg px-3 py-2 text-sm font-semibold text-text">
        {confirmedTotalMinor === null ? (initialLine ? "Guardado" : "Agregado") : `${initialLine ? "Guardado" : "Agregado"} · ${formatMinorUnits(confirmedTotalMinor, currency)}`}
      </p>}
      <footer className="flex flex-wrap items-center gap-3 border-t border-border px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:pb-3">
        <div className="flex items-center gap-2">
          <button type="button" className={bigButton} aria-label="Menos" disabled={busy || confirmed || lockSelection || quantity <= 1}
            onClick={() => setQuantity((current) => Math.max(1, current - 1))}>−</button>
          <span className="min-w-9 text-center text-lg font-bold">{quantity}</span>
          <button type="button" className={bigButton} aria-label="Más" disabled={busy || confirmed || lockSelection || quantity >= CAPTURE_SELECTION_LINE_MAX_QUANTITY}
            onClick={() => setQuantity((current) => Math.min(CAPTURE_SELECTION_LINE_MAX_QUANTITY, current + 1))}>+</button>
        </div>
        <span className="grow" />
        <button type="button" className="min-h-11 min-w-11 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white hover:opacity-90 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50" disabled={busy || confirmed || !allValid || sizeMissing || halvesMissing}
          onClick={() => onAdd(quantity, groupDrafts, note.trim().length === 0 ? null : note.trim(), variantId, lineFraction, pizzaLine)}>
          {busy ? busyLabel : confirmed ? (confirmedTotalMinor === null ? "Agregado" : `Agregado · ${formatMinorUnits(confirmedTotalMinor, currency)}`)
            : sizeMissing ? "Elige un tamaño" : halvesMissing ? (halvesValidation.message ?? "Elige los dos sabores") : !allValid ? "Completa lo obligatorio" : addLabel ?? (initialLine ? "Guardar cambios" : "Agregar")}
        </button>
      </footer>
    </div>
  </div>, document.body);
}

function isGroupSelectionComplete(group: MenuModifierGroupV1, chosen: readonly string[]): boolean {
  return chosen.length > 0 && validateModifierSelection(group, countModifierSelections(chosen)).valid;
}

function QuotaGroupPanel({ group, chosen, freeQuota, currency, supabaseUrl, disabled, onStep, warning, componentName }: {
  readonly group: MenuModifierGroupV1;
  readonly chosen: readonly string[];
  readonly freeQuota: number;
  readonly currency: string;
  readonly supabaseUrl: string;
  readonly disabled: boolean;
  readonly warning?: string | undefined;
  readonly componentName?: string | undefined;
  readonly onStep: (group: MenuModifierGroupV1, optionId: string, maximumQuantity: number | null, delta: -1 | 1) => void;
}) {
  const quota = freeQuota > 0 && group.options.some((option) => option.active && option.unitPriceMinor > 0) ? freeQuota : 0;
  const allocation = allocateGroupFreeQuota(group, chosen, freeQuota);
  const subtitle = quota > 0
    ? `${quota} ${quota === 1 ? "incluido" : "incluidos"} · Los adicionales tienen costo`
    : group.minimumQuantity > 0
      ? `${group.minimumQuantity === 1 ? "Elige 1" : `Elige al menos ${group.minimumQuantity}`}`
      : "Opcional";
  const activeOptionCount = group.options.filter((option) => option.active).length;
  const countText = chosen.length === 0 ? `${activeOptionCount} opciones` : `${chosen.length} de ${activeOptionCount} opciones`;
  return <section data-quota-group={group.groupId} className="grid gap-2 rounded-2xl border border-border bg-surface p-2.5" aria-label={group.name}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent"><GroupBowlIcon /></span>
        <h3 className="font-heading text-xl font-bold leading-tight text-text">{group.name || "Opciones"}</h3>
        {componentName !== undefined && <span className="rounded-full border border-accent/30 bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">{componentName}</span>}
        <p className="text-xs text-text-muted">{subtitle}</p>
      </div>
      <span className="shrink-0 rounded-full bg-accent-soft px-2.5 py-1 text-xs font-bold text-accent">{countText}</span>
    </div>
    {warning !== undefined && <p className="rounded-lg border border-error/50 bg-error-bg px-3 py-2 text-sm font-semibold text-error">{warning}</p>}
    <OptionSearch options={group.options} label={group.name || "Opciones"}>{(visible) => <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 xl:grid-cols-4">
      {visible.map((option) => {
        const selectedCount = chosen.filter((id) => id === option.optionId).length;
        const freeUnits = allocation.freeUnitsByOption.get(option.optionId) ?? 0;
        const quotaOpen = quota > 0 && !allocation.quotaExhausted;
        const selectedFree = selectedCount > 0 && freeUnits > 0;
        const paidUnits = Math.max(0, selectedCount - freeUnits);
        const repeatable = (group.maximumQuantity === 0 || group.maximumQuantity > 1) && (option.maximumQuantity === null || option.maximumQuantity > 1);
        const addDisabled = !option.active || disabled || (group.maximumQuantity !== 0 && chosen.length >= group.maximumQuantity)
          || (option.maximumQuantity !== null && selectedCount >= option.maximumQuantity);
        const content = <>
          <div className="flex min-w-0 items-start gap-2">
            <OptionThumb imagePath={option.imagePath} name={option.name} supabaseUrl={supabaseUrl} variant="card" />
            <div className="min-w-0">
              <span className="block break-words text-[13px] font-semibold leading-snug text-text">{option.name}</span>
              {option.unitPriceMinor === 0
                ? <span className="mt-0.5 block text-xs font-semibold text-success">Incluido</span>
                : quota > 0 && selectedFree
                  ? <>
                    <span className="mt-0.5 block text-xs font-semibold text-success">Incluido</span>
                    {paidUnits > 0 && <span className="block text-xs text-text-muted">+{formatMinorUnits(option.unitPriceMinor, currency)} extra</span>}
                  </>
                  : quota > 0 && quotaOpen && selectedCount === 0 && option.alwaysCharged !== true
                    ? <span className="mt-0.5 block text-xs text-text-muted">{formatMinorUnits(0, currency)}</span>
                    : <span className="mt-0.5 block text-xs text-text-muted">+{formatMinorUnits(option.unitPriceMinor, currency)}</span>}
            </div>
          </div>
        </>;
        if (!repeatable) {
          return <button key={option.optionId} type="button" disabled={!option.active || disabled}
            aria-pressed={selectedCount > 0} className={quotaCard(selectedCount > 0, !option.active)}
            onClick={() => onStep(group, option.optionId, option.maximumQuantity, 1)}>{content}</button>;
        }
        return <div key={option.optionId} className={quotaCard(selectedCount > 0, !option.active)}>
          {content}
          {selectedCount > 0
            ? <div className="flex items-center justify-between gap-1.5">
              <button type="button" className={sheetIconButton} aria-label={`Quitar una unidad de ${option.name}`}
                disabled={!option.active || disabled || selectedCount === 0}
                onClick={() => onStep(group, option.optionId, option.maximumQuantity, -1)}>−</button>
              <span className="min-w-7 text-center text-lg font-bold text-text" aria-label={`${selectedCount} unidades de ${option.name}`}>{selectedCount}</span>
              <button type="button" className={sheetIconButton} aria-label={`Agregar una unidad de ${option.name}`}
                disabled={addDisabled}
                onClick={() => onStep(group, option.optionId, option.maximumQuantity, 1)}>+</button>
            </div>
            : <div className="flex justify-end">
              <button type="button" className={sheetAddButton} aria-label={`Agregar una unidad de ${option.name}`}
                disabled={addDisabled}
                onClick={() => onStep(group, option.optionId, option.maximumQuantity, 1)}>+</button>
            </div>}
        </div>;
      })}
    </div>}</OptionSearch>
  </section>;
}

function PackageComponentsPanel({ groups, selections, currency, supabaseUrl, slotOptionImages, disabled, onToggle, children }: {
  readonly groups: readonly MenuModifierGroupV1[];
  readonly selections: Readonly<Record<string, readonly string[]>>;
  readonly currency: string;
  readonly supabaseUrl: string;
  readonly slotOptionImages: ReadonlyMap<string, string | null>;
  readonly disabled: boolean;
  readonly onToggle: (group: MenuModifierGroupV1, option: MenuModifierOptionV1) => void;
  readonly children?: ReactNode;
}) {
  const required = groups.filter((group) => group.minimumQuantity > 0);
  const progressGroups = required.length > 0 ? required : groups;
  const completed = progressGroups.filter((group) => isGroupSelectionComplete(group, selections[group.groupId] ?? [])).length;
  return <section className="grid content-start gap-4 rounded-2xl border border-border bg-surface p-4 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent"><LayersIcon /></span>
        <h3 className="font-heading text-lg font-bold leading-tight text-text">Componentes del paquete</h3>
      </div>
      <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${completed > 0 ? "bg-success-bg text-success" : "bg-accent-soft text-accent"}`}>{completed} de {progressGroups.length} completos</span>
    </div>
    <div className="flex gap-1.5" aria-hidden="true">
      {progressGroups.map((group) => <span key={group.groupId} className={packageProgress(isGroupSelectionComplete(group, selections[group.groupId] ?? []))} />)}
    </div>
    <div className="grid gap-4">
      {groups.map((group, index) => {
        const chosen = selections[group.groupId] ?? [];
        const activeCount = group.options.filter((option) => option.active).length;
        return <div key={group.groupId} className={index === 0 ? "grid gap-2" : "grid gap-2 border-t border-border pt-4"}>
          <div className="flex items-center justify-between gap-2">
            <p className="flex min-w-0 items-center gap-2 text-xs font-semibold text-text">
              <LayersIcon className="size-4 shrink-0 text-accent" />
              <span className="min-w-0 break-words">{group.name || "Opciones"} <span className="font-normal text-text-muted">· {selectionHint(group)}</span></span>
            </p>
          </div>
          <OptionSearch options={group.options} label={group.name || "Opciones"}>{(visible) => <div className={activeCount === 1 ? "grid gap-2" : "grid gap-2 sm:grid-cols-2"}>
            {visible.map((option) => {
              const selected = chosen.includes(option.optionId);
              return <button key={option.optionId} type="button" aria-pressed={selected} disabled={disabled || !option.active}
                className={packageTile(selected, !option.active)} onClick={() => onToggle(group, option)}>
                <OptionThumb imagePath={slotOptionImages.get(`${group.groupId}:${option.optionId}`) ?? option.imagePath} name={option.name} supabaseUrl={supabaseUrl} variant="tile" />
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-[13px] font-semibold leading-tight text-text">{option.name}</span>
                  {option.unitPriceMinor > 0 && <span className="mt-0.5 block text-xs font-normal text-text-muted">+{formatMinorUnits(option.unitPriceMinor, currency)}</span>}
                </span>
              </button>;
            })}
          </div>}</OptionSearch>
        </div>;
      })}
    </div>
    {children}
  </section>;
}

/** An ordinary group of a pizza: tiles, with a stepper only when units can repeat. */
function AdditionalGroup({ group, chosen, freeQuota, currency, supabaseUrl, disabled, onStep }: {
  readonly group: MenuModifierGroupV1;
  readonly chosen: readonly string[];
  readonly freeQuota: number;
  readonly currency: string;
  readonly supabaseUrl: string;
  readonly disabled: boolean;
  readonly onStep: (group: MenuModifierGroupV1, optionId: string, maximumQuantity: number | null, delta: -1 | 1) => void;
}) {
  const allocation = allocateGroupFreeQuota(group, chosen, freeQuota);
  return <div data-quota-group={group.groupId} className="grid gap-2">
    <p className="text-xs font-semibold text-text">{group.name || "Opciones"} <span className="font-normal text-text-muted">· {selectionHint(group)}{freeQuota > 0 ? ` · ${freeQuota} incluidos` : ""}</span></p>
    <OptionSearch options={group.options} label={group.name || "Opciones"}>{(visible) => <div className="grid gap-2 sm:grid-cols-2">
      {visible.map((option) => {
        const count = chosen.filter((id) => id === option.optionId).length;
        const repeatable = (group.maximumQuantity === 0 || group.maximumQuantity > 1) && (option.maximumQuantity === null || option.maximumQuantity > 1);
        const full = group.maximumQuantity > 1 && chosen.length >= group.maximumQuantity;
        const addDisabled = disabled || !option.active || full || (option.maximumQuantity !== null && count >= option.maximumQuantity);
        return <div key={option.optionId} className="grid content-start gap-1">
          <button type="button" aria-pressed={count > 0} disabled={disabled || !option.active || (count === 0 && full)}
            className={packageTile(count > 0, !option.active)}
            onClick={() => onStep(group, option.optionId, option.maximumQuantity, repeatable && count > 0 ? -1 : 1)}>
            <OptionThumb imagePath={option.imagePath} name={option.name} supabaseUrl={supabaseUrl} variant="tile" />
            <span className="min-w-0 flex-1">
              <span className="block break-words text-[13px] font-semibold leading-tight text-text">{option.name}</span>
              {option.unitPriceMinor > 0 && <span className="mt-0.5 block text-xs font-normal text-text-muted">{
                (count > 0 && (allocation.freeUnitsByOption.get(option.optionId) ?? 0) >= count) ? "Incluido"
                  : count === 0 && freeQuota > 0 && !allocation.quotaExhausted && option.alwaysCharged !== true ? formatMinorUnits(0, currency)
                    : `+${formatMinorUnits(option.unitPriceMinor, currency)}`}</span>}
            </span>
          </button>
          {repeatable && count > 0 && <div className="flex items-center justify-end gap-2">
            <button type="button" className={sheetIconButton} aria-label={`Quitar una unidad de ${option.name}`} disabled={disabled}
              onClick={() => onStep(group, option.optionId, option.maximumQuantity, -1)}>−</button>
            <span className="min-w-7 text-center text-lg font-bold text-text" aria-label={`${count} unidades de ${option.name}`}>{count}</span>
            <button type="button" className={sheetIconButton} aria-label={`Agregar una unidad de ${option.name}`} disabled={addDisabled}
              onClick={() => onStep(group, option.optionId, option.maximumQuantity, 1)}>+</button>
          </div>}
        </div>;
      })}
    </div>}</OptionSearch>
  </div>;
}

interface HalfColumnProps {
  readonly half: LineFractionHalfV1;
  readonly draft: HalvesDraft["a"];
  readonly flavorGroup: MenuModifierGroupV1 | undefined;
  readonly extraGroup: MenuModifierGroupV1 | undefined;
  readonly excludable: readonly { readonly id: string; readonly name: string }[];
  readonly currency: string;
  readonly variantPriceMinor: number;
  readonly disabled: boolean;
  readonly otherHalfBuilt: boolean;
  readonly onBuilt: (built: boolean) => void;
  readonly onFlavor: (optionId: string) => void;
  readonly onEntry: (list: "extraOptionIds" | "excludedIngredientIds", id: string, limit?: number) => void;
}

/**
 * One half of a "mitad y mitad" line: a flavor, or "Armar con ingredientes" (ingredient group of the
 * product) for one half. Flavor halves then take optional extras and exclusions.
 */
function HalfColumn({ half, draft, flavorGroup, extraGroup, excludable, currency, variantPriceMinor, disabled, otherHalfBuilt, onBuilt, onFlavor, onEntry }: HalfColumnProps) {
  const title = halfLabel(half);
  const activeIngredients = (extraGroup?.options ?? []).filter((option) => option.active);
  const canBuild = extraGroup !== undefined && activeIngredients.length > 0;
  const limit = draft.built ? builtHalfIngredientLimit(extraGroup) : HALF_MAX_EXTRAS;
  return <section className="grid content-start gap-3 rounded-xl border border-border p-3" aria-label={title}>
    <h3 className="font-heading text-base font-semibold">{title}</h3>
    <fieldset className="grid gap-2">
      <legend className="text-sm font-semibold">Sabor</legend>
      {(flavorGroup?.options ?? []).filter((option) => option.active).map((option) => <button key={option.optionId} type="button"
        disabled={disabled} aria-pressed={draft.flavorOptionId === option.optionId}
        className={optionChip(draft.flavorOptionId === option.optionId, "text-base")}
        onClick={() => onFlavor(option.optionId)}>
        <span>{option.name}</span>
        <span className="text-xs font-normal">{formatMinorUnits(option.unitPriceMinor === 0 ? variantPriceMinor : option.unitPriceMinor, currency)}</span>
      </button>)}
      {canBuild && <button type="button" disabled={disabled || (otherHalfBuilt && !draft.built)} aria-pressed={draft.built}
        aria-describedby={otherHalfBuilt && !draft.built ? `${half}-built-note` : undefined}
        className={optionChip(draft.built, "text-base")} onClick={() => onBuilt(!draft.built)}>
        <span>Armar con ingredientes</span>
        <span className="text-xs font-normal">{formatMinorUnits(variantPriceMinor, currency)}</span>
      </button>}
      {canBuild && otherHalfBuilt && !draft.built &&
        <p id={`${half}-built-note`} className="text-xs text-text-muted">La otra mitad ya es armada; aquí elige un sabor.</p>}
    </fieldset>
    {draft.built && extraGroup !== undefined && <fieldset className="grid gap-2">
      <legend className="text-sm font-semibold">Ingredientes · hasta {limit} · media porción</legend>
      <OptionSearch options={activeIngredients} label={`Ingredientes de ${title}`}>{(visible) => visible.map((option) => {
        const chosen = draft.extraOptionIds.includes(option.optionId);
        return <button key={option.optionId} type="button" aria-pressed={chosen}
          disabled={disabled || (!chosen && draft.extraOptionIds.length >= limit)}
          className={optionChip(chosen)} onClick={() => onEntry("extraOptionIds", option.optionId, limit)}>
          <span>{option.name}</span>
          {option.unitPriceMinor > 0 && <span className="text-xs font-normal">+{formatMinorUnits(halfExtraPriceMinor(option.unitPriceMinor), currency)}</span>}
        </button>;
      })}</OptionSearch>
    </fieldset>}
    {!draft.built && extraGroup !== undefined && activeIngredients.length > 0 && <fieldset className="grid gap-2">
      <legend className="text-sm font-semibold">Extras · media porción</legend>
      <OptionSearch options={activeIngredients} label={`Extras de ${title}`}>{(visible) => visible.map((option) => {
        const chosen = draft.extraOptionIds.includes(option.optionId);
        return <button key={option.optionId} type="button" aria-pressed={chosen}
          disabled={disabled || (!chosen && draft.extraOptionIds.length >= HALF_MAX_EXTRAS)}
          className={optionChip(chosen)} onClick={() => onEntry("extraOptionIds", option.optionId)}>
          <span>{option.name}</span>
          {option.unitPriceMinor > 0 && <span className="text-xs font-normal">+{formatMinorUnits(halfExtraPriceMinor(option.unitPriceMinor), currency)}</span>}
        </button>;
      })}</OptionSearch>
    </fieldset>}
    {!draft.built && excludable.length > 0 && <fieldset className="grid gap-2">
      <legend className="text-sm font-semibold">Quitar ingredientes</legend>
      <OptionSearch options={excludable} label={`Quitar ingredientes de ${title}`}>{(visible) => <div className="flex flex-wrap gap-2">
        {visible.map((ingredient) => {
          const chosen = draft.excludedIngredientIds.includes(ingredient.id);
          return <button key={ingredient.id} type="button" aria-pressed={chosen} disabled={disabled}
            className={optionChip(chosen)} onClick={() => onEntry("excludedIngredientIds", ingredient.id)}>
            Sin {ingredient.name}
          </button>;
        })}
      </div>}</OptionSearch>
    </fieldset>}
  </section>;
}

function OptionPhoto({ imagePath, name, supabaseUrl }: { readonly imagePath: string | null; readonly name: string; readonly supabaseUrl: string }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const url = menuImagePublicUrl(supabaseUrl, imagePath);
  return url !== null && failedUrl !== url
    ? <img src={url} alt="" loading="lazy" onError={() => setFailedUrl(url)} className="h-11 w-11 shrink-0 rounded-lg bg-bg/40 object-contain" />
    : <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-surface font-bold text-accent">{name.trim().charAt(0).toLocaleUpperCase("es-MX")}</span>;
}
