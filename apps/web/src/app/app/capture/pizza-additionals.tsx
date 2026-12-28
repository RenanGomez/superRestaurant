"use client";

/** Step 2 of the pizza sheet. Whole-pizza groups and the product's ordinary groups are drawn by the same pieces. */
import type { MenuModifierGroupV1, MenuModifierOptionV1 } from "@super-restaurant/shared-types";
import type { ReactNode } from "react";
import { formatMinorUnits } from "../../../lib/branch-order-work-tray";
import { allocateGroupFreeQuota } from "../../../lib/capture-selection";
import { OptionSearch } from "./option-search";
import { PizzaWedgeIcon } from "./pizza-icons";
import { GroupBowlIcon, OptionThumb, PickBadge, pickCard, PickControls, pickStretch, selectionHint } from "./sheet-parts";

export interface AdditionalOptionView {
  readonly option: MenuModifierOptionV1;
  readonly selected: boolean;
  readonly count: number;
  readonly repeatable: boolean;
  /** Price hint, `null` when the option shows none. */
  readonly text: string | null;
  readonly disabled: boolean;
  readonly addDisabled: boolean;
  readonly removeDisabled: boolean;
  readonly onPress: () => void;
  readonly onStep: (delta: -1 | 1) => void;
}

export interface AdditionalGroupView {
  readonly group: MenuModifierGroupV1;
  readonly hint: string;
  readonly notice: string | null;
  readonly options: readonly AdditionalOptionView[];
  readonly disabled: boolean;
  /** Takes off everything chosen in the group. */
  readonly onClear: () => void;
}

/** An ordinary (non pizza) group of the product. */
export function ordinaryGroupView({ group, chosen, freeQuota, currency, disabled, onStep, onClear }: {
  readonly group: MenuModifierGroupV1;
  readonly chosen: readonly string[];
  readonly freeQuota: number;
  readonly currency: string;
  readonly disabled: boolean;
  readonly onStep: (group: MenuModifierGroupV1, optionId: string, maximumQuantity: number | null, delta: -1 | 1) => void;
  readonly onClear: () => void;
}): AdditionalGroupView {
  const allocation = allocateGroupFreeQuota(group, chosen, freeQuota);
  return {
    group,
    hint: `${selectionHint(group)}${freeQuota > 0 ? ` · ${freeQuota} incluidos` : ""}`,
    notice: null,
    disabled,
    onClear,
    options: group.options.map((option) => {
      const count = chosen.filter((id) => id === option.optionId).length;
      const repeatable = (group.maximumQuantity === 0 || group.maximumQuantity > 1) && (option.maximumQuantity === null || option.maximumQuantity > 1);
      const full = group.maximumQuantity > 1 && chosen.length >= group.maximumQuantity;
      const text = option.unitPriceMinor <= 0 ? null
        : count > 0 && (allocation.freeUnitsByOption.get(option.optionId) ?? 0) >= count ? "Incluido"
          : count === 0 && freeQuota > 0 && !allocation.quotaExhausted && option.alwaysCharged !== true ? formatMinorUnits(0, currency)
            : `+${formatMinorUnits(option.unitPriceMinor, currency)}`;
      const step = (delta: -1 | 1): void => onStep(group, option.optionId, option.maximumQuantity, delta);
      return { option, count, repeatable, text, selected: count > 0,
        disabled: disabled || !option.active || (count === 0 && full),
        addDisabled: disabled || !option.active || full || (option.maximumQuantity !== null && count >= option.maximumQuantity),
        removeDisabled: disabled,
        onPress: () => step(repeatable && count > 0 ? -1 : 1),
        onStep: step };
    }),
  };
}

const absenceLabel = (name: string): string => name.trim().toLocaleLowerCase("es-MX").startsWith("orilla")
  ? "Sin orilla adicional" : `Sin ${name.trim().toLocaleLowerCase("es-MX")}`;

// Screens with little height (operator laptop): smaller photos and, for compact groups, photo beside the text.
const largeCard = "flex-col gap-1 [@media(min-width:640px)_and_(max-height:760px)]:p-1";
const largeFrame = "relative flex h-[8.5rem] w-full overflow-hidden rounded-lg [@media(max-height:760px)]:h-[5.5rem]";
const compactCard = "flex-col gap-1.5 [@media(min-width:640px)_and_(max-height:760px)]:flex-row [@media(min-width:640px)_and_(max-height:760px)]:items-stretch";
const compactFrame = "relative flex h-24 w-full shrink-0 [@media(min-width:640px)_and_(max-height:760px)]:size-20 [@media(min-width:640px)_and_(max-height:760px)]:self-center";

/** Single pick of a group: photo on top, name and price centered below. */
function LargeCard({ name, imagePath, supabaseUrl, text, selected, disabled, onClick, zoom = false }: {
  readonly name: string;
  readonly imagePath: string | null;
  readonly supabaseUrl: string;
  readonly text: string | null;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly onClick: () => void;
  /** Enlarges a photo whose own background would show in the corners. */
  readonly zoom?: boolean;
}) {
  return <div className={`${pickCard(selected, disabled)} ${largeCard}`}>
    <span className={largeFrame}>
      <OptionThumb imagePath={imagePath} name={name} supabaseUrl={supabaseUrl} variant="media"
        className={zoom ? "size-full scale-150 bg-bg/40 object-cover" : "size-full bg-bg/40 object-cover"} />
    </span>
    <button type="button" aria-pressed={selected} disabled={disabled} onClick={onClick} className={`w-full text-center ${pickStretch}`}>
      <span className="block break-words text-sm font-bold leading-tight">{name}</span>
      {text !== null && <span className="block text-xs text-text-muted">{text}</span>}
    </button>
    {selected && <PickBadge name={name} />}
  </div>;
}

function CompactCard({ view, supabaseUrl }: { readonly view: AdditionalOptionView; readonly supabaseUrl: string }) {
  const { option, selected, repeatable } = view;
  const stepper = selected && repeatable
    ? { count: view.count, addDisabled: view.addDisabled, removeDisabled: view.removeDisabled, onStep: view.onStep } : undefined;
  return <div className={`${pickCard(selected, view.disabled)} ${compactCard}`}>
    <span className={compactFrame}>
      <OptionThumb imagePath={option.imagePath} name={option.name} supabaseUrl={supabaseUrl} variant="media" className="size-full bg-bg/40 object-contain" />
      {selected && <PickBadge name={option.name} stepper={stepper} />}
    </span>
    <div className="flex min-w-0 flex-1 flex-col">
      <button type="button" aria-pressed={selected} disabled={view.disabled} onClick={view.onPress} className={`w-full text-left ${pickStretch}`}>
        <span className="block break-words text-[13px] font-bold leading-tight">{option.name}</span>
        {view.text !== null && <span className="block text-xs text-text-muted">{view.text}</span>}
      </button>
      <div className="mt-auto flex">
        <PickControls name={option.name} selected={selected} stepper={stepper} />
      </div>
    </div>
  </div>;
}

export function PizzaAdditionals({ groups, productImagePath, supabaseUrl }: {
  readonly groups: readonly AdditionalGroupView[];
  /** Photo of the pizza itself, used by the «without» card. */
  readonly productImagePath: string | null;
  readonly supabaseUrl: string;
}): ReactNode {
  return <div className="grid gap-3 [@media(max-height:760px)]:gap-2">
    <h3 data-step-focus tabIndex={-1} className="flex flex-wrap items-baseline gap-x-2 rounded font-heading text-xl font-bold leading-tight text-text focus-visible:outline-2 focus-visible:outline-accent">
      Adicionales <span className="font-sans text-sm font-semibold text-text-muted">· Para toda la pizza</span>
    </h3>
    {groups.length === 0 && <p className="text-sm text-text-muted">Esta pizza no tiene adicionales.</p>}
    {groups.map(({ group, hint, notice, options, disabled, onClear }) => {
      const name = group.name || "Opciones";
      const single = group.maximumQuantity === 1;
      const none = !options.some((view) => view.selected);
      return <section key={group.groupId} aria-label={name} className="grid content-start gap-2 rounded-2xl border border-border bg-surface p-2.5 [@media(max-height:760px)]:gap-1.5 [@media(max-height:760px)]:p-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent [@media(max-height:760px)]:size-7">
            {single ? <PizzaWedgeIcon /> : <GroupBowlIcon />}
          </span>
          <h4 className="font-heading text-lg font-bold leading-tight text-text">{name}</h4>
          <p className="text-xs text-text-muted">· {hint}</p>
        </div>
        {notice !== null && <p role="status" className="rounded-lg border border-error/50 bg-error-bg px-3 py-2 text-sm font-semibold text-error">{notice}</p>}
        <OptionSearch options={options.map((view) => ({ name: view.option.name, view }))} label={name}>{(visible) => single
          ? <div className="grid gap-2 sm:grid-cols-3">
            {group.minimumQuantity === 0 && <LargeCard name={absenceLabel(name)} imagePath={productImagePath} supabaseUrl={supabaseUrl}
              text="Sin cargo" zoom selected={none} disabled={disabled} onClick={() => { if (!none) onClear(); }} />}
            {visible.map(({ view }) => <LargeCard key={view.option.optionId} name={view.option.name} imagePath={view.option.imagePath}
              supabaseUrl={supabaseUrl} text={view.text} selected={view.selected} disabled={view.disabled} onClick={view.onPress} />)}
          </div>
          : <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {visible.map(({ view }) => <CompactCard key={view.option.optionId} view={view} supabaseUrl={supabaseUrl} />)}
          </div>}</OptionSearch>
      </section>;
    })}
  </div>;
}
