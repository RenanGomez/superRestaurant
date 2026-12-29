import type { MenuCatalogV1, MenuModifierGroupV1, MenuProductV1 } from "@super-restaurant/shared-types";
import type { ValidatedMenuCatalog } from "@super-restaurant/domain";
import { toDomainMenuCatalog } from "./menu-catalog-domain.js";

const PRODUCT_OPTION_NAME_MAX = 80;

interface ModifierGroupDraftLike {
  readonly groupId: string;
  readonly selections: readonly { readonly optionId: string; readonly quantity: number }[];
}

interface PackageLineLike {
  readonly productId: string;
  readonly modifierGroups: readonly ModifierGroupDraftLike[];
  readonly fraction?: unknown;
}

function packageOptionName(name: string): string {
  const trimmed = name.trim();
  return (trimmed === "" ? "Producto" : trimmed).slice(0, PRODUCT_OPTION_NAME_MAX);
}

function assignedGroupIds(product: MenuProductV1, catalog: MenuCatalogV1): readonly string[] {
  if (product.modifierGroupIds !== undefined) return product.modifierGroupIds;
  return catalog.modifierGroups.filter((group) => group.productId === product.productId).map((group) => group.groupId);
}

/**
 * Free quotas of a product's own groups. Per-group quotas win; a legacy pizza product without
 * them maps its global `freeIngredientCount` to its first base group. Mirrors the web preview and
 * the SQL confirmation function.
 */
function freeGroupQuotas(product: MenuProductV1): Map<string, number> {
  const quotas = new Map<string, number>();
  for (const entry of product.package?.freeGroups ?? []) {
    if (entry.freeQuantity > 0) quotas.set(entry.sourceGroupId, entry.freeQuantity);
  }
  for (const entry of product.freeModifierGroupCounts ?? []) {
    if (entry.freeQuantity > 0) {
      quotas.set(entry.groupId, Math.max(quotas.get(entry.groupId) ?? 0, entry.freeQuantity));
    }
  }
  const perGroup = product.freeModifierGroupCounts ?? [];
  const legacyFree = product.freeIngredientCount ?? 0;
  if (perGroup.length === 0 && product.pizzaMode !== undefined && legacyFree > 0) {
    const firstBaseGroup = product.baseGroupIds?.[0] ?? (product.baseGroupId == null ? undefined : product.baseGroupId);
    if (firstBaseGroup !== undefined) quotas.set(firstBaseGroup, Math.max(quotas.get(firstBaseGroup) ?? 0, legacyFree));
  }
  return quotas;
}

interface EffectiveGroup {
  readonly groupId: string;
  readonly quota: number;
  readonly componentOnly: boolean;
}

function selectedComponentProducts(
  product: MenuProductV1,
  catalog: MenuCatalogV1,
  groupsById: ReadonlyMap<string, MenuModifierGroupV1>,
  selectionsByGroup: ReadonlyMap<string, readonly { readonly optionId: string; readonly quantity: number }[]>,
): readonly MenuProductV1[] {
  const config = product.package;
  if (config === undefined) return [];
  const productsById = new Map(catalog.products.map((candidate) => [candidate.productId, candidate]));
  const selected: MenuProductV1[] = [];
  for (const slot of config.slots) {
    const slotGroup = groupsById.get(slot.groupId);
    if (slotGroup === undefined || !slotGroup.active) continue;
    const chosen = selectionsByGroup.get(slot.groupId);
    if (chosen === undefined || chosen.length !== 1 || chosen[0]?.quantity !== 1) continue;
    const option = slotGroup.options.find((candidate) => candidate.optionId === chosen[0]?.optionId && candidate.active);
    if (option === undefined) continue;
    let component: MenuProductV1 | undefined;
    for (const productId of slot.productIds) {
      const candidate = productsById.get(productId);
      if (candidate === undefined || !candidate.active || candidate.package !== undefined) continue;
      if (packageOptionName(candidate.name) === option.name) {
        component = candidate;
        break;
      }
    }
    if (component !== undefined) selected.push(component);
  }
  return selected;
}

function effectivePackageGroups(
  catalog: MenuCatalogV1,
  product: MenuProductV1,
  groupsById: ReadonlyMap<string, MenuModifierGroupV1>,
  selectionsByGroup: ReadonlyMap<string, readonly { readonly optionId: string; readonly quantity: number }[]>,
): readonly EffectiveGroup[] {
  const effective: EffectiveGroup[] = [];
  const indexById = new Map<string, number>();
  const add = (groupId: string, quota: number, componentOnly: boolean): void => {
    const index = indexById.get(groupId);
    if (index === undefined) {
      indexById.set(groupId, effective.length);
      effective.push({ componentOnly, groupId, quota });
      return;
    }
    const current = effective[index]!;
    if (quota > current.quota) effective[index] = { ...current, quota };
  };
  const packageQuotas = freeGroupQuotas(product);
  for (const groupId of assignedGroupIds(product, catalog)) add(groupId, packageQuotas.get(groupId) ?? 0, false);
  for (const component of selectedComponentProducts(product, catalog, groupsById, selectionsByGroup)) {
    const quotas = freeGroupQuotas(component);
    for (const groupId of assignedGroupIds(component, catalog)) {
      const group = groupsById.get(groupId);
      if (group === undefined || !group.active) continue;
      add(groupId, quotas.get(groupId) ?? 0, true);
    }
  }
  return effective;
}

/**
 * Augments the validated domain catalog for a package line so `createMenuProductPriceSnapshot`
 * prices the selected components' own modifier groups too. The package product keeps its base price
 * and package groups; component-only groups are appended and priced with their component's quota
 * (or the larger package quota when the same group is shared). Returns the original catalog for
 * non-package lines or fraction lines.
 */
export function resolvePackageLinePricing(
  catalog: MenuCatalogV1,
  domainCatalog: ReturnType<typeof toDomainMenuCatalog>,
  line: PackageLineLike,
): ReturnType<typeof toDomainMenuCatalog> {
  if (line.fraction !== undefined && line.fraction !== null) return domainCatalog;
  const product = catalog.products.find((candidate) => candidate.productId === line.productId);
  if (product?.package === undefined) return domainCatalog;
  const domainProduct = domainCatalog.products.find((candidate) => candidate.id === line.productId);
  if (domainProduct === undefined) return domainCatalog;
  const groupsById = new Map(catalog.modifierGroups.map((group) => [group.groupId, group]));
  const selectionsByGroup = new Map(line.modifierGroups.map((group) => [group.groupId, group.selections]));
  const effective = effectivePackageGroups(catalog, product, groupsById, selectionsByGroup);
  const componentOnlyGroups = new Set(effective.filter((entry) => entry.componentOnly).map((entry) => entry.groupId));
  const quotas = effective.filter((entry) => entry.quota > 0)
    .map((entry) => ({ freeQuantity: entry.quota, groupId: entry.groupId }));
  const baseProduct = { ...domainProduct } as Record<string, unknown>;
  delete baseProduct.freeModifierGroupCounts;
  const updatedProduct = {
    ...baseProduct,
    modifierGroupIds: effective.map((entry) => entry.groupId),
    ...(quotas.length > 0 ? { freeModifierGroupCounts: quotas } : {}),
  } as unknown as (typeof domainCatalog.products)[number];
  const modifierGroups = domainCatalog.modifierGroups.map((group) =>
    componentOnlyGroups.has(group.id) && group.productId !== null ? { ...group, productId: null } : group);
  return {
    ...domainCatalog,
    modifierGroups,
    products: domainCatalog.products.map((candidate) => candidate.id === line.productId ? updatedProduct : candidate),
  } as ValidatedMenuCatalog;
}

/**
 * Read-only reading aid for printed tickets: for each frozen modifier of a package line, the
 * `modifierId` of the component choice whose product owns its group. The frozen snapshot keeps only
 * the group id, so ownership comes from the catalog. The component is matched by the frozen option
 * name, so it does not depend on option ids of the catalog release. A group owned by two selected
 * components cannot be attributed and is left without a parent.
 */
export function packageModifierParents(
  catalog: MenuCatalogV1,
  productId: string,
  modifiers: readonly { readonly modifierId: string; readonly groupId?: string; readonly name: string }[],
): readonly (string | undefined)[] {
  const productsById = new Map(catalog.products.map((candidate) => [candidate.productId, candidate]));
  const config = productsById.get(productId)?.package;
  if (config === undefined) return modifiers.map(() => undefined);
  const slotGroupIds = new Set(config.slots.map((slot) => slot.groupId));
  const owners = new Map<string, string[]>();
  for (const slot of config.slots) {
    const chosen = modifiers.filter((modifier) => modifier.groupId === slot.groupId);
    const choice = chosen[0];
    if (chosen.length !== 1 || choice === undefined) continue;
    const component = slot.productIds.map((id) => productsById.get(id)).find((candidate) =>
      candidate !== undefined && candidate.package === undefined && packageOptionName(candidate.name) === choice.name);
    if (component === undefined) continue;
    for (const groupId of assignedGroupIds(component, catalog)) {
      if (!slotGroupIds.has(groupId)) owners.set(groupId, [...(owners.get(groupId) ?? []), choice.modifierId]);
    }
  }
  return modifiers.map((modifier) => {
    const found = modifier.groupId === undefined ? undefined : owners.get(modifier.groupId);
    return found?.length === 1 ? found[0] : undefined;
  });
}

export { freeGroupQuotas as packageLineFreeGroupQuotas };
