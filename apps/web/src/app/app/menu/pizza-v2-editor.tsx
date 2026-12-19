"use client";

import { MENU_PIZZA_MAX_FREE_INGREDIENTS, type MenuModifierGroupV1, type MenuProductV1 } from "@super-restaurant/shared-types";
import { useId, type ReactNode } from "react";
import { MENU_FIELD_CONTROL_CLASS, MENU_FIELD_LABEL_CLASS } from "../../../lib/menu-fields";
import { clampFreeIngredientCount, pizzaProductIssue, setPizzaCustomizeAtOrder, togglePizzaRecipeOption, withImplicitPizzaConfig } from "../../../lib/menu-pizza";
import { uiButton } from "../../../lib/ui-classes";
import { OptionCheckTile, OptionCheckTileGrid } from "./option-check-tile";

const checkRow = "flex min-h-11 items-center gap-2 text-[12px] font-medium";
const hint = "text-[12px] text-text-muted";

/**
 * Pizza V2 setup of one product. The assigned modifier groups are the available ingredients:
 * a specialty marks which of their options the recipe includes for free; checking
 * «Personalizar durante la orden» turns it into a custom pizza (recipe hidden, free N shown below).
 * Charged extras are implicit (every active option not in the recipe), so they are not configured here.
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
  const customize = product.pizzaMode === "custom";
  const normalized = withImplicitPizzaConfig(product, groups);
  const issue = pizzaProductIssue(normalized, groups);
  const groupName = (group: MenuModifierGroupV1): string => group.name || "Grupo sin nombre";
  return <div className="grid gap-4" data-testid="pizza-v2-editor">
    <fieldset className="grid gap-2">
      <legend className={MENU_FIELD_LABEL_CLASS}>Receta de la especialidad</legend>
      <label className={checkRow}>
        <input type="checkbox" className="size-5 accent-accent" disabled={!canManage} checked={customize}
          onChange={(event) => onChange(setPizzaCustomizeAtOrder(product, event.target.checked))} />
        Personalizar durante la orden
      </label>
      {customize ? <>
        <label className="grid max-w-xs gap-1" htmlFor={`${id}-free`}>
          <span className={MENU_FIELD_LABEL_CLASS}>Ingredientes gratis (N)</span>
          <input id={`${id}-free`} type="number" inputMode="numeric" min={0} max={MENU_PIZZA_MAX_FREE_INGREDIENTS} step={1}
            className={MENU_FIELD_CONTROL_CLASS} disabled={!canManage} value={product.freeIngredientCount ?? 0}
            onChange={(event) => onChange({ ...product, freeIngredientCount: clampFreeIngredientCount(event.target.valueAsNumber) })} />
          <span className={hint}>Los primeros N ingredientes (los más baratos) no se cobran; N es uno solo y se reparte entre todos los grupos.</span>
        </label>
        <p className={hint}>Este producto no es una especialidad: los ingredientes se eligen al tomar el pedido.</p>
      </> : <>
        <p className={hint}>Marca los ingredientes que la especialidad trae incluidos en el precio. Las demás opciones activas de los grupos asignados se ofrecerán como extras cobrados.</p>
        {groups.length === 0
          ? <p role="status" className={hint}>Asigna grupos de modificadores al producto para elegir su receta.</p>
          : groups.map((group) => <div key={group.groupId} className="grid gap-2">
            <h4 className="text-[12px] font-semibold">{groupName(group)}</h4>
            <OptionCheckTileGrid>
              {group.options.map((option) => <OptionCheckTile key={option.optionId} option={option} supabaseUrl={supabaseUrl}
                checked={!customize && defaults.includes(option.optionId)} disabled={!canManage || customize}
                onCheckedChange={() => onChange(togglePizzaRecipeOption(product, option.optionId))} />)}
            </OptionCheckTileGrid>
          </div>)}
      </>}
    </fieldset>
    {issue !== null && <p role="alert" className="text-[12px] text-error">{issue}</p>}
    {onCancel !== undefined && <div className="flex justify-end">
      <button type="button" className={uiButton("secondary")} disabled={!canManage} onClick={onCancel}>Cancelar</button>
    </div>}
  </div>;
}
