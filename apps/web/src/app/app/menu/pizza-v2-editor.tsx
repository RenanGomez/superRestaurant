"use client";

import { MENU_PIZZA_MAX_FREE_INGREDIENTS, MENU_PIZZA_MAX_GROUP_FREE_QUANTITY, type MenuModifierGroupV1, type MenuProductV1 } from "@super-restaurant/shared-types";
import { useId, type ReactNode } from "react";
import { MENU_FIELD_CONTROL_CLASS } from "../../../lib/menu-fields";
import {
  clampFreeIngredientCount, modifierGroupFreeQuantity, pizzaProductIssue, setModifierGroupFreeQuantity,
  setPizzaCustomizeAtOrder, togglePizzaOrderChoiceGroup, togglePizzaRecipeOption, withImplicitPizzaConfig,
} from "../../../lib/menu-pizza";
import { uiButton } from "../../../lib/ui-classes";
import { OptionCheckTile, OptionCheckTileGrid } from "./option-check-tile";

const checkRow = "flex min-h-11 items-center gap-2 text-[14px] font-medium text-text";
const hint = "text-[13px] italic text-text-muted";

/**
 * Pizza V2 setup of one product. The assigned modifier groups are the available ingredients:
 * a specialty marks which of their options the recipe includes for free and may also mark groups
 * as chosen at order time (with a per-group free quota); checking "Personalizar durante la orden"
 * turns it into a custom pizza (recipe hidden, free N shown below).
 */
export function PizzaV2Editor({ canManage, groups, product, supabaseUrl, onCancel, onChange }: {
  readonly canManage: boolean;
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
  const issue = pizzaProductIssue(normalized, groups);
  const groupName = (group: MenuModifierGroupV1): string => group.name || "Grupo sin nombre";
  const orderChoice = new Set(product.orderChoiceGroupIds ?? []);
  const freeCounts = product.freeModifierGroupCounts ?? [];
  const baseGroupSet = new Set(product.baseGroupIds ?? []);
  const freeInput = (group: MenuModifierGroupV1): ReactNode => (
    <label className="flex min-h-11 items-center justify-between gap-2 text-[12px] text-text-muted">
      <span>Gratis en este grupo</span>
      <input type="number" inputMode="numeric" min={0} max={MENU_PIZZA_MAX_GROUP_FREE_QUANTITY} step={1}
        aria-label={`Opciones gratis de ${groupName(group)}`} value={modifierGroupFreeQuantity(product, group.groupId)}
        disabled={!canManage} className={`${MENU_FIELD_CONTROL_CLASS} w-24`}
        onChange={(event) => onChange(setModifierGroupFreeQuantity(product, group.groupId, event.target.valueAsNumber))} />
    </label>
  );
  return <div className="grid gap-4" data-testid="pizza-v2-editor">
    <h3 className="font-heading text-[18px] font-bold text-text">Receta de la especialidad</h3>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <label className={checkRow}>
        <input type="checkbox" className="size-5 accent-accent" disabled={!canManage} checked={custom}
          onChange={(event) => onChange(setPizzaCustomizeAtOrder(product, event.target.checked))} />
        Personalizar durante la orden
      </label>
      {!custom && <span aria-hidden="true" className="hidden h-6 w-px bg-border sm:block" />}
      <p className={`min-w-0 flex-1 ${hint}`}>
        {custom
          ? "Los ingredientes se eligen al tomar el pedido; configura cuántos ingredientes van gratis (N) o por grupo."
          : "Selecciona los ingredientes incluidos en el precio y, si quieres, marca grupos que se elijan al tomar el pedido."}
      </p>
    </div>
    {custom ? <div className="grid gap-3">
      <label className="grid max-w-xs gap-1.5" htmlFor={`${id}-free`}>
        <span className="flex min-h-5 items-center gap-1.5 text-[13px] font-medium leading-tight text-text">Ingredientes gratis (N)</span>
        <input id={`${id}-free`} type="number" inputMode="numeric" min={0} max={MENU_PIZZA_MAX_FREE_INGREDIENTS} step={1}
          className={MENU_FIELD_CONTROL_CLASS} disabled={!canManage} value={product.freeIngredientCount ?? 0}
          onChange={(event) => onChange({ ...product, freeIngredientCount: clampFreeIngredientCount(event.target.valueAsNumber) })} />
      </label>
      <p className="text-[12px] text-text-muted">Los primeros N ingredientes (los más baratos) no se cobran; N es uno solo y se reparte entre todos los grupos.</p>
      {freeCounts.length > 0 && <p className="text-[12px] text-text-muted">Tienes opciones gratis por grupo configuradas: esos cupos reemplazan al N global.</p>}
      {groups.length > 0 && <div className="grid gap-2 rounded-xl border border-border bg-bg/30 p-3">
        <h4 className="text-[13px] font-semibold text-text">Gratis por grupo (opcional)</h4>
        <p className="text-[12px] text-text-muted">Elige cuántas opciones de cada grupo van gratis en este producto. Al definir cupos por grupo, el N global ya no se usa.</p>
        {groups.map((group) => <div key={group.groupId} className="grid gap-1 rounded-lg border border-border bg-surface px-3 py-2">
          <span className="text-[13px] font-semibold text-text">{groupName(group)}</span>
          {freeInput(group)}
        </div>)}
      </div>}
      <p className="text-[12px] text-text-muted">Este producto no es una especialidad: los ingredientes se eligen al tomar el pedido.</p>
    </div> : groups.length === 0
      ? <p role="status" className="text-[13px] text-text-muted">Asigna grupos de modificadores al producto para elegir su receta u opciones de la orden.</p>
      : <div className="grid gap-3">
        {groups.map((group) => {
          const chosenAtOrder = orderChoice.has(group.groupId);
          return <section key={group.groupId} className="overflow-hidden rounded-xl border border-border bg-surface">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-accent-soft/60 px-4 py-3">
              <h4 className="font-heading text-[15px] font-bold text-text">{groupName(group)}</h4>
              <label className="flex min-h-11 items-center gap-2 text-[12px] font-semibold text-text">
                <input type="checkbox" className="size-5 accent-accent" disabled={!canManage} checked={chosenAtOrder}
                  onChange={(event) => onChange(togglePizzaOrderChoiceGroup(product, group.groupId, event.target.checked))} />
                Elegir en la orden
              </label>
            </div>
            <div className="grid gap-3 p-3 sm:p-4">
              {chosenAtOrder && <div className="grid gap-1 rounded-lg bg-accent-soft/40 px-3 py-2">
                <p className="text-[12px] text-text-muted">
                  {group.minimumQuantity > 0
                    ? `Obligatorio: el operador debe elegir al menos ${group.minimumQuantity}${group.maximumQuantity === group.minimumQuantity ? "" : group.maximumQuantity > 0 ? ` (máx ${group.maximumQuantity})` : ""} al pedir.`
                    : `Opcional: el operador elige hasta ${group.maximumQuantity === 0 ? "cualquier cantidad" : group.maximumQuantity} al pedir.`}
                  {baseGroupHasRecipe(defaults, group) ? " Los ingredientes marcados abajo en la receta ya van incluidos; las demás opciones son seleccionables." : ""}
                </p>
                {freeInput(group)}
              </div>}
              <OptionCheckTileGrid>
                {group.options.map((option) => <OptionCheckTile key={option.optionId} option={option} supabaseUrl={supabaseUrl}
                  checked={!custom && defaults.includes(option.optionId)} disabled={!canManage || custom}
                  onCheckedChange={() => onChange(togglePizzaRecipeOption(product, option.optionId))} />)}
              </OptionCheckTileGrid>
            </div>
          </section>;
        })}
        {baseGroupSet.size === 0 && orderChoice.size === 0 && <p className="text-[12px] text-text-muted">Marca los ingredientes de la receta o activa «Elegir en la orden» en al menos un grupo.</p>}
      </div>}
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
