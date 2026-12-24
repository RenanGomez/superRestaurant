"use client";

import type { CaptureLineQuoteResultV1, MenuModifierGroupV1, MenuModifierOptionV1, MenuProductV1 } from "@super-restaurant/shared-types";
import { useState, type ReactNode } from "react";
import { formatMinorUnits } from "../../../lib/branch-order-work-tray";
import { useMenuImageBaseUrl } from "../../../lib/menu-image-url-context";
import { changePizzaHalfA, defaultSecondHalfProduct, matchingVariantId, pickSecondHalf, splitPizzaDraft, switchPizzaHalfA, pizzaChoiceName, pizzaChoicePicks, togglePizzaChoice, pizzaHalfSetup, pizzaHalvesUnitMinor, pizzaIngredientGroupIds, pizzaOptionCharge, pizzaQuotaView, pizzaRecipeCharge,
  pizzaSharedMissingGroupIds, pizzaSharedOptions,
  pizzaHalfSummary, pizzaSharedSummary, stepPizzaOption, stepPizzaShared, togglePizzaRemoved, togglePizzaOption, togglePizzaOptionWithin, togglePizzaShared, type PizzaDraft, type PizzaHalfDraft, type PizzaOptionRole, type PizzaQuotaView, type PizzaViewHalf } from "../../../lib/pizza-capture";
import { uiOption } from "../../../lib/ui-classes";
import { OptionSearch } from "./option-search";
import { PizzaHalvesIcon, PizzaWholeIcon } from "./pizza-icons";
import { PizzaSummary, type PizzaSummaryBlock, type PizzaSummaryChip } from "./pizza-summary";
import { GroupBowlIcon, LayersIcon, OptionThumb, packageTile, quotaCard, selectionHint, sheetIconButton } from "./sheet-parts";

const cardGrid = "grid grid-cols-2 gap-1.5 sm:grid-cols-3 xl:grid-cols-4";
const panel = "grid content-start gap-2 rounded-2xl border border-border bg-surface p-2.5";
const recipeChipClass = (removed: boolean) => `inline-flex min-h-11 items-center gap-2 rounded-full border py-1 pl-1.5 pr-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 ${removed ? "border-dashed border-border bg-bg" : "border-accent bg-accent-soft"}`;
const addMark = "flex size-6 items-center justify-center rounded-full border border-accent bg-surface text-base font-semibold text-accent";

type Side = PizzaViewHalf;

function sizePriceMinor(product: MenuProductV1, sizeName: string | null): number {
  const variantId = matchingVariantId(product, sizeName);
  return product.variants?.find((variant) => variant.variantId === variantId)?.unitPriceMinor ?? product.unitPriceMinor;
}

/**
 * Pizza V2 of a product: whole, or two halves (each half its own pizza), one half per tab. Option labels only hint
 * at the server rule; the line amount is never computed here.
 */
export function PizzaSection({ catalogGroups, currency, disabled, draft, otherProducts, product, quantity, serverQuote, sizeName, sizeMissing, message, sizePicker, additionalPanels, additionalChips, note, onChange }: {
  readonly catalogGroups: readonly MenuModifierGroupV1[];
  readonly currency: string;
  readonly disabled: boolean;
  readonly draft: PizzaDraft;
  /** Other pizza V2 products that may be the second half. */
  readonly otherProducts: readonly MenuProductV1[];
  readonly product: MenuProductV1;
  readonly quantity: number;
  /** The line quote for the current selection, only when it matches it; amounts always come from it. */
  readonly serverQuote: CaptureLineQuoteResultV1 | null;
  readonly sizeName: string | null;
  readonly sizeMissing: boolean;
  /** Why the pizza cannot be added yet. */
  readonly message: string | null;
  readonly sizePicker: ReactNode;
  /** Ordinary (non pizza) groups of the product. */
  readonly additionalPanels: ReactNode | false;
  /** What is chosen in those groups, for the summary. */
  readonly additionalChips: readonly PizzaSummaryChip[];
  readonly note: ReactNode;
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
  const ingredientGroupIds = pizzaIngredientGroupIds([product, ...otherProducts], catalogGroups);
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
  const cards = (role: "ingredient" | "extra", group: MenuModifierGroupV1, options: readonly MenuModifierOptionV1[], title: string, hint: string, notice: ReactNode = null, action: ReactNode = null) =>
    <section key={`${activeTab}:${role}:${group.groupId}`} className={panel} aria-label={title}>
      <PanelHeading title={title} hint={hint} notice={notice} action={action} />
      {options.length === 0
        ? <p className="text-xs text-text-muted">Este grupo no tiene opciones disponibles.</p>
        : <OptionSearch options={options} label={group.name || title}>{(visible) => <div className={cardGrid}>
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
    return { selected, text, count, repeatable,
      disabled: disabled || (!selected && full),
      addDisabled: disabled || full || optionFull,
      onPress: () => { if (!repeatable) onChange(togglePizzaShared(draft, offerA, offerB, option.optionId)); else if (!full && !optionFull) step(1); },
      onStep: step };
  };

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
  const flavorCards = <section className={panel} aria-label={`Sabor de la ${halfTitle.replace("M", "m")}`}>
    <PanelHeading title={`Sabor de la ${halfTitle.replace("M", "m")}`} hint="Elige 1" />
    {hiddenNotice !== null && <p className="text-xs text-text-muted">{hiddenNotice}</p>}
    <OptionSearch options={secondCandidates} label="Sabores">{(visible) => <div className={cardGrid}>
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
    ? <button type="button" disabled={disabled} className={uiOption(false, "ml-auto shrink-0 px-3")}
      onClick={() => setChangingFlavor(true)}>{own.product.pizzaMode === "specialty" ? "Cambiar sabor" : "Elegir especialidad"}</button>
    : null;
  const hasRecipePanel = own !== null && own.product.pizzaMode === "specialty";
  const hasAdditional = sharedGroups.length > 0 || additionalPanels !== false;
  const charges = serverQuote?.modifiers.filter((modifier) => modifier.unitPriceMinor > 0) ?? [];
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
    if (half === null) return { key, title: `${title} · elegir sabor`, onSelect, chips: [] };
    const second = key === "b";
    const chips = pizzaHalfSummary({ own: half, other: second ? sideA : sideB, ownIsSecond: second, split: draft.split })
      .map(({ role, ...item }): PizzaSummaryChip => ({ ...item, key: `${item.kind}:${item.optionId}`,
        onRemove: role === null ? null : () => {
          const picks = togglePizzaOption(half.picks, role, item.optionId);
          onChange(second ? { ...draft, b: picks } : changePizzaHalfA(draft, picks, inherit));
        } }));
    return { key, title: draft.split ? `${title} · ${half.product.name}` : half.product.name, onSelect, chips };
  };
  const summaryBlocks = draft.split ? [halfBlock("a", "Mitad A", sideA), halfBlock("b", "Mitad B", sideB)]
    : [halfBlock("a", product.name, sideA)];
  const wholeChips: readonly PizzaSummaryChip[] = [
    ...pizzaSharedSummary(sideA, sideB, ingredientGroupIds).map((item) => ({ ...item,
      key: `shared:${item.optionId}`,
      onRemove: () => onChange(togglePizzaShared(draft, offerA, offerB, item.optionId)) })),
    ...additionalChips,
  ];

  return <div className="grid gap-3" data-testid="pizza-v2-section">
    <div className="grid grid-cols-2 gap-2" role="group" aria-label="¿Cómo la quieres?">
      {([["Entera", false], ["Mitad y mitad", true]] as const).map(([label, split]) => <button key={label} type="button"
        disabled={disabled || (split && secondCandidates.length === 0)} aria-pressed={draft.split === split}
        className={modeButtonClass(draft.split === split)}
        onClick={() => {
          setTab(split && draft.b === null ? "b" : "a");
          setChangingFlavor(false);
          onChange(splitPizzaDraft(draft, split, defaultSecondHalfProduct(product, secondCandidates, sizeName), inherit));
        }}>
        {split ? <PizzaHalvesIcon className="size-12 shrink-0" /> : <PizzaWholeIcon className="size-12 shrink-0" />}
        <span className="min-w-0 break-words">{label}</span>
      </button>)}
    </div>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 empty:hidden">
      {sizePicker}
      {secondCandidates.length === 0 && <p className="text-xs text-text-muted">{sizeMissing
        ? "Elige un tamaño para armar mitades." : hiddenNotice ?? "No hay otra pizza disponible para armar mitades."}</p>}
    </div>
    {draft.split && <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="Mitades">
      {([["a", `Mitad A: ${product.name}`], ["b", `Mitad B: ${productB?.name ?? "elegir"}`]] as const).map(([key, label]) =>
        <button key={key} type="button" role="tab" aria-selected={activeTab === key} className={uiOption(activeTab === key, "min-w-0 break-words px-3")}
          onClick={() => { setTab(key); setChangingFlavor(false); }}>{label}</button>)}
    </div>}
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.75fr)_minmax(21rem,1fr)] lg:items-start">
      <section className="grid content-start gap-3" aria-label={draft.split ? halfTitle : product.name}>
        {choosingFlavor && flavorCards}
        {!hasRecipePanel && ingredientChoices.length === 0 && flavorButton}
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
        {ingredientChoices.map(({ group, options }, index) => {
          const limit = quota.perGroup ? quota.groupQuotas.get(group.groupId) ?? 0 : quota.quota;
          // The count is for the whole pizza, so only the first ingredient panel shows it.
          const notice = index === 0 && freeLeft !== null && !choosingFlavor
            ? <span role="status" className={`min-w-0 break-words text-xs font-semibold ${freeLeft > 0 ? "text-success" : "text-text-muted"}`}>
              · {freeLeft === 0 ? "Ya usaste los gratis" : freeLeft === 1 ? "Te queda 1 ingrediente gratis" : `Te quedan ${freeLeft} ingredientes gratis`}
              {draft.split && " · por pizza"}
            </span>
            : null;
          return cards("ingredient", group, options, group.name || "Ingredientes", `${selectionHint(group)}${quotaHint(quota, group.groupId, limit)}`, notice,
            index === 0 && !hasRecipePanel ? flavorButton : null);
        })}
        {extraCards.map(({ group, options }) => cards("extra", group, options, group.name || "Extras", selectionHint(group)))}
      </section>
      <aside className="grid content-start gap-4">
        <PizzaSummary blocks={summaryBlocks} wholeChips={wholeChips} currency={currency} disabled={disabled} />
        <section className="grid content-start gap-4 rounded-2xl border border-border bg-surface p-4" aria-label="Adicionales">
          {hasAdditional && <div className="flex min-w-0 items-center gap-2">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent"><LayersIcon /></span>
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <h3 className="font-heading text-lg font-bold leading-tight text-text">Adicionales</h3>
              {draft.split && <p className="text-xs font-semibold text-text-muted">Para toda la pizza</p>}
            </div>
          </div>}
          {sharedGroups.map(({ group, options }) => <div key={group.groupId} className="grid gap-2">
            <p className="text-xs font-semibold text-text">{group.name || "Extras"} <span className="font-normal text-text-muted">· {selectionHint(group)}</span></p>
            {sharedMissing.has(group.groupId) && <p role="status" className="rounded-lg border border-error/50 bg-error-bg px-3 py-2 text-xs font-semibold text-error">
              Falta elegir {group.minimumQuantity} de {group.name || "Extras"}.
            </p>}
            <OptionSearch options={options} label={group.name || "Extras"}>{(visible) => <div className="grid gap-2 sm:grid-cols-2">
              {visible.map((option) => {
                const view = sharedView(group, options, option);
                return <div key={option.optionId} className="grid content-start gap-1">
                  <button type="button" aria-pressed={view.selected} disabled={view.disabled}
                    className={packageTile(view.selected, view.disabled)} onClick={view.onPress}>
                    <OptionThumb imagePath={option.imagePath} name={option.name} supabaseUrl={supabaseUrl} variant="tile" />
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-[13px] font-semibold leading-tight text-text">{option.name}</span>
                      <span className="mt-0.5 block text-xs font-normal text-text-muted">{view.text}</span>
                    </span>
                  </button>
                  {view.selected && view.repeatable && <QuantityStepper name={option.name} count={view.count}
                    addDisabled={view.addDisabled} removeDisabled={disabled} onStep={view.onStep} />}
                </div>;
              })}
            </div>}</OptionSearch>
          </div>)}
          {additionalPanels}
          {charges.length > 0 && <ul className="grid gap-0.5 border-t border-border pt-4 text-xs text-text-muted" aria-label="Cargos de la pizza">
            {charges.map((modifier) => <li key={`${modifier.groupId}:${modifier.optionId}`}>
              {modifier.name} +{formatMinorUnits(modifier.unitPriceMinor * modifier.quantity * quantity, currency)}</li>)}
          </ul>}
          {message !== null && <p role="status" className="text-sm text-text-muted">{message}</p>}
          {note}
        </section>
      </aside>
    </div>
  </div>;
}

const recipeChoiceCard = (selected: boolean) => `flex min-h-24 w-full items-center gap-3 rounded-xl text-left text-text transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 ${selected ? "border-4 border-accent bg-accent-soft p-2" : "border border-border bg-surface p-[11px] hover:border-accent"}`;

const modeButtonClass = (selected: boolean) => `flex min-h-16 w-full items-center justify-center gap-3 rounded-xl px-3 py-2 text-base font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 ${selected ? "border-4 border-accent bg-accent-soft text-accent" : "border border-border bg-surface text-text hover:border-accent"}`;

function quotaHint(quota: PizzaQuotaView, groupId: string, limit: number): string {
  if (limit <= 0) return "";
  const used = quota.perGroup ? quota.usedByGroup.get(groupId) ?? 0 : quota.used;
  return ` · ${used} de ${limit} incluidos`;
}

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

function PanelHeading({ title, hint, notice = null, action = null }: { readonly title: string; readonly hint: string; readonly notice?: ReactNode; readonly action?: ReactNode }) {
  return <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent"><GroupBowlIcon /></span>
    <h3 className="font-heading text-xl font-bold leading-tight text-text">{title}</h3>
    <p className="text-xs text-text-muted">{hint}</p>
    {notice}
    {action}
  </div>;
}

interface Stepper {
  readonly count: number;
  readonly addDisabled: boolean;
  readonly removeDisabled: boolean;
  readonly onStep: (delta: -1 | 1) => void;
}

function QuantityStepper({ name, count, addDisabled, removeDisabled, onStep }: Stepper & { readonly name: string }) {
  return <div className="flex items-center justify-center gap-1.5">
    <button type="button" className={sheetIconButton} aria-label={`Quitar una unidad de ${name}`} disabled={removeDisabled}
      onClick={() => onStep(-1)}>−</button>
    <span className="min-w-7 text-center text-lg font-bold text-text" aria-label={`${count} unidades de ${name}`}>{count}</span>
    <button type="button" className={sheetIconButton} aria-label={`Agregar una unidad de ${name}`} disabled={addDisabled}
      onClick={() => onStep(1)}>+</button>
  </div>;
}

/** One ingredient (or flavor) card. With a `stepper` the card holds its own buttons: add by tapping, or − n +. */
function IngredientCard({ name, imagePath, supabaseUrl, selected, disabled, text, included, onClick, stepper }: {
  readonly name: string;
  readonly imagePath: string | null;
  readonly supabaseUrl: string;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly text: string;
  readonly included: boolean;
  readonly stepper?: Stepper | undefined;
  readonly onClick: () => void;
}) {
  const body = <span className="flex min-w-0 items-start gap-2">
    <OptionThumb imagePath={imagePath} name={name} supabaseUrl={supabaseUrl} variant="card" />
    <span className="block min-w-0">
      <span className="block break-words text-[13px] font-semibold leading-snug text-text">{name}</span>
      <span className={included ? "mt-0.5 block text-xs font-semibold text-success" : "mt-0.5 block text-xs text-text-muted"}>{text}</span>
    </span>
  </span>;
  if (stepper !== undefined) return <div className={quotaCard(selected, disabled)}>
    <button type="button" disabled={stepper.addDisabled} onClick={onClick}
      className="min-h-11 w-full grow content-start rounded-lg text-left focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-default">{body}</button>
    <QuantityStepper name={name} {...stepper} />
  </div>;
  return <button type="button" aria-pressed={selected} disabled={disabled} className={quotaCard(selected, disabled)} onClick={onClick}>
    {body}
    <span aria-hidden="true" className="flex justify-end">
      {selected ? <span className="size-6" /> : <span className={addMark}>+</span>}
    </span>
  </button>;
}
