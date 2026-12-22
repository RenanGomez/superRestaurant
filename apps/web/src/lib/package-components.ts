import type { MenuModifierGroupV1, MenuProductV1 } from "@super-restaurant/shared-types";
import { groupsForProduct } from "./menu-groups";
import { freeGroupQuantityMap } from "./menu-packages";

/** Package slot options carry the component product's trimmed name (max 80, "Producto" fallback). */
export const PACKAGE_COMPONENT_OPTION_NAME_MAX = 80;

export function packageComponentOptionName(name: string): string {
  const trimmed = name.trim();
  return (trimmed === "" ? "Producto" : trimmed).slice(0, PACKAGE_COMPONENT_OPTION_NAME_MAX);
}

/**
 * Free quotas of a component product's own modifier groups. Per-group quotas win; legacy pizza
 * products without them map their global `freeIngredientCount` to their first base group, matching
 * the API and SQL confirmation.
 */
export function componentFreeGroupQuotaMap(product: MenuProductV1): ReadonlyMap<string, number> {
  const quotas = new Map(freeGroupQuantityMap(product));
  const perGroup = product.freeModifierGroupCounts ?? [];
  const legacyFree = product.freeIngredientCount ?? 0;
  if (perGroup.length === 0 && product.pizzaMode !== undefined && legacyFree > 0) {
    const firstBaseGroup = product.baseGroupIds?.[0] ?? (product.baseGroupId == null ? undefined : product.baseGroupId);
    if (firstBaseGroup !== undefined) {
      quotas.set(firstBaseGroup, Math.max(quotas.get(firstBaseGroup) ?? 0, legacyFree));
    }
  }
  return quotas;
}

/** One selected component slot resolved to its real catalog product. */
export interface SelectedPackageComponent {
  readonly slot: NonNullable<MenuProductV1["package"]>["slots"][number];
  readonly slotGroup: MenuModifierGroupV1;
  readonly optionId: string;
  readonly product: MenuProductV1;
}

/**
 * Resolves each package slot's single selected option to its component product. Generated slot
 * options are stored unordered by id in the catalog, so the product is matched by the same name
 * the package builder wrote into the option, within the slot's own product allowlist.
 */
export function selectedPackageComponents(
  product: MenuProductV1,
  catalogProducts: readonly MenuProductV1[],
  catalogGroups: readonly MenuModifierGroupV1[],
  selections: Readonly<Record<string, readonly string[]>>,
): readonly SelectedPackageComponent[] {
  const config = product.package;
  if (config === undefined) return [];
  const productsById = new Map(catalogProducts.map((candidate) => [candidate.productId, candidate]));
  const groupsById = new Map(catalogGroups.map((group) => [group.groupId, group]));
  const selected: SelectedPackageComponent[] = [];
  for (const slot of config.slots) {
    const slotGroup = groupsById.get(slot.groupId);
    if (slotGroup === undefined || !slotGroup.active) continue;
    const chosen = selections[slot.groupId] ?? [];
    if (chosen.length !== 1) continue;
    const option = slotGroup.options.find((candidate) => candidate.optionId === chosen[0] && candidate.active);
    if (option === undefined) continue;
    let component: MenuProductV1 | undefined;
    for (const productId of slot.productIds) {
      const candidate = productsById.get(productId);
      if (candidate === undefined || !candidate.active || candidate.package !== undefined) continue;
      if (packageComponentOptionName(candidate.name) === option.name) {
        component = candidate;
        break;
      }
    }
    if (component !== undefined) selected.push({ optionId: option.optionId, product: component, slot, slotGroup });
  }
  return selected;
}

/**
 * Resolves every package slot option to its component product's photo (keyed `groupId:optionId`).
 * Generated slot options do not carry an image of their own; the catalog product does.
 */
export function packageSlotOptionImagePaths(
  product: MenuProductV1,
  catalogProducts: readonly MenuProductV1[],
  catalogGroups: readonly MenuModifierGroupV1[],
): ReadonlyMap<string, string | null> {
  const paths = new Map<string, string | null>();
  const config = product.package;
  if (config === undefined) return paths;
  const productsById = new Map(catalogProducts.map((candidate) => [candidate.productId, candidate]));
  const groupsById = new Map(catalogGroups.map((group) => [group.groupId, group]));
  for (const slot of config.slots) {
    const slotGroup = groupsById.get(slot.groupId);
    if (slotGroup === undefined) continue;
    for (const option of slotGroup.options) {
      for (const productId of slot.productIds) {
        const candidate = productsById.get(productId);
        if (candidate === undefined || !candidate.active || candidate.package !== undefined) continue;
        if (packageComponentOptionName(candidate.name) !== option.name) continue;
        paths.set(`${slotGroup.groupId}:${option.optionId}`, candidate.imagePath);
        break;
      }
    }
  }
  return paths;
}

export interface EffectivePackageGroup {
  readonly group: MenuModifierGroupV1;
  /** Effective free quota: the larger of the package quota and any selected component's quota. */
  readonly quota: number;
  readonly packageQuota: number;
  readonly componentQuota: number;
  /** Selected component products that configure this group. */
  readonly componentProductIds: readonly string[];
  readonly isPackageGroup: boolean;
  readonly isSlotGroup: boolean;
}

/**
 * The modifier groups a package line can configure: the package's own groups plus the groups of its
 * selected component products, deduplicated by group id. A group shared by package and component
 * appears once and keeps the larger free quota. Order: package groups first, then component groups
 * in slot/component order.
 */
export function effectivePackageGroups(
  product: MenuProductV1,
  catalogProducts: readonly MenuProductV1[],
  catalogGroups: readonly MenuModifierGroupV1[],
  selections: Readonly<Record<string, readonly string[]>>,
): readonly EffectivePackageGroup[] {
  if (product.package === undefined) return [];
  const groupsById = new Map(catalogGroups.map((group) => [group.groupId, group]));
  const packageGroups = groupsForProduct(product, catalogGroups);
  const packageQuotaMap = freeGroupQuantityMap(product);
  const slotGroupIds = new Set(product.package.slots.map((slot) => slot.groupId));

  interface ComponentOwner {
    readonly group: MenuModifierGroupV1;
    readonly productIds: string[];
    componentQuota: number;
  }
  const owners = new Map<string, ComponentOwner>();
  for (const component of selectedPackageComponents(product, catalogProducts, catalogGroups, selections)) {
    const quotas = componentFreeGroupQuotaMap(component.product);
    for (const groupId of component.product.modifierGroupIds ?? []) {
      const group = groupsById.get(groupId);
      if (group === undefined || !group.active) continue;
      const existing = owners.get(groupId);
      const quota = quotas.get(groupId) ?? 0;
      if (existing === undefined) {
        owners.set(groupId, { componentQuota: quota, group, productIds: [component.product.productId] });
      } else {
        existing.componentQuota = Math.max(existing.componentQuota, quota);
        if (!existing.productIds.includes(component.product.productId)) existing.productIds.push(component.product.productId);
      }
    }
  }

  const effective: EffectivePackageGroup[] = [];
  const included = new Set<string>();
  for (const group of packageGroups) {
    if (included.has(group.groupId)) continue;
    included.add(group.groupId);
    const owner = owners.get(group.groupId);
    const packageQuota = packageQuotaMap.get(group.groupId) ?? 0;
    const componentQuota = owner?.componentQuota ?? 0;
    effective.push({
      componentProductIds: owner?.productIds ?? [],
      componentQuota,
      group,
      isPackageGroup: true,
      isSlotGroup: slotGroupIds.has(group.groupId),
      packageQuota,
      quota: Math.max(packageQuota, componentQuota),
    });
  }
  for (const [groupId, owner] of owners) {
    if (included.has(groupId)) continue;
    included.add(groupId);
    effective.push({
      componentProductIds: owner.productIds,
      componentQuota: owner.componentQuota,
      group: owner.group,
      isPackageGroup: false,
      isSlotGroup: false,
      packageQuota: 0,
      quota: owner.componentQuota,
    });
  }
  return effective;
}

/** The quota that actually applies (priced options only, matching the free-quota panel). */
export function effectiveGroupQuota(entry: EffectivePackageGroup): number {
  return entry.quota > 0 && entry.group.options.some((option) => option.active && option.unitPriceMinor > 0)
    ? entry.quota
    : 0;
}

/** Required single-choice groups whose only active option is the obvious pick (e.g. a one-product slot). */
export function autoSelectSingleChoiceGroups(
  packageGroups: readonly MenuModifierGroupV1[],
  selections: Readonly<Record<string, readonly string[]>>,
): Readonly<Record<string, readonly string[]>> {
  let next: Record<string, readonly string[]> | undefined;
  for (const group of packageGroups) {
    if (!group.active || group.minimumQuantity !== 1 || group.maximumQuantity !== 1) continue;
    if ((next ?? selections)[group.groupId]?.length) continue;
    const activeOptions = group.options.filter((option) => option.active);
    if (activeOptions.length !== 1) continue;
    next ??= { ...selections };
    next[group.groupId] = [activeOptions[0]!.optionId];
  }
  return next ?? selections;
}

/** Drops selections that no longer belong to an effective package group (e.g. after switching a component). */
export function prunePackageSelections(
  product: MenuProductV1,
  catalogProducts: readonly MenuProductV1[],
  catalogGroups: readonly MenuModifierGroupV1[],
  selections: Readonly<Record<string, readonly string[]>>,
): Readonly<Record<string, readonly string[]>> {
  if (product.package === undefined) return selections;
  const allowed = new Set(effectivePackageGroups(product, catalogProducts, catalogGroups, selections)
    .map((entry) => entry.group.groupId));
  const entries = Object.entries(selections);
  if (entries.every(([groupId]) => allowed.has(groupId))) return selections;
  return Object.fromEntries(entries.filter(([groupId]) => allowed.has(groupId)));
}
