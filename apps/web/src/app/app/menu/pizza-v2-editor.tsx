"use client";

import { MENU_PIZZA_MAX_FREE_INGREDIENTS, type MenuModifierGroupV1, type MenuProductV1 } from "@super-restaurant/shared-types";
import { useId, type ReactNode } from "react";
import { MENU_FIELD_CONTROL_CLASS } from "../../../lib/menu-fields";
import { clampFreeIngredientCount, pizzaProductIssue, setPizzaCustomizeAtOrder, togglePizzaRecipeOption, withImplicitPizzaConfig } from "../../../lib/menu-pizza";
import { uiButton } from "../../../lib/ui-classes";
import { OptionCheckTile, OptionCheckTileGrid } from "./option-check-tile";

const checkRow = "flex min-h-11 items-center gap-2 text-[14px] font-medium text-text";
const hint = "text-[13px] italic text-text-muted";

/**
 * Pizza V2 setup of one product. The assigned modifier groups are the available ingredients:
 * a specialty marks which of their options the recipe includes for free; checking
 * "Personalizar durante la orden" turns it into a custom pizza (recipe hidden, free N shown below).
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
    <h3 className="font-heading text-[18px] font-bold text-text">Receta de la especialidad</h3>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <label className={checkRow}>
        <input type="checkbox" className="size-5 accent-accent" disabled={!canManage} checked={customize}
          onChange={(event) => onChange(setPizzaCustomizeAtOrder(product, event.target.checked))} />
        Personalizar durante la orden
      </label>
      {!customize && <span aria-hidden="true" className="hidden h-6 w-px bg-border sm:block" />}
      <p className={`min-w-0 flex-1 ${hint}`}>
        {customize
          ? "Los ingredientes se eligen al tomar el pedido; configura cuántos ingredientes van gratis (N)."
          : "Selecciona los ingredientes incluidos en el precio. Las demás opciones se ofrecerán como extras cobrados."}
      </p>
    </div>
    {customize ? <div className="grid gap-3">
      <label className="grid max-w-xs gap-1.5" htmlFor={`${id}-free`}>
        <span className="flex min-h-5 items-center gap-1.5 text-[13px] font-medium leading-tight text-text">Ingredientes gratis (N)</span>
        <input id={`${id}-free`} type="number" inputMode="numeric" min={0} max={MENU_PIZZA_MAX_FREE_INGREDIENTS} step={1}
          className={MENU_FIELD_CONTROL_CLASS} disabled={!canManage} value={product.freeIngredientCount ?? 0}
          onChange={(event) => onChange({ ...product, freeIngredientCount: clampFreeIngredientCount(event.target.valueAsNumber) })} />
      </label>
      <p className="text-[12px] text-text-muted">Los primeros N ingredientes (los más baratos) no se cobran; N es uno solo y se reparte entre todos los grupos.</p>
      <p className="text-[12px] text-text-muted">Este producto no es una especialidad: los ingredientes se eligen al tomar el pedido.</p>
    </div> : groups.length === 0
      ? <p role="status" className="text-[13px] text-text-muted">Asigna grupos de modificadores al producto para elegir su receta.</p>
      : <div className="grid gap-3">
        {groups.map((group) => <section key={group.groupId} className="overflow-hidden rounded-xl border border-border bg-surface">
          <div className="bg-accent-soft/60 px-4 py-3">
            <h4 className="font-heading text-[15px] font-bold text-text">{groupName(group)}</h4>
          </div>
          <div className="p-3 sm:p-4">
            <OptionCheckTileGrid>
              {group.options.map((option) => <OptionCheckTile key={option.optionId} option={option} supabaseUrl={supabaseUrl}
                checked={!customize && defaults.includes(option.optionId)} disabled={!canManage || customize}
                onCheckedChange={() => onChange(togglePizzaRecipeOption(product, option.optionId))} />)}
            </OptionCheckTileGrid>
          </div>
        </section>)}
      </div>}
    {issue !== null && <p role="alert" className="text-[13px] font-medium text-error">{issue}</p>}
    {onCancel !== undefined && <div className="flex justify-end">
      <button type="button" className={uiButton("secondary")} disabled={!canManage} onClick={onCancel}>Cancelar</button>
    </div>}
  </div>;
}
