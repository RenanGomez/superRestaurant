"use client";

import type { MenuModifierGroupV1, MenuModifierOptionV1, MenuProductV1 } from "@super-restaurant/shared-types";
import { useState, type ReactNode } from "react";
import { formatMinorUnits } from "../../../lib/branch-order-work-tray";
import { useMenuImageBaseUrl } from "../../../lib/menu-image-url-context";
import { changePizzaHalfA, defaultSecondHalfProduct, matchingVariantId, pickSecondHalf, splitPizzaDraft, switchPizzaHalfA, pizzaChoiceName, pizzaChoicePicks, togglePizzaChoice, pizzaHalfSetup, pizzaHalvesUnitMinor, pizzaOptionCharge, pizzaQuotaView, pizzaRecipeCharge,
  pizzaSharedMissingGroupIds, pizzaSharedOptions,
  pizzaHalfSummary, pizzaSharedSummary, stepPizzaOption, stepPizzaShared, togglePizzaRemoved, togglePizzaOption, togglePizzaOptionWithin, togglePizzaShared, type PizzaDraft, type PizzaHalfDraft, type PizzaOptionRole, type PizzaViewHalf } from "../../../lib/pizza-capture";
import { uiOption } from "../../../lib/ui-classes";
import { OptionSearch } from "./option-search";
import { PizzaAdditionals, type AdditionalGroupView } from "./pizza-additionals";
import { ChefHatIcon, PizzaHalvesIcon, PizzaWholeIcon } from "./pizza-icons";
import { PizzaReview, type PizzaPriceView, type PizzaReviewItem } from "./pizza-review";
import type { PizzaStep } from "./pizza-steps";
import { PizzaSummary, type PizzaSummaryBlock, type PizzaSummaryChip } from "./pizza-summary";
import { GroupBowlIcon, OptionThumb, PickBadge, pickCard, PickControls, pickStretch, selectionHint, type PickStepper } from "./sheet-parts";

const cardGrid = "grid grid-cols-2 gap-1.5 sm:grid-cols-3 xl:grid-cols-4";
const panel = "grid content-start gap-2 rounded-2xl border border-border bg-surface p-2.5";
// Wide screens: the panel fills the column, its heading and search stay and only the cards scroll.
const fillPanel = "grid content-start gap-2 rounded-2xl border border-border bg-surface p-2.5 lg:flex lg:min-h-0 lg:flex-col";
const fillGrid = "grid grid-cols-2 content-start gap-1.5 sm:grid-cols-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain lg:p-0.5 xl:grid-cols-4";
const searchRow = "lg:sticky lg:top-0 lg:z-20 lg:shrink-0 lg:bg-surface";
const recipeChipClass = (removed: boolean) => `inline-flex min-h-11 items-center gap-2 rounded-full border py-1 pl-1.5 pr-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 ${removed ? "border-dashed border-border bg-bg" : "border-accent bg-accent-soft"}`;

type Side = PizzaViewHalf;

function sizePriceMinor(product: MenuProductV1, sizeName: string | null): number {
  const variantId = matchingVariantId(product, sizeName);
  return product.variants?.find((variant) => variant.variantId === variantId)?.unitPriceMinor ?? product.unitPriceMinor;
}

/**
 * Pizza V2 of a product: whole, or two halves (each half its own pizza), one half at a time. It stays mounted across the
 * three steps so the half being edited is kept. Option labels only hint at the server rule; the line amount is never
 * computed here.
 */
export function PizzaSection({ step, catalogGroups, ingredientGroupIds, currency, disabled, draft, otherProducts, product, sizeName, sizeMissing, sizePicker, ordinaryGroups, ordinaryItems, note, price, onStep, onChange }: {
  readonly step: PizzaStep;
  readonly catalogGroups: readonly MenuModifierGroupV1[];
  /** Groups drawn as ingredients of a half; every other pizza group is for the whole pizza. */
  readonly ingredientGroupIds: ReadonlySet<string>;
  readonly currency: string;
  readonly disabled: boolean;
  readonly draft: PizzaDraft;
  /** Other pizza V2 products that may be the second half. */
  readonly otherProducts: readonly MenuProductV1[];
  readonly product: MenuProductV1;
  readonly sizeName: string | null;
  readonly sizeMissing: boolean;
  readonly sizePicker: ReactNode;
  /** Ordinary (non pizza) groups of the product. */
  readonly ordinaryGroups: readonly AdditionalGroupView[];
  /** What is chosen in those groups, for the review. */
  readonly ordinaryItems: readonly PizzaReviewItem[];
  readonly note: ReactNode;
  readonly price: PizzaPriceView;
  readonly onStep: (step: PizzaStep) => void;
  readonly onChange: (draft: PizzaDraft) => void;
}): ReactNode {
  const supabaseUrl = useMenuImageBaseUrl();
  const [tab, setTab] = useState<"a" | "b">("a");
  const [changingFlavor, setChangingFlavor] = useState(false);
  // The same product may fill both halves with different picks (the contract only ties half A to the line).
  const secondCandidates = otherProducts.filter((candidate) => matchingVariantId(candidate, sizeName) !== undefined)
    .sort((left, right) => Number(right.pizzaMode === "custom") - Number(left.pizzaMode === "custom"));
  const hidden = otherProducts.length - secondCandidates.length;
  const hiddenNotice = sizeMissing || hidden === 0 ? null : hidden === 1
    ? "1 pizza no aparece porque tiene un tamaño distinto." : `${hidden} pizzas no aparecen porque tienen tamaños distintos.`;
  const productB = draft.b === null ? undefined : otherProducts.find((candidate) => candidate.productId === draft.b?.productId);
  // Half B inherits what is added to half A.
  const inherit = { catalogGroups, sizeName, productsById: new Map([...otherProducts, product].map((entry) => [entry.productId, entry] as const)) };
  const side = (entry: MenuProductV1, picks: PizzaHalfDraft): Side => {
    const setup = pizzaHalfSetup(entry, catalogGroups);
    return { product: entry, setup, picks, basePriceMinor: sizePriceMinor(entry, sizeName),
      sharedOptionIds: new Set(pizzaSharedOptions(setup, ingredientGroupIds).map(({ option }) => option.optionId)) };
  };
  const sideA = side(product, draft.a);
  const sideB = draft.split && draft.b !== null && productB !== undefined ? side(productB, draft.b) : null;
  const activeTab = draft.split ? tab : "a";
  const own = activeTab === "a" ? sideA : sideB;
  const other = activeTab === "a" ? sideB : sideA;
  const quota = pizzaQuotaView([sideA, ...(sideB === null ? [] : [sideB])]);
  // Free picks left, per pizza (both halves together).
  const freeLeftByGroup = [...quota.groupQuotas].filter(([groupId, limit]) => limit > 0 && ingredientGroupIds.has(groupId))
    .map(([groupId, limit]) => [groupId, Math.max(0, limit - (quota.usedByGroup.get(groupId) ?? 0))] as const);
  const freeLeft = quota.perGroup
    ? freeLeftByGroup.length === 0 ? null : freeLeftByGroup.reduce((total, [, left]) => total + left, 0)
    : quota.quota > 0 ? Math.max(0, quota.quota - quota.used) : null;
  /** What adding an option raises the pizza by: with the quota used up, a tie would otherwise read as free. */
  const draftPrice = (value: PizzaDraft): number => {
    const first = { ...sideA, picks: value.a };
    return pizzaHalvesUnitMinor(!value.split ? [first, first]
      : sideB === null ? [first] : [first, { ...sideB, picks: value.b ?? sideB.picks }]);
  };
  const addedMinor = (next: PizzaDraft): number => Math.max(0, draftPrice(next) - draftPrice(draft));
  const freeText = (minor: number): string => minor === 0 ? "Gratis" : `+${formatMinorUnits(minor, currency)}`;
  const halfTitle = activeTab === "a" ? "Mitad A" : "Mitad B";
  const withOwn = (next: PizzaHalfDraft): PizzaDraft => activeTab === "a" ? { ...draft, a: next } : { ...draft, b: next };
  const change = (next: PizzaHalfDraft): void => onChange(activeTab === "a" ? changePizzaHalfA(draft, next, inherit) : withOwn(next));

  const ingredientChoices = own?.setup.choiceGroups.filter(({ group }) => ingredientGroupIds.has(group.groupId)) ?? [];
  const extraCards = own === null ? [] : groupExtras(own.setup.extraOptions.filter(({ group }) => ingredientGroupIds.has(group.groupId)));
  // Crusts, dressings… belong to the whole pizza: one list for both halves.
  const offerA = pizzaSharedOptions(sideA.setup, ingredientGroupIds);
  const offerB = sideB === null ? [] : pizzaSharedOptions(sideB.setup, ingredientGroupIds);
  const sharedGroups = groupExtras([...offerA, ...offerB].filter((entry, index, all) =>
    all.findIndex((other) => other.option.optionId === entry.option.optionId) === index));
  // Both halves carry them, but one half may be the only one offering an option.
  const sharedCount = (optionId: string): number => Math.max(...[draft.a, ...(sideB === null ? [] : [sideB.picks])]
    .map((picks) => [...picks.ingredientOptionIds, ...picks.extraOptionIds].filter((id) => id === optionId).length));
  const sharedMissing = pizzaSharedMissingGroupIds([sideA, ...(sideB === null ? [] : [sideB])], ingredientGroupIds);

  const toggle = (role: PizzaOptionRole, group: MenuModifierGroupV1 | null, options: readonly MenuModifierOptionV1[], optionId: string): void => {
    if (own === null) return;
    change(togglePizzaOptionWithin(own.picks, role, optionId, options.map((option) => option.optionId), group?.maximumQuantity ?? 0));
  };
  const optionView = (role: "ingredient" | "extra", group: MenuModifierGroupV1, options: readonly MenuModifierOptionV1[], option: MenuModifierOptionV1) => {
    const list = role === "ingredient" ? "ingredientOptionIds" : "extraOptionIds";
    const optionIds = options.map((entry) => entry.optionId);
    const count = own?.picks[list].filter((id) => id === option.optionId).length ?? 0;
    const selected = count > 0;
    const removed = own?.picks.removedIngredientOptionIds.includes(option.optionId) ?? false;
    const conflict = removed || (own?.picks[role === "ingredient" ? "extraOptionIds" : "ingredientOptionIds"].includes(option.optionId) ?? false);
    const full = group.maximumQuantity > 1 && (own?.picks[list].filter((id) => optionIds.includes(id)).length ?? 0) >= group.maximumQuantity;
    const repeatable = group.maximumQuantity !== 1 && option.maximumQuantity !== 1;
    const optionFull = option.maximumQuantity !== null && count >= option.maximumQuantity;
    const step = (delta: -1 | 1): void => {
      if (own !== null) change(stepPizzaOption(own.picks, list, option.optionId, delta, optionIds, group.maximumQuantity, option.maximumQuantity));
    };
    const charge = own === null ? null : pizzaOptionCharge({ own, other, ownIsSecond: activeTab === "b", split: draft.split, role, optionId: option.optionId });
    const zero = formatMinorUnits(0, currency);
    const index = draft.split && activeTab === "b" && sideB !== null ? 1 : 0;
    const chargedMinor = quota.pickCharges.get(`${index}:${option.optionId}`) ?? 0;
    let text: string;
    let included = true;
    if (removed) { text = "Quitado de la receta"; included = false; }
    else if (charge?.kind === "replacement") {
      const pay = selected ? chargedMinor : charge.payMinor;
      text = `Reemplazo · ${pay === 0 ? zero : `+${formatMinorUnits(pay, currency)}`}`;
    }
    else if (charge?.kind === "other-half") text = `Ya en la otra mitad · ${zero}`;
    else if (charge?.kind === "as-extra") text = `Se cobra como extra · ${zero}`;
    else if (option.unitPriceMinor === 0) text = "Incluido";
    else {
      const minor = selected || own === null ? chargedMinor : addedMinor(withOwn(stepPizzaOption(own.picks, list, option.optionId, 1, optionIds, 0)));
      text = selected && minor === 0 && (quota.pickCharges.get(`${1 - index}:${option.optionId}`) ?? 0) > 0 ? `Ya cobrado · ${zero}` : freeText(minor);
      included = minor === 0;
    }
    return { selected, text, included, count, repeatable,
      disabled: disabled || (!selected && (conflict || full)),
      addDisabled: disabled || conflict || full || optionFull,
      removeDisabled: disabled,
      onPress: () => { if (repeatable) step(1); else toggle(list, group, options, option.optionId); },
      onStep: step };
  };
  const partName = !draft.split ? "Pizza entera" : halfTitle;
  const cards = (role: "ingredient" | "extra", group: MenuModifierGroupV1, options: readonly MenuModifierOptionV1[], name: string, hint: ReactNode, action: ReactNode) =>
    <section key={`${activeTab}:${role}:${group.groupId}`} className={fill ? fillPanel : panel} aria-label={`${name} · ${partName}`}>
      <PanelHeading title={<>{name} · <span className="text-accent">{partName}</span></>} hint={hint} action={action} />
      {options.length === 0
        ? <p className="text-xs text-text-muted">Este grupo no tiene opciones disponibles.</p>
        : <OptionSearch options={options} label={group.name || name} searchClassName={searchRow}>{(visible) => <div className={fill ? fillGrid : cardGrid}>
          {visible.map((option) => {
            const view = optionView(role, group, options, option);
            return <IngredientCard key={option.optionId} name={option.name} imagePath={option.imagePath} supabaseUrl={supabaseUrl}
              selected={view.selected} disabled={view.disabled} text={view.text} included={view.included} onClick={view.onPress}
              stepper={view.selected && view.repeatable ? { count: view.count, addDisabled: view.addDisabled,
                removeDisabled: view.removeDisabled, onStep: view.onStep } : undefined} />;
          })}
        </div>}</OptionSearch>}
    </section>;

  /** A whole-pizza option is priced once, whether one half or both offer it. */
  const sharedView = (group: MenuModifierGroupV1, options: readonly MenuModifierOptionV1[], option: MenuModifierOptionV1) => {
    const ids = options.map((entry) => entry.optionId);
    const count = sharedCount(option.optionId);
    const selected = count > 0;
    const full = group.maximumQuantity > 1 && ids.reduce((total, id) => total + sharedCount(id), 0) >= group.maximumQuantity;
    const repeatable = group.maximumQuantity !== 1 && option.maximumQuantity !== 1;
    const optionFull = option.maximumQuantity !== null && count >= option.maximumQuantity;
    const charged = [0, 1].reduce((total, index) => total + (quota.pickCharges.get(`${index}:${option.optionId}`) ?? 0), 0);
    let text: string;
    if (option.unitPriceMinor === 0) text = "Incluido";
    else if (selected) text = freeText(charged);
    else {
      // With a single pick per group the new one replaces the old: compare against the group left empty.
      const empty = group.maximumQuantity !== 1 ? draft
        : ids.filter((id) => sharedCount(id) > 0).reduce((value, id) => togglePizzaShared(value, offerA, offerB, id), draft);
      text = freeText(Math.max(0, draftPrice(stepPizzaShared(empty, offerA, offerB, option.optionId, 1)) - draftPrice(empty)));
    }
    const step = (delta: -1 | 1): void => onChange(stepPizzaShared(draft, offerA, offerB, option.optionId, delta));
    return { option, selected, text, count, repeatable,
      disabled: disabled || (!selected && full),
      addDisabled: disabled || full || optionFull,
      removeDisabled: disabled,
      onPress: () => { if (!repeatable) onChange(togglePizzaShared(draft, offerA, offerB, option.optionId)); else if (!full && !optionFull) step(1); },
      onStep: step };
  };
  const additionalGroups = (): readonly AdditionalGroupView[] => [
    ...sharedGroups.map(({ group, options }) => ({ group, disabled, hint: selectionHint(group),
      notice: sharedMissing.has(group.groupId) ? `Falta elegir ${group.minimumQuantity} de ${group.name || "Extras"}.` : null,
      options: options.map((option) => sharedView(group, options, option)),
      onClear: () => onChange(options.filter((option) => sharedCount(option.optionId) > 0)
        .reduce((value, option) => togglePizzaShared(value, offerA, offerB, option.optionId), draft)) })),
    ...ordinaryGroups,
  ];

  /** One «elección» of the half: full-card buttons, selection shown by color and a thick border. */
  const choiceSections = (half: Side): ReactNode => {
    const { included, additional } = pizzaChoicePicks(half.setup, half.picks);
    return half.setup.recipeChoices.map((choice, index) => {
      const chosen = choice.options.filter(({ option }) => half.picks.ingredientOptionIds.includes(option.optionId)).length;
      const title = `${pizzaChoiceName(choice)} · elige ${choice.pick}`;
      return <section key={`${activeTab}:choice:${index}`} className={panel} aria-label={title}>
        <PanelHeading title={title} hint={choice.required ? "Obligatorio" : "Opcional"} />
        {choice.required && chosen < choice.pick && <p role="status" className="rounded-lg border border-error/50 bg-error-bg px-3 py-2 text-sm font-semibold text-error">
          Falta elegir {choice.pick - chosen}: {pizzaChoiceName(choice)}.
        </p>}
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {choice.options.map(({ option }) => {
            const selected = included.has(option.optionId) || additional.has(option.optionId);
            const price = `+${formatMinorUnits(option.unitPriceMinor, currency)}`;
            const next = (): PizzaHalfDraft => togglePizzaChoice(half.picks, option.optionId);
            // What the recipe charge is on this half: the base flavor already brings what it has.
            const charge = selected && draft.split
              ? pizzaRecipeCharge({ own: half, other, ownIsSecond: activeTab === "b", optionId: option.optionId }) : "included";
            let text: string;
            if (option.unitPriceMinor === 0) text = "Incluido";
            else if (included.has(option.optionId)) {
              text = charge === "included" ? "Incluido" : charge === "paid" ? price : formatMinorUnits(0, currency);
            } else if (additional.has(option.optionId)) {
              text = `Adicional ${charge === "brought-by-base" ? formatMinorUnits(0, currency) : price}`;
            } else {
              const added = addedMinor(activeTab === "a" ? { ...draft, a: next() } : { ...draft, b: next() });
              const amount = `+${formatMinorUnits(added, currency)}`;
              text = chosen >= choice.pick ? `Adicional ${amount}` : added === 0 ? "Incluido" : amount;
            }
            return <button key={option.optionId} type="button" aria-pressed={selected} disabled={disabled}
              className={recipeChoiceCard(selected)} onClick={() => change(next())}>
              <OptionThumb imagePath={option.imagePath} name={option.name} supabaseUrl={supabaseUrl} variant="card" />
              <span className="min-w-0 flex-1">
                <span className="block break-words text-base font-bold leading-snug text-text">{option.name}</span>
                <span className="mt-0.5 block text-sm font-semibold text-text-muted">{text}</span>
              </span>
            </button>;
          })}
        </div>
      </section>;
    });
  };

  const choosingFlavor = draft.split && (own === null || changingFlavor);
  const flavorCards = (fill: boolean) => <section className={fill ? fillPanel : panel} aria-label={`Sabor de la ${halfTitle.replace("M", "m")}`}>
    <PanelHeading title={`Sabor de la ${halfTitle.replace("M", "m")}`} hint="Elige 1" />
    {hiddenNotice !== null && <p className="text-xs text-text-muted">{hiddenNotice}</p>}
    <OptionSearch options={secondCandidates} label="Sabores" placeholder="Buscar especialidad" searchClassName={searchRow}>{(visible) => <div className={fill ? fillGrid : cardGrid}>
      {visible.map((candidate) => {
        const selected = (activeTab === "a" ? draft.a : draft.b)?.productId === candidate.productId;
        return <IngredientCard key={candidate.productId} name={candidate.name} imagePath={candidate.imagePath} supabaseUrl={supabaseUrl}
          selected={selected} disabled={disabled} text={formatMinorUnits(sizePriceMinor(candidate, sizeName), currency)} included={false}
          onClick={() => {
            setChangingFlavor(false);
            if (!selected) onChange((activeTab === "a" ? switchPizzaHalfA : pickSecondHalf)(draft, candidate.productId, inherit));
          }} />;
      })}
    </div>}</OptionSearch>
  </section>;

  // Sits in the title bar of the half's first panel: «Receta» on a specialty, the first ingredient panel otherwise.
  const flavorButton = draft.split && own !== null && !changingFlavor && secondCandidates.some((candidate) => candidate.productId !== own.product.productId)
    ? <button type="button" disabled={disabled} className={uiOption(false, "ml-auto inline-flex shrink-0 items-center gap-2 px-3")}
      onClick={() => setChangingFlavor(true)}><ChefHatIcon />{own.product.pizzaMode === "specialty" ? "Cambiar sabor" : "Elegir especialidad"}</button>
    : null;
  const hasRecipePanel = own !== null && own.product.pizzaMode === "specialty";
  const replacementsLeft = quota.replacementsLeft[activeTab === "a" ? 0 : 1] ?? [];
  const recipeChip = (option: MenuModifierOptionV1, half: Side) => {
    const removed = half.picks.removedIngredientOptionIds.includes(option.optionId);
    const charge = draft.split ? pizzaRecipeCharge({ own: half, other, ownIsSecond: activeTab === "b", optionId: option.optionId }) : "included";
    const text = removed ? "Quitado" : option.unitPriceMinor === 0 || charge === "included" ? "Incluido"
      : charge === "paid" ? `+${formatMinorUnits(option.unitPriceMinor, currency)}` : formatMinorUnits(0, currency);
    return <button key={option.optionId} type="button" aria-label={`Sin ${option.name}`} aria-pressed={removed} disabled={disabled}
      className={recipeChipClass(removed)} onClick={() => change(togglePizzaRemoved(half.picks, option.optionId))}>
      <OptionThumb imagePath={option.imagePath} name={option.name} supabaseUrl={supabaseUrl} variant="chip" />
      <span className={removed ? "text-[13px] font-semibold text-text-muted line-through" : "text-[13px] font-semibold text-text"}>{option.name}</span>
      <span className="text-xs text-text-muted">{text}</span>
    </button>;
  };

  const halfBlock = (key: "a" | "b", title: string, half: Side | null): PizzaSummaryBlock => {
    const onSelect = draft.split ? () => { setTab(key); setChangingFlavor(false); } : null;
    const active = activeTab === key;
    if (half === null) return { active, chips: [], key, onSelect, productName: null, title };
    const second = key === "b";
    const chips = pizzaHalfSummary({ own: half, other: second ? sideA : sideB, ownIsSecond: second, split: draft.split })
      .map(({ role, ...item }): PizzaSummaryChip => ({ ...item, key: `${item.kind}:${item.optionId}`,
        onRemove: role === null ? null : () => {
          const picks = togglePizzaOption(half.picks, role, item.optionId);
          onChange(second ? { ...draft, b: picks } : changePizzaHalfA(draft, picks, inherit));
        } }));
    return { active, chips, key, onSelect, productName: half.product.name, title };
  };
  const summaryBlocks = draft.split ? [halfBlock("a", "Mitad A", sideA), halfBlock("b", "Mitad B", sideB)]
    : [halfBlock("a", "Pizza entera", sideA)];

  if (step === 2) {
    return <div data-testid="pizza-v2-section">
      <PizzaAdditionals groups={additionalGroups()} productImagePath={product.imagePath} supabaseUrl={supabaseUrl} />
    </div>;
  }
  if (step === 3) {
    const options = new Map(catalogGroups.flatMap((group) => group.options).map((option) => [option.optionId, option] as const));
    const additionals: readonly PizzaReviewItem[] = [
      ...pizzaSharedSummary(sideA, sideB, ingredientGroupIds).map((item) => ({ chargeMinor: item.chargeMinor,
        imagePath: options.get(item.optionId)?.imagePath ?? null, key: `shared:${item.optionId}`, name: item.name, quantity: item.quantity })),
      ...ordinaryItems,
    ];
    return <div data-testid="pizza-v2-section">
      <PizzaReview blocks={summaryBlocks} additionals={additionals} note={note} price={price} currency={currency}
        supabaseUrl={supabaseUrl} disabled={disabled} onEdit={onStep} />
    </div>;
  }

  // Portions the operator added; the recipe of a specialty does not count.
  const addedCount = summaryBlocks[0]?.chips.reduce((total, chip) => chip.kind === "recipe" || chip.kind === "removed" ? total : total + chip.quantity, 0) ?? 0;
  const quotaLimit = quota.perGroup ? [...quota.groupQuotas].reduce((total, [groupId, limit]) => total + (ingredientGroupIds.has(groupId) ? limit : 0), 0) : quota.quota;
  const quotaUsed = quota.perGroup ? [...quota.groupQuotas.keys()].reduce((total, groupId) => total + (ingredientGroupIds.has(groupId) ? quota.usedByGroup.get(groupId) ?? 0 : 0), 0) : quota.used;
  // Choice groups and loose extras of the ingredient groups are drawn alike.
  const ingredientPanels = [
    ...ingredientChoices.map((entry) => ({ ...entry, role: "ingredient" as const })),
    ...extraCards.map((entry) => ({ ...entry, role: "extra" as const })),
  ];

  // With a single searchable panel only its cards scroll; otherwise the whole column does, with sticky searches.
  const fill = !hasRecipePanel && (choosingFlavor ? ingredientPanels.length === 0
    : ingredientPanels.length === 1 && (own?.setup.recipeChoices.length ?? 0) === 0);

  return <div className="flex min-w-0 flex-col gap-3 lg:min-h-0 lg:flex-1" data-testid="pizza-v2-section">
    <h3 className="sr-only">Armar pizza</h3>
    <div className="grid shrink-0 grid-cols-2 gap-2" role="group" aria-label="¿Cómo la quieres?">
      {([["Entera", false], ["Mitad y mitad", true]] as const).map(([label, split]) => <button key={label} type="button"
        disabled={disabled || (split && secondCandidates.length === 0)} aria-pressed={draft.split === split}
        data-step-focus={draft.split === split ? true : undefined}
        className={modeButtonClass(draft.split === split)}
        onClick={() => {
          // Only the first split jumps to half B; afterwards the half being edited is kept.
          if (split && draft.b === null) setTab("b");
          setChangingFlavor(false);
          onChange(splitPizzaDraft(draft, split, defaultSecondHalfProduct(product, secondCandidates, sizeName), inherit));
        }}>
        {split ? <PizzaHalvesIcon className="size-12 shrink-0 [@media(max-height:760px)]:size-8" /> : <PizzaWholeIcon className="size-12 shrink-0 [@media(max-height:760px)]:size-8" />}
        <span className="min-w-0 break-words">{label}</span>
      </button>)}
    </div>
    <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 empty:hidden">
      {sizePicker}
      {secondCandidates.length === 0 && <p className="text-xs text-text-muted">{sizeMissing
        ? "Elige un tamaño para armar mitades." : hiddenNotice ?? "No hay otra pizza disponible para armar mitades."}</p>}
    </div>
    <div className="grid min-w-0 gap-3 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,2.2fr)_minmax(19rem,1fr)] lg:grid-rows-[minmax(0,1fr)]">
      <section className={fill ? "grid min-w-0 content-start gap-3 lg:min-h-0 lg:grid-rows-[minmax(0,1fr)] lg:content-stretch"
        : "grid min-w-0 content-start gap-3 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain"} aria-label={draft.split ? halfTitle : product.name}>
        {choosingFlavor && flavorCards(fill)}
        {!hasRecipePanel && ingredientPanels.length === 0 && flavorButton}
        {own !== null && own.product.pizzaMode === "specialty" && <section key={`${activeTab}:recipe`} className={panel} aria-label="Receta">
          <PanelHeading title="Receta" hint="Toca para quitar o restaurar" action={flavorButton} />
          {own.setup.recipeOptions.length === 0 && own.setup.recipeChoices.length === 0
            ? <p className="text-xs text-text-muted">Sin ingredientes de receta configurados.</p>
            : <div className="flex flex-wrap gap-1.5">{own.setup.recipeOptions.map((option) => recipeChip(option, own))}</div>}
          {replacementsLeft.length > 0 && (ingredientChoices.length > 0 || extraCards.length > 0) &&
            <p role="status" className="rounded-lg border border-accent/30 bg-accent-soft px-3 py-2 text-sm font-semibold text-accent">
              {replacementsLeft.length === 1 ? "1 reemplazo disponible" : `${replacementsLeft.length} reemplazos disponibles`}: {replacementsLeft.every((pay) => pay === 0)
                ? "agrega otro ingrediente sin costo." : "agrega otro ingrediente sin pagar más que por el quitado."}
            </p>}
        </section>}
        {own !== null && !choosingFlavor && choiceSections(own)}
        {ingredientPanels.map(({ group, options, role }, index) => {
          const limit = role === "extra" ? 0 : quota.perGroup ? quota.groupQuotas.get(group.groupId) ?? 0 : quota.quota;
          const used = quota.perGroup ? quota.usedByGroup.get(group.groupId) ?? 0 : quota.used;
          // The count is for the whole pizza, so only the first ingredient panel shows it.
          const notice = index === 0 && role === "ingredient" && freeLeft !== null && !choosingFlavor
            ? <span role="status" className={`break-words font-semibold ${freeLeft > 0 ? "text-success" : "text-text-muted"}`}>
              {freeLeft === 0 ? "Ya usaste los gratis" : freeLeft === 1 ? "Te queda 1 ingrediente gratis" : `Te quedan ${freeLeft} ingredientes gratis`}
              {draft.split && " · por pizza"} ·
            </span>
            : null;
          const hint = <>{limit > 0 && `${used} de ${limit} incluidos · `}{notice} {selectionHint(group)}</>;
          return cards(role, group, options, ingredientPanels.length === 1 ? "Ingredientes" : group.name || "Ingredientes", hint,
            index === 0 && !hasRecipePanel ? flavorButton : null);
        })}
      </section>
      {/* Stacked, the halves go first: they are the only way to switch between them. */}
      <aside className={draft.split ? "min-w-0 content-start rounded-2xl border border-border bg-surface p-2.5 max-lg:order-first lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain"
        : "min-w-0 content-start rounded-2xl border border-border bg-surface p-2.5 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain"}>
        <PizzaSummary blocks={summaryBlocks} currency={currency} disabled={disabled} addedCount={addedCount}
          included={quotaLimit > 0 ? `${quotaUsed} de ${quotaLimit} incluidos` : null} />
      </aside>
    </div>
  </div>;
}

const recipeChoiceCard = (selected: boolean) => `flex min-h-24 w-full items-center gap-3 rounded-xl text-left text-text transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 ${selected ? "border-4 border-accent bg-accent-soft p-2" : "border border-border bg-surface p-[11px] hover:border-accent"}`;

const modeButtonClass = (selected: boolean) => `flex min-h-16 w-full items-center justify-center gap-3 rounded-xl text-base font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 [@media(max-height:760px)]:min-h-12 ${selected ? "border-2 border-accent bg-accent-soft px-3 py-1 text-accent" : "border border-border bg-surface px-[13px] py-[5px] text-text hover:border-accent"}`;

function groupExtras(options: readonly { readonly group: MenuModifierGroupV1; readonly option: MenuModifierOptionV1 }[]
): readonly { readonly group: MenuModifierGroupV1; readonly options: readonly MenuModifierOptionV1[] }[] {
  const byGroup = new Map<string, { group: MenuModifierGroupV1; options: MenuModifierOptionV1[] }>();
  for (const entry of options) {
    const current = byGroup.get(entry.group.groupId);
    if (current === undefined) byGroup.set(entry.group.groupId, { group: entry.group, options: [entry.option] });
    else current.options.push(entry.option);
  }
  return [...byGroup.values()];
}

function PanelHeading({ title, hint, action = null }: { readonly title: ReactNode; readonly hint: ReactNode; readonly action?: ReactNode }) {
  return <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent"><GroupBowlIcon /></span>
    <h3 className="font-heading text-xl font-bold leading-tight text-text">{title}</h3>
    <p className="text-xs text-text-muted">{hint}</p>
    {action}
  </div>;
}

/** One ingredient (or flavor) card: photo, name and price. With a `stepper` it also holds − and +. */
function IngredientCard({ name, imagePath, supabaseUrl, selected, disabled, text, included, onClick, stepper }: {
  readonly name: string;
  readonly imagePath: string | null;
  readonly supabaseUrl: string;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly text: string;
  readonly included: boolean;
  readonly stepper?: PickStepper | undefined;
  readonly onClick: () => void;
}) {
  return <div className={`${pickCard(selected, disabled)} min-h-[6.5rem] items-stretch gap-2 max-sm:gap-1`}>
    {/* The catalog cut-outs carry a margin: the photo is enlarged inside its box. */}
    <span className="relative flex size-16 shrink-0 self-center lg:size-[5.5rem]">
      <span className="flex size-full overflow-hidden rounded-lg">
        <OptionThumb imagePath={imagePath} name={name} supabaseUrl={supabaseUrl} variant="media" className="size-full scale-[1.2] object-contain" />
      </span>
      {selected && <PickBadge name={name} stepper={stepper} />}
    </span>
    <div className="flex min-w-0 flex-1 flex-col">
      <button type="button" aria-pressed={stepper === undefined ? selected : undefined}
        disabled={stepper === undefined ? disabled : stepper.addDisabled} onClick={onClick} className={`w-full text-left ${pickStretch}`}>
        <span className="block break-words text-[13px] font-bold leading-snug text-text max-sm:text-xs">{name}</span>
        <span className={included ? "mt-0.5 block text-xs font-semibold text-success" : "mt-0.5 block text-xs text-text-muted"}>{text}</span>
      </button>
      <div className="-mb-1.5 -mr-1.5 mt-auto flex">
        <PickControls name={name} selected={selected} stepper={stepper} />
      </div>
    </div>
  </div>;
}
