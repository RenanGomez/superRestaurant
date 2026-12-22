import type {
  MenuCategoryV1,
  MenuModifierGroupV1,
  MenuProductPackageFreeGroupV1,
  MenuProductPackageSlotV1,
  MenuProductV1,
} from "@super-restaurant/shared-types";
import { groupsForProduct, withLegacyOwners } from "./menu-groups";

/** One pending removal from the menu draft. For a variant, groupId carries the owning product id. */
export type Removal = Readonly<{
  groupId?: string;
  id: string;
  /**
   * `groups` unassigns every modifier group from the product whose id is `id` (the groups stay in the
   * catalog). `group` deletes a group from the catalog and unassigns it from every product.
   */
  kind: "category" | "group" | "groups" | "option" | "product" | "variant";
  label: string;
  /** A variant that has no name yet (just added) can be dropped without asking. */
  unnamed?: boolean;
}>;

export interface MenuDraftParts {
  readonly categories: readonly MenuCategoryV1[];
  readonly groups: readonly MenuModifierGroupV1[];
  readonly products: readonly MenuProductV1[];
}

export function removalNeedsConfirmation(removal: Removal): boolean {
  return !(removal.kind === "variant" && removal.unnamed === true);
}

type FractionLike = { readonly extraGroupId: string | null; readonly flavorGroupId: string | null };

/** Halves that pointed at a removed assignment would be invalid; leave the setup empty instead of dangling. */
function cleanProduct(product: MenuProductV1, gone: ReadonlySet<string>): MenuProductV1 {
  const dangling = (id: string | null): boolean => id !== null && gone.has(id);
  const clean = <T extends FractionLike>(fraction: T): T => ({
    ...fraction,
    extraGroupId: dangling(fraction.extraGroupId) ? null : fraction.extraGroupId,
    flavorGroupId: dangling(fraction.flavorGroupId) ? null : fraction.flavorGroupId,
  });
  const { package: currentPackage, ...rest } = product;
  const cleanPackage = currentPackage === undefined ? undefined : {
    freeGroups: currentPackage.freeGroups.filter((entry) => !gone.has(entry.groupId)),
    slots: currentPackage.slots.filter((slot) => !gone.has(slot.groupId)),
  };
  const keepPackage = cleanPackage !== undefined && (cleanPackage.slots.length > 0 || cleanPackage.freeGroups.length > 0);
  return {
    ...rest,
    ...(keepPackage ? { package: cleanPackage } : {}),
    ...(product.fraction === null || product.fraction === undefined ? {} : { fraction: clean(product.fraction) }),
    variants: (product.variants ?? []).map((variant) => variant.fraction === null || variant.fraction === undefined ? variant : { ...variant, fraction: clean(variant.fraction) }),
  };
}

/** One product without one group, with any halves setup that pointed at it emptied instead of left dangling. */
export function unassignGroup(product: MenuProductV1, groupId: string): MenuProductV1 {
  return cleanProduct({ ...product, modifierGroupIds: (product.modifierGroupIds ?? []).filter((id) => id !== groupId) }, new Set([groupId]));
}

/** Removes every assigned group from one product in one step and empties dangling halves references. */
export function unassignAllGroups(product: MenuProductV1, groups: readonly MenuModifierGroupV1[] = []): MenuProductV1 {
  const gone = new Set(groupsForProduct(product, groups).map((group) => group.groupId));
  return cleanProduct({ ...product, modifierGroupIds: [] }, gone);
}

/**
 * Drops package references to deleted products or groups. A slot left without any product, or a free
 * copy whose source group disappeared, is removed together with its generated modifier group.
 */
function cleanPackageProduct(
  product: MenuProductV1,
  goneProducts: ReadonlySet<string>,
  goneGroups: ReadonlySet<string>,
): { readonly product: MenuProductV1; readonly droppedGroupIds: readonly string[] } {
  const current = product.package;
  if (current === undefined) return { product, droppedGroupIds: [] };
  const droppedGroupIds: string[] = [];
  const slots: MenuProductPackageSlotV1[] = [];
  for (const slot of current.slots) {
    if (goneGroups.has(slot.groupId)) {
      droppedGroupIds.push(slot.groupId);
      continue;
    }
    const remaining = slot.productIds.filter((id) => !goneProducts.has(id));
    if (remaining.length === 0) {
      droppedGroupIds.push(slot.groupId);
      continue;
    }
    slots.push(remaining.length === slot.productIds.length ? slot : { ...slot, productIds: remaining });
  }
  const freeGroups: MenuProductPackageFreeGroupV1[] = [];
  for (const entry of current.freeGroups) {
    if (goneGroups.has(entry.groupId) || goneGroups.has(entry.sourceGroupId)) {
      droppedGroupIds.push(entry.groupId);
      continue;
    }
    freeGroups.push(entry);
  }
  const slotsChanged = slots.length !== current.slots.length || slots.some((slot, index) => slot !== current.slots[index]);
  const freeChanged = freeGroups.length !== current.freeGroups.length;
  if (!slotsChanged && !freeChanged) return { product, droppedGroupIds: [] };
  const withoutPackage = { ...product } as { -readonly [K in keyof MenuProductV1]?: MenuProductV1[K] };
  delete withoutPackage.package;
  const base = withoutPackage as MenuProductV1;
  const dropped = new Set(droppedGroupIds);
  const kept = new Set([...slots.map((slot) => slot.groupId), ...freeGroups.map((entry) => entry.groupId)]);
  const next: MenuProductV1 = {
    ...base,
    modifierGroupIds: (product.modifierGroupIds ?? []).filter((id) => kept.has(id) || !dropped.has(id)),
    ...(slots.length > 0 || freeGroups.length > 0 ? { package: { freeGroups, slots } } : {}),
  };
  return { product: next, droppedGroupIds };
}

function cleanPackageReferences(
  products: readonly MenuProductV1[],
  goneProducts: ReadonlySet<string>,
  goneGroups: ReadonlySet<string>,
): { readonly products: readonly MenuProductV1[]; readonly goneGroups: ReadonlySet<string> } {
  const allGone = new Set(goneGroups);
  let current = [...products];
  for (let pass = 0; pass < 4; pass += 1) {
    let discovered = false;
    current = current.map((product) => {
      const cleaned = cleanPackageProduct(product, goneProducts, allGone);
      for (const id of cleaned.droppedGroupIds) {
        if (!allGone.has(id)) {
          allGone.add(id);
          discovered = true;
        }
      }
      return (cleaned.product.modifierGroupIds ?? []).some((id) => allGone.has(id))
        ? cleanProduct({ ...cleaned.product, modifierGroupIds: (cleaned.product.modifierGroupIds ?? []).filter((id) => !allGone.has(id)) }, allGone)
        : cleaned.product;
    });
    if (!discovered) break;
  }
  return { products: current, goneGroups: allGone };
}

/** Returns the draft without the removed element and its dependents; never mutates the input. */
export function applyRemoval(draft: MenuDraftParts, removal: Removal): MenuDraftParts {
  if (removal.kind === "category") {
    const gone = new Set(draft.products.filter((product) => product.categoryId === removal.id).map((product) => product.productId));
    const remaining = draft.products.filter((product) => !gone.has(product.productId));
    const cleaned = cleanPackageReferences(remaining, gone, new Set());
    return {
      categories: draft.categories.filter((category) => category.categoryId !== removal.id),
      groups: withLegacyOwners(cleaned.products, draft.groups.filter((group) => !cleaned.goneGroups.has(group.groupId))),
      products: cleaned.products,
    };
  }
  if (removal.kind === "product") {
    const remaining = draft.products.filter((product) => product.productId !== removal.id);
    const cleaned = cleanPackageReferences(remaining, new Set([removal.id]), new Set());
    return {
      ...draft,
      groups: withLegacyOwners(cleaned.products, draft.groups.filter((group) => !cleaned.goneGroups.has(group.groupId))),
      products: cleaned.products,
    };
  }
  if (removal.kind === "groups") {
    const target = draft.products.find((product) => product.productId === removal.id);
    const gone = new Set(target === undefined ? [] : groupsForProduct(target, draft.groups).map((group) => group.groupId));
    const products = draft.products.map((product) => (
      product.productId === removal.id ? cleanProduct({ ...product, modifierGroupIds: [] }, gone) : product
    ));
    return { ...draft, groups: withLegacyOwners(products, draft.groups), products };
  }
  if (removal.kind === "group") {
    const cleaned = cleanPackageReferences(draft.products, new Set(), new Set([removal.id]));
    const products = cleaned.products.map((product) => {
      const listed = product.modifierGroupIds?.includes(removal.id) === true;
      const touches = listed || [product.fraction, ...(product.variants ?? []).map((variant) => variant.fraction)]
        .some((fraction) => fraction?.extraGroupId === removal.id || fraction?.flavorGroupId === removal.id);
      if (!touches && !(product.modifierGroupIds ?? []).some((id) => cleaned.goneGroups.has(id))) return product;
      return cleanProduct({ ...product, modifierGroupIds: (product.modifierGroupIds ?? []).filter((id) => !cleaned.goneGroups.has(id)) }, cleaned.goneGroups);
    });
    const groups = draft.groups.filter((group) => !cleaned.goneGroups.has(group.groupId));
    return { ...draft, groups: withLegacyOwners(products, groups), products };
  }
  if (removal.kind === "variant") {
    return {
      ...draft,
      products: draft.products.map((product) => product.productId === removal.groupId
        ? { ...product, variants: (product.variants ?? []).filter((variant) => variant.variantId !== removal.id) } : product),
    };
  }
  return {
    ...draft,
    groups: draft.groups.map((group) => group.groupId === removal.groupId
      ? { ...group, options: group.options.filter((option) => option.optionId !== removal.id) } : group),
  };
}
