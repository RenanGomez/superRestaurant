"use client";

import type { CaptureLineQuoteResultV1, MenuModifierGroupV1, MenuModifierOptionV1, MenuProductV1 } from "@super-restaurant/shared-types";
import { useState, type ReactNode } from "react";
import { formatMinorUnits } from "../../../lib/branch-order-work-tray";
import { useMenuImageBaseUrl } from "../../../lib/menu-image-url-context";
import { defaultSecondHalfProduct, matchingVariantId, pickHalfProduct, splitPizzaDraft, pizzaChoiceName, pizzaChoicePicks, togglePizzaChoice, pizzaHalfSetup, pizzaHalvesUnitMinor, pizzaIngredientGroupIds, pizzaOptionCharge, pizzaQuotaView, pizzaRecipeCharge,
  pizzaSharedMissingGroupIds, pizzaSharedOptions, togglePizzaOptionWithin, togglePizzaShared, type PizzaDraft, type PizzaHalfDraft, type PizzaOptionRole, type PizzaQuotaView, type PizzaViewHalf } from "../../../lib/pizza-capture";
import { uiOption } from "../../../lib/ui-classes";
import { OptionSearch } from "./option-search";
import { PizzaHalvesIcon, PizzaWholeIcon } from "./pizza-icons";
import { GroupBowlIcon, LayersIcon, OptionThumb, packageTile, quotaCard, selectionHint } from "./sheet-parts";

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
export function PizzaSection({ catalogGroups, currency, disabled, draft, otherProducts, product, quantity, serverQuote, sizeName, sizeMissing, message, sizePicker, additionalPanels, note, onChange }: {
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
  const quotaOpen = (groupId: string): boolean => quota.perGroup
    ? (quota.groupQuotas.get(groupId) ?? 0) > (quota.usedByGroup.get(groupId) ?? 0) : quota.quota > quota.used;
  /** What adding an option raises the pizza by: with the quota used up, a tie would otherwise read as free. */
  const addedMinor = (next: PizzaDraft): number => {
    const price = (draftValue: PizzaDraft): number => {
      const first = { ...sideA, picks: draftValue.a };
      return pizzaHalvesUnitMinor(!draftValue.split ? [first, first]
        : sideB === null ? [first] : [first, { ...sideB, picks: draftValue.b ?? sideB.picks }]);
    };
    return Math.max(0, price(next) - price(draft));
  };
  const freeText = (minor: number): string => minor === 0 ? "Gratis" : `+${formatMinorUnits(minor, currency)}`;
  const halfTitle = activeTab === "a" ? "Mitad A" : "Mitad B";
  const change = (next: PizzaHalfDraft): void => onChange(activeTab === "a" ? { ...draft, a: next } : { ...draft, b: next });

  const ingredientChoices = own?.setup.choiceGroups.filter(({ group }) => ingredientGroupIds.has(group.groupId)) ?? [];
  const extraCards = own === null ? [] : groupExtras(own.setup.extraOptions.filter(({ group }) => ingredientGroupIds.has(group.groupId)));
  // Crusts, dressings… belong to the whole pizza: one list for both halves.
  const offerA = pizzaSharedOptions(sideA.setup, ingredientGroupIds);
  const offerB = sideB === null ? [] : pizzaSharedOptions(sideB.setup, ingredientGroupIds);
  const sharedGroups = groupExtras([...offerA, ...offerB].filter((entry, index, all) =>
    all.findIndex((other) => other.option.optionId === entry.option.optionId) === index));
  // Both halves carry them, but one half may be the only one offering an option.
  const sharedChosen = new Set([draft.a, ...(sideB === null ? [] : [sideB.picks])]
    .flatMap((picks) => [...picks.ingredientOptionIds, ...picks.extraOptionIds]));
  const sharedMissing = pizzaSharedMissingGroupIds([sideA, ...(sideB === null ? [] : [sideB])], ingredientGroupIds);

  const toggle = (role: PizzaOptionRole, group: MenuModifierGroupV1 | null, options: readonly MenuModifierOptionV1[], optionId: string): void => {
    if (own === null) return;
    change(togglePizzaOptionWithin(own.picks, role, optionId, options.map((option) => option.optionId), group?.maximumQuantity ?? 0));
  };
  const optionView = (role: "ingredient" | "extra", group: MenuModifierGroupV1, options: readonly MenuModifierOptionV1[], option: MenuModifierOptionV1) => {
    const list = role === "ingredient" ? "ingredientOptionIds" : "extraOptionIds";
    const selected = own?.picks[list].includes(option.optionId) ?? false;
    const conflict = own?.picks[role === "ingredient" ? "extraOptionIds" : "ingredientOptionIds"].includes(option.optionId) ?? false;
    const count = options.filter((entry) => own?.picks[list].includes(entry.optionId)).length;
    const full = group.maximumQuantity > 1 && count >= group.maximumQuantity;
    const charge = own === null ? null : pizzaOptionCharge({ own, other, ownIsSecond: activeTab === "b", split: draft.split, role, optionId: option.optionId });
    const zero = formatMinorUnits(0, currency);
    let text: string;
    let included = false;
    if (charge?.kind === "replacement") {
      text = `Reemplazo · ${charge.payMinor === 0 ? zero : `+${formatMinorUnits(charge.payMinor, currency)}`}`;
      included = true;
    }
    else if (charge?.kind === "other-half") { text = `Ya en la otra mitad · ${zero}`; included = true; }
    else if (charge?.kind === "as-extra") { text = `Se cobra como extra · ${zero}`; included = true; }
    else if (option.unitPriceMinor === 0) { text = "Incluido"; included = true; }
    else if (charge?.kind === "free") {
      const added = selected || quotaOpen(group.groupId) || own === null ? 0
        : addedMinor(activeTab === "a" ? { ...draft, a: togglePizzaOptionWithin(own.picks, list, option.optionId, [], 0) }
          : { ...draft, b: togglePizzaOptionWithin(own.picks, list, option.optionId, [], 0) });
      text = freeText(added);
      included = added === 0;
    }
    else text = `+${formatMinorUnits(option.unitPriceMinor, currency)}`;
    return { selected, text, included, disabled: disabled || (!selected && (conflict || full)), onToggle: () => toggle(list, group, options, option.optionId) };
  };
  const cards = (role: "ingredient" | "extra", group: MenuModifierGroupV1, options: readonly MenuModifierOptionV1[], title: string, hint: string) =>
    <section key={`${activeTab}:${role}:${group.groupId}`} className={panel} aria-label={title}>
      <PanelHeading title={title} hint={hint} />
      {options.length === 0
        ? <p className="text-xs text-text-muted">Este grupo no tiene opciones disponibles.</p>
        : <OptionSearch options={options} label={group.name || title}>{(visible) => <div className={cardGrid}>
          {visible.map((option) => {
            const view = optionView(role, group, options, option);
            return <IngredientCard key={option.optionId} name={option.name} imagePath={option.imagePath} supabaseUrl={supabaseUrl}
              selected={view.selected} disabled={view.disabled} text={view.text} included={view.included} onClick={view.onToggle} />;
          })}
        </div>}</OptionSearch>}
    </section>;

  /** A whole-pizza option is priced once, whether one half or both offer it. */
  const sharedView = (group: MenuModifierGroupV1, options: readonly MenuModifierOptionV1[], option: MenuModifierOptionV1) => {
    const selected = sharedChosen.has(option.optionId);
    const count = options.filter((entry) => sharedChosen.has(entry.optionId)).length;
    const next = selected ? draft : togglePizzaShared({ ...draft, a: { ...draft.a,
      ingredientOptionIds: draft.a.ingredientOptionIds.filter((id) => !options.some((entry) => entry.optionId === id)),
      extraOptionIds: draft.a.extraOptionIds.filter((id) => !options.some((entry) => entry.optionId === id)) } }, offerA, offerB, option.optionId);
    const nextA = { ...sideA, picks: next.a };
    const view = pizzaQuotaView(sideB === null ? [nextA, nextA] : [nextA, { ...sideB, picks: next.b ?? sideB.picks }]);
    const free = view.freeIds.has(option.optionId);
    // The domain lets a specialty's removed ingredient pay for any option of its base groups: show what it charges.
    const swaps = [0, 1].flatMap((index) => view.replaced.get(`${index}:${option.optionId}`) ?? []);
    const payMinor = swaps.length > 0 && !view.pays("ingredient", option.optionId) && !view.pays("extra", option.optionId)
      ? Math.max(...swaps) : option.unitPriceMinor;
    const text = option.unitPriceMinor === 0 ? "Incluido"
      : free ? freeText(selected || quotaOpen(group.groupId) ? 0 : addedMinor(next))
        : payMinor === 0 ? formatMinorUnits(0, currency) : `+${formatMinorUnits(payMinor, currency)}`;
    return { selected, text, disabled: disabled || (!selected && group.maximumQuantity > 1 && count >= group.maximumQuantity),
      onToggle: () => onChange(togglePizzaShared(draft, offerA, offerB, option.optionId)) };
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

  const flavorCards = <section className={panel} aria-label="Sabor de la mitad B">
    <PanelHeading title="Sabor de la mitad B" hint="Elige 1" />
    {hiddenNotice !== null && <p className="text-xs text-text-muted">{hiddenNotice}</p>}
    <OptionSearch options={secondCandidates} label="Sabores">{(visible) => <div className={cardGrid}>
      {visible.map((candidate) => {
        const selected = draft.b?.productId === candidate.productId;
        return <IngredientCard key={candidate.productId} name={candidate.name} imagePath={candidate.imagePath} supabaseUrl={supabaseUrl}
          selected={selected} disabled={disabled} text={formatMinorUnits(sizePriceMinor(candidate, sizeName), currency)} included={false}
          onClick={() => {
            setChangingFlavor(false);
            if (!selected) onChange({ ...draft, b: pickHalfProduct(candidate.productId) });
          }} />;
      })}
    </div>}</OptionSearch>
  </section>;

  const hasAdditional = sharedGroups.length > 0 || additionalPanels !== false;
  const charges = serverQuote?.modifiers.filter((modifier) => modifier.unitPriceMinor > 0) ?? [];
  const replacementsLeft = quota.replacementsLeft[activeTab === "a" ? 0 : 1] ?? [];
  const recipeChip = (option: MenuModifierOptionV1, half: Side) => {
    const removed = half.picks.removedIngredientOptionIds.includes(option.optionId);
    const charge = draft.split ? pizzaRecipeCharge({ own: half, other, ownIsSecond: activeTab === "b", optionId: option.optionId }) : "included";
    const text = removed ? "Quitado" : option.unitPriceMinor === 0 || charge === "included" ? "Incluido"
      : charge === "paid" ? `+${formatMinorUnits(option.unitPriceMinor, currency)}` : formatMinorUnits(0, currency);
    return <button key={option.optionId} type="button" aria-label={`Sin ${option.name}`} aria-pressed={removed} disabled={disabled}
      className={recipeChipClass(removed)} onClick={() => toggle("removedIngredientOptionIds", null, half.setup.recipeOptions, option.optionId)}>
      <OptionThumb imagePath={option.imagePath} name={option.name} supabaseUrl={supabaseUrl} variant="chip" />
      <span className={removed ? "text-[13px] font-semibold text-text-muted line-through" : "text-[13px] font-semibold text-text"}>{option.name}</span>
      <span className="text-xs text-text-muted">{text}</span>
    </button>;
  };

  return <div className="grid gap-3" data-testid="pizza-v2-section">
    <div className="grid grid-cols-2 gap-2" role="group" aria-label="¿Cómo la quieres?">
      {([["Entera", false], ["Mitad y mitad", true]] as const).map(([label, split]) => <button key={label} type="button"
        disabled={disabled || (split && secondCandidates.length === 0)} aria-pressed={draft.split === split}
        className={modeButtonClass(draft.split === split)}
        onClick={() => {
          setTab(split && draft.b === null ? "b" : "a");
          setChangingFlavor(false);
          onChange(splitPizzaDraft(draft, split, defaultSecondHalfProduct(product, secondCandidates, sizeName)));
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
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.75fr)_minmax(21rem,1fr)]">
      <section className="grid content-start gap-3" aria-label={draft.split ? halfTitle : product.name}>
        {activeTab === "b" && (own === null || changingFlavor) && flavorCards}
        {activeTab === "b" && own !== null && !changingFlavor && secondCandidates.some((candidate) => candidate.productId !== own.product.productId)
          && <button type="button" disabled={disabled} className={uiOption(false, "justify-self-start")}
            onClick={() => setChangingFlavor(true)}>{own.product.pizzaMode === "specialty" ? "Cambiar sabor" : "Elegir especialidad"}</button>}
        {own !== null && own.product.pizzaMode === "specialty" && <section key={`${activeTab}:recipe`} className={panel} aria-label="Receta">
          <PanelHeading title="Receta" hint="Toca para quitar o restaurar" />
          {own.setup.recipeOptions.length === 0 && own.setup.recipeChoices.length === 0
            ? <p className="text-xs text-text-muted">Sin ingredientes de receta configurados.</p>
            : <div className="flex flex-wrap gap-1.5">{own.setup.recipeOptions.map((option) => recipeChip(option, own))}</div>}
          {replacementsLeft.length > 0 && (ingredientChoices.length > 0 || extraCards.length > 0) &&
            <p role="status" className="rounded-lg border border-accent/30 bg-accent-soft px-3 py-2 text-sm font-semibold text-accent">
              {replacementsLeft.length === 1 ? "1 reemplazo disponible" : `${replacementsLeft.length} reemplazos disponibles`}: {replacementsLeft.every((pay) => pay === 0)
                ? "agrega otro ingrediente sin costo." : "agrega otro ingrediente sin pagar más que por el quitado."}
            </p>}
        </section>}
        {own !== null && !(activeTab === "b" && changingFlavor) && choiceSections(own)}
        {freeLeft !== null && (ingredientChoices.length > 0) && !(activeTab === "b" && (own === null || changingFlavor)) &&
          <p role="status" className={`rounded-xl border px-3 py-2 text-sm font-semibold ${freeLeft > 0 ? "border-success bg-success-bg text-success" : "border-border bg-bg text-text"}`}>
            {freeLeft === 0 ? "Ya usaste los gratis; los adicionales tienen costo"
              : freeLeft === 1 ? "Te queda 1 ingrediente gratis" : `Te quedan ${freeLeft} ingredientes gratis`}
            {draft.split && " (por pizza, entre ambas mitades)"}
          </p>}
        {ingredientChoices.map(({ group, options }) => {
          const limit = quota.perGroup ? quota.groupQuotas.get(group.groupId) ?? 0 : quota.quota;
          return cards("ingredient", group, options, group.name || "Ingredientes", `${selectionHint(group)}${quotaHint(quota, group.groupId, limit)}`);
        })}
        {extraCards.map(({ group, options }) => cards("extra", group, options, group.name || "Extras", selectionHint(group)))}
      </section>
      <aside className="grid content-start gap-4">
        <section className="grid content-start gap-4 rounded-2xl border border-border bg-surface p-4" aria-label="Adicionales">
          {hasAdditional && <div className="flex min-w-0 items-center gap-2">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent"><LayersIcon /></span>
            <h3 className="font-heading text-lg font-bold leading-tight text-text">Adicionales</h3>
          </div>}
          {draft.split && hasAdditional && <p className="text-sm font-semibold text-text">Para toda la pizza</p>}
          {sharedGroups.map(({ group, options }) => <div key={group.groupId} className="grid gap-2">
            <p className="text-xs font-semibold text-text">{group.name || "Extras"} <span className="font-normal text-text-muted">· {selectionHint(group)}</span></p>
            {sharedMissing.has(group.groupId) && <p role="status" className="rounded-lg border border-error/50 bg-error-bg px-3 py-2 text-xs font-semibold text-error">
              Falta elegir {group.minimumQuantity} de {group.name || "Extras"}.
            </p>}
            <OptionSearch options={options} label={group.name || "Extras"}>{(visible) => <div className="grid gap-2 sm:grid-cols-2">
              {visible.map((option) => {
                const view = sharedView(group, options, option);
                return <button key={option.optionId} type="button" aria-pressed={view.selected} disabled={view.disabled}
                  className={packageTile(view.selected, view.disabled)} onClick={view.onToggle}>
                  <OptionThumb imagePath={option.imagePath} name={option.name} supabaseUrl={supabaseUrl} variant="tile" />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-[13px] font-semibold leading-tight text-text">{option.name}</span>
                    <span className="mt-0.5 block text-xs font-normal text-text-muted">{view.text}</span>
                  </span>
                </button>;
              })}
            </div>}</OptionSearch>
          </div>)}
          {additionalPanels}
          {draft.split && <div className="grid gap-2 border-t border-border pt-4" aria-label="Resumen de mitades">
            {([["a", "Mitad A", sideA], ["b", "Mitad B", sideB]] as const).map(([key, title, half]) => <button key={key} type="button"
              className="min-h-11 rounded-lg border border-border bg-surface px-3 py-2 text-left text-xs text-text hover:bg-bg focus-visible:outline-2 focus-visible:outline-accent"
              onClick={() => { setTab(key); setChangingFlavor(false); }}>
              <span className="block break-words text-sm font-semibold">{title}: {half?.product.name ?? "elegir sabor"}</span>
              {half !== null && <span className="block break-words text-text-muted">{halfSummary(half)}</span>}
            </button>)}
          </div>}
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

function halfSummary({ setup, picks, sharedOptionIds }: Side): string {
  const { additional } = pizzaChoicePicks(setup, picks);
  const names = new Map([...setup.recipeChoices.flatMap((choice) => choice.options.map(({ option }) => option)),
    ...setup.choiceGroups.flatMap(({ options }) => options), ...setup.extraOptions.map(({ option }) => option), ...setup.recipeOptions]
    .map((option) => [option.optionId, option.name] as const));
  const named = (ids: readonly string[], prefix = ""): readonly string[] => ids.flatMap((id) => {
    const name = sharedOptionIds?.has(id) ? undefined : names.get(id);
    return name === undefined ? [] : [`${prefix}${name}`];
  });
  const parts = [...named(picks.ingredientOptionIds.filter((id) => !additional.has(id))), ...named([...additional], "+ "), ...named(picks.extraOptionIds, "+ "), ...named(picks.removedIngredientOptionIds, "Sin ")];
  return parts.length === 0 ? "Sin cambios" : parts.join(", ");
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

function PanelHeading({ title, hint }: { readonly title: string; readonly hint: string }) {
  return <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent"><GroupBowlIcon /></span>
    <h3 className="font-heading text-xl font-bold leading-tight text-text">{title}</h3>
    <p className="text-xs text-text-muted">{hint}</p>
  </div>;
}

/** One ingredient (or flavor) card. */
function IngredientCard({ name, imagePath, supabaseUrl, selected, disabled, text, included, onClick }: {
  readonly name: string;
  readonly imagePath: string | null;
  readonly supabaseUrl: string;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly text: string;
  readonly included: boolean;
  readonly onClick: () => void;
}) {
  return <button type="button" aria-pressed={selected} disabled={disabled} className={quotaCard(selected, disabled)} onClick={onClick}>
    <div className="flex min-w-0 items-start gap-2">
      <OptionThumb imagePath={imagePath} name={name} supabaseUrl={supabaseUrl} variant="card" />
      <div className="min-w-0">
        <span className="block break-words text-[13px] font-semibold leading-snug text-text">{name}</span>
        <span className={included ? "mt-0.5 block text-xs font-semibold text-success" : "mt-0.5 block text-xs text-text-muted"}>{text}</span>
      </div>
    </div>
    <span aria-hidden="true" className="flex justify-end">
      {selected ? <span className="size-6" /> : <span className={addMark}>+</span>}
    </span>
  </button>;
}
