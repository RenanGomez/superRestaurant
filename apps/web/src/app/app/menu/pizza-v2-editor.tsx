"use client";

import { MENU_PIZZA_MAX_FREE_INGREDIENTS, MENU_PIZZA_MAX_GROUP_FREE_QUANTITY, MENU_PIZZA_MAX_RECIPE_CHOICE_OPTIONS, MENU_PIZZA_MAX_RECIPE_CHOICES, type MenuModifierGroupV1, type MenuProductV1 } from "@super-restaurant/shared-types";
import { useId, type ReactNode } from "react";
import {
  addRecipeChoice, clampFreeIngredientCount, modifierGroupFreeQuantity, pizzaProductIssue, recipeChoiceIssue, recipeChoicesOf,
  removeRecipeChoice, setModifierGroupFreeQuantity, togglePizzaOrderChoiceGroup, togglePizzaRecipeOption,
  toggleRecipeChoiceOption, updateRecipeChoice, withImplicitPizzaConfig,
} from "../../../lib/menu-pizza";
import { uiButton, uiOption } from "../../../lib/ui-classes";
import { OptionCheckTile, OptionCheckTileGrid } from "./option-check-tile";

const hint = "text-[13px] italic text-text-muted";
const compactNumberClass = "h-11 w-16 rounded-lg border border-border bg-surface px-2 text-center text-[14px] font-semibold tabular-nums text-text focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60";

/**
 * Pizza V2 setup of one product. The assigned modifier groups are the available ingredients:
 * a specialty marks which of their options the recipe includes for free and may also mark groups
 * as chosen at order time (with a per-group free quota); existing custom pizzas keep their
 * order-time N / per-group quota setup.
 */
export function PizzaV2Editor({ canManage, currency, groups, product, supabaseUrl, onCancel, onChange }: {
  readonly canManage: boolean;
  readonly currency: string;
  /** The groups this product currently offers (all of them are available ingredients). */
  readonly groups: readonly MenuModifierGroupV1[];
  readonly product: MenuProductV1;
  readonly supabaseUrl: string;
  readonly onCancel?: (() => void) | undefined;
  readonly onChange: (product: MenuProductV1) => void;
}): ReactNode {
  const id = useId();
  if (product.pizzaMode === undefined) return null;
  const defaults = product.defaultIngredientOptionIds ?? [];
  const custom = product.pizzaMode === "custom";
  const normalize = (next: MenuProductV1): MenuProductV1 => withImplicitPizzaConfig(next, groups);
  const normalized = normalize(product);
  const issue = recipeChoiceIssue(product, groups) ?? pizzaProductIssue(normalized, groups);
  const choices = recipeChoicesOf(product);
  // Alternatives: any active ingredient of the assigned groups that is not fixed in the recipe.
  const alternatives = [...new Map(groups.flatMap((group) => group.options)
    .filter((option) => option.active && !defaults.includes(option.optionId))
    .map((option) => [option.optionId, option] as const)).values()];
  const optionNames = new Map(alternatives.map((option) => [option.optionId, option.name || "Opción sin nombre"] as const));
  const groupName = (group: MenuModifierGroupV1): string => group.name || "Grupo sin nombre";
  const orderChoice = new Set(product.orderChoiceGroupIds ?? []);
  const freeCounts = product.freeModifierGroupCounts ?? [];
  const baseGroupSet = new Set(product.baseGroupIds ?? []);
  const freeInput = (group: MenuModifierGroupV1): ReactNode => (
    <input type="number" inputMode="numeric" min={0} max={MENU_PIZZA_MAX_GROUP_FREE_QUANTITY} step={1}
      aria-label={`Opciones gratis de ${groupName(group)}`} value={modifierGroupFreeQuantity(product, group.groupId)}
      disabled={!canManage} className={compactNumberClass}
      onChange={(event) => onChange(setModifierGroupFreeQuantity(product, group.groupId, event.target.valueAsNumber))} />
  );
  return <div className="grid gap-4" data-testid="pizza-v2-editor">
    <div className="grid gap-1">
      <h3 className="font-heading text-[18px] font-bold text-text">Receta de la especialidad</h3>
      <p className={`min-w-0 ${hint}`}>
        {custom
          ? "Los ingredientes se eligen al tomar el pedido; configura cuántos van gratis."
          : "Selecciona los ingredientes incluidos en el precio y, si quieres, marca grupos que se elijan al tomar el pedido."}
      </p>
    </div>
    {custom && <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <label className="flex min-h-11 items-center gap-2 text-[13px] font-medium text-text" htmlFor={`${id}-free`}>
        <span>Ingredientes gratis (N)</span>
        <input id={`${id}-free`} type="number" inputMode="numeric" min={0} max={MENU_PIZZA_MAX_FREE_INGREDIENTS} step={1}
          className={compactNumberClass} disabled={!canManage || freeCounts.length > 0} value={product.freeIngredientCount ?? 0}
          aria-describedby={`${id}-free-help`}
          onChange={(event) => onChange({ ...product, freeIngredientCount: clampFreeIngredientCount(event.target.valueAsNumber) })} />
      </label>
      <p id={`${id}-free-help`} className="min-w-0 flex-1 basis-64 text-[12px] text-text-muted">
        {freeCounts.length > 0
          ? "No se usa: los cupos «Gratis» por grupo reemplazan al N global."
          : "No se cobran los N ingredientes más baratos, repartidos entre todos los grupos. Un cupo por grupo lo reemplaza."}
      </p>
    </div>}
    {groups.length === 0
      ? <p role="status" className="text-[13px] text-text-muted">Asigna grupos de modificadores al producto para elegir su receta u opciones de la orden.</p>
      : <div className="grid gap-3">
        {groups.map((group) => {
          // A custom pizza chooses every group at order time.
          const chosenAtOrder = custom || orderChoice.has(group.groupId);
          return <section key={group.groupId} className="overflow-hidden rounded-xl border border-border bg-surface">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-accent-soft/60 px-4 py-3">
              <h4 className="font-heading text-[15px] font-bold text-text">{groupName(group)}</h4>
              <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                {chosenAtOrder && <label className="flex min-h-11 items-center gap-1.5 text-[12px] font-semibold text-text-muted">
                  <span>Gratis</span>
                  {freeInput(group)}
                </label>}
                {!custom && <label className="flex min-h-11 items-center gap-2 text-[12px] font-semibold text-text">
                  <input type="checkbox" className="size-5 accent-accent" disabled={!canManage} checked={chosenAtOrder}
                    onChange={(event) => onChange(togglePizzaOrderChoiceGroup(product, group.groupId, event.target.checked))} />
                  Elegir en la orden
                </label>}
              </div>
            </div>
            <div className="grid gap-3 p-3 sm:p-4">
              {chosenAtOrder && <div className="rounded-lg bg-accent-soft/40 px-3 py-2">
                <p className="text-[12px] text-text-muted">
                  {group.minimumQuantity > 0
                    ? `Obligatorio: el operador debe elegir al menos ${group.minimumQuantity}${group.maximumQuantity === group.minimumQuantity ? "" : group.maximumQuantity > 0 ? ` (máx ${group.maximumQuantity})` : ""} al pedir.`
                    : `Opcional: el operador elige hasta ${group.maximumQuantity === 0 ? "cualquier cantidad" : group.maximumQuantity} al pedir.`}
                  {!custom && baseGroupHasRecipe(defaults, group) ? " Los ingredientes marcados abajo en la receta ya van incluidos; las demás opciones son seleccionables." : ""}
                </p>
              </div>}
              <OptionCheckTileGrid>
                {group.options.map((option) => custom
                  ? <OptionCheckTile key={option.optionId} option={option} supabaseUrl={supabaseUrl} currency={currency} />
                  : <OptionCheckTile key={option.optionId} option={option} supabaseUrl={supabaseUrl}
                    checked={defaults.includes(option.optionId)} disabled={!canManage}
                    onCheckedChange={() => onChange(togglePizzaRecipeOption(product, option.optionId))} />)}
              </OptionCheckTileGrid>
            </div>
          </section>;
        })}
        {!custom && baseGroupSet.size === 0 && orderChoice.size === 0 && <p className="text-[12px] text-text-muted">Marca los ingredientes de la receta o activa «Elegir en la orden» en al menos un grupo.</p>}
      </div>}
    {!custom && groups.length > 0 && <section className="grid gap-3" aria-label="Elecciones">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h4 className="font-heading text-[15px] font-bold text-text">Elecciones al pedir</h4>
          <p className={hint}>Alternativas entre ingredientes que no son fijos, por ejemplo «uno u otro».</p>
        </div>
        <button type="button" className={uiButton("secondary")} disabled={!canManage || choices.length >= MENU_PIZZA_MAX_RECIPE_CHOICES}
          onClick={() => onChange(addRecipeChoice(product))}>Agregar elección</button>
      </div>
      {choices.map((choice, index) => {
        const names = choice.optionIds.flatMap((optionId) => optionNames.get(optionId) ?? []);
        const title = `Elección ${index + 1}${names.length === 0 ? "" : `: ${names.join(" / ")}`}`;
        const usedElsewhere = new Set(choices.flatMap((other, position) => position === index ? [] : other.optionIds));
        return <section key={index} className="overflow-hidden rounded-xl border border-border bg-surface" aria-label={title}>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 bg-accent-soft/60 px-4 py-2">
            <h5 className="min-w-0 flex-1 basis-48 break-words font-heading text-[14px] font-bold text-text">{title}</h5>
            <label className="flex min-h-11 items-center gap-1.5 text-[12px] font-semibold text-text">
              <span>Se eligen</span>
              <input type="number" inputMode="numeric" min={1} max={Math.max(1, choice.optionIds.length - 1)} step={1}
                className={compactNumberClass} disabled={!canManage} value={choice.pick}
                onChange={(event) => onChange(updateRecipeChoice(product, index, { pick: event.target.valueAsNumber }))} />
            </label>
            <div className="flex gap-1" role="group" aria-label={`${title}: obligatoriedad`}>
              {([["Obligatoria", true], ["Opcional", false]] as const).map(([label, required]) => <button key={label} type="button"
                disabled={!canManage} aria-pressed={choice.required === required}
                className={uiOption(choice.required === required, "px-3")}
                onClick={() => onChange(updateRecipeChoice(product, index, { required }))}>{label}</button>)}
            </div>
            <button type="button" className={uiButton("secondary")} disabled={!canManage}
              onClick={() => onChange(removeRecipeChoice(product, index))}>Quitar elección</button>
          </div>
          <div className="p-3 sm:p-4">
            <OptionCheckTileGrid>
              {alternatives.filter((option) => !usedElsewhere.has(option.optionId)).map((option) =>
                <OptionCheckTile key={option.optionId} option={option} supabaseUrl={supabaseUrl}
                  checked={choice.optionIds.includes(option.optionId)}
                  disabled={!canManage || (choice.optionIds.length >= MENU_PIZZA_MAX_RECIPE_CHOICE_OPTIONS && !choice.optionIds.includes(option.optionId))}
                  onCheckedChange={() => onChange(toggleRecipeChoiceOption(product, index, option.optionId))} />)}
            </OptionCheckTileGrid>
          </div>
        </section>;
      })}
    </section>}
    {issue !== null && <p role="alert" className="text-[13px] font-medium text-error">{issue}</p>}
    {onCancel !== undefined && <div className="flex justify-end">
      <button type="button" className={uiButton("secondary")} disabled={!canManage} onClick={onCancel}>Cancelar</button>
    </div>}
  </div>;
}

function baseGroupHasRecipe(defaults: readonly string[], group: MenuModifierGroupV1): boolean {
  const ids = new Set(group.options.map((option) => option.optionId));
  return defaults.some((optionId) => ids.has(optionId));
}
