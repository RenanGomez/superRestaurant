import type {
  MenuModifierGroupV1,
  MenuProductPackageFreeGroupV1,
  MenuProductPackageSlotV1,
  MenuProductPackageV1,
  MenuProductV1,
} from "@super-restaurant/shared-types";

const NAME_MAX = 80;

export function emptyPackageConfig(): MenuProductPackageV1 {
  return { freeGroups: [], slots: [] };
}

export function packageConfigOf(product: MenuProductV1): MenuProductPackageV1 {
  return product.package ?? emptyPackageConfig();
}

const PIZZA_CONFIGURATION_KEYS = [
  "pizzaMode", "freeIngredientCount", "baseGroupIds", "baseGroupId", "orderChoiceGroupIds",
  "freeModifierGroupCounts", "defaultIngredientOptionIds", "customizeAtOrder", "extraOptionIds", "extraGroupIds",
] as const;

export function hasPizzaAndPackage(product: MenuProductV1): boolean {
  return product.package !== undefined && product.pizzaMode !== undefined;
}

/**
 * A package product is not a pizza recipe: when an old pizza product already has package metadata,
 * Paquete is the single source of truth. Strip every pizza V2 field and unassign the old base
 * groups (their options were already copied into the package free groups when it was built).
 */
export function normalizePackageProduct(product: MenuProductV1): MenuProductV1 {
  if (!hasPizzaAndPackage(product)) return product;
  const baseGroupIds = product.baseGroupIds ?? (product.baseGroupId === undefined || product.baseGroupId === null ? [] : [product.baseGroupId]);
  const baseSet = new Set(baseGroupIds);
  const copy: Record<string, unknown> = { ...product };
  for (const key of PIZZA_CONFIGURATION_KEYS) delete copy[key];
  copy.modifierGroupIds = (product.modifierGroupIds ?? []).filter((groupId) => !baseSet.has(groupId));
  return copy as unknown as MenuProductV1;
}

/**
 * Free quotas per assigned modifier group for a product: generated package free copies plus
 * Pizza V2 per-group quotas (`freeModifierGroupCounts`). When both name the same group, the larger
 * quota wins so the UI never understates what the operator gets.
 */
export function freeGroupQuantityMap(product: MenuProductV1): ReadonlyMap<string, number> {
  const quotas = new Map<string, number>();
  for (const entry of product.package?.freeGroups ?? []) {
    if (entry.freeQuantity > 0) quotas.set(entry.groupId, entry.freeQuantity);
  }
  for (const entry of product.freeModifierGroupCounts ?? []) {
    if (entry.freeQuantity <= 0) continue;
    const current = quotas.get(entry.groupId);
    if (current === undefined || entry.freeQuantity > current) quotas.set(entry.groupId, entry.freeQuantity);
  }
  return quotas;
}

/** Every group created by the package builder across the draft (`exceptProductId` skips one product). */
export function packageGeneratedGroupIds(products: readonly MenuProductV1[], exceptProductId?: string): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const product of products) {
    if (product.productId === exceptProductId || product.package === undefined) continue;
    for (const slot of product.package.slots) ids.add(slot.groupId);
    for (const entry of product.package.freeGroups) ids.add(entry.groupId);
  }
  return ids;
}

export function newPackageSlot(newId: () => string = () => crypto.randomUUID()): MenuProductPackageSlotV1 {
  return { groupId: newId(), name: "Nuevo componente", productIds: [], slotId: newId() };
}

export function newPackageFreeGroup(
  sourceGroupId: string,
  freeQuantity = 1,
  newId: () => string = () => crypto.randomUUID(),
): MenuProductPackageFreeGroupV1 {
  return { freeQuantity: Math.max(1, Math.trunc(freeQuantity)), groupId: newId(), sourceGroupId };
}

function shortName(value: string, fallback: string): string {
  const trimmed = value.trim();
  return (trimmed === "" ? fallback : trimmed).slice(0, NAME_MAX);
}

function nextOrder(groups: readonly MenuModifierGroupV1[]): number {
  return groups.reduce((highest, group) => Math.max(highest, group.displayOrder), -1) + 1;
}

export interface PackageApplication {
  readonly groups: readonly MenuModifierGroupV1[];
  readonly product: MenuProductV1;
}

/**
 * Applies the package builder metadata to a regular product: every slot becomes a required
 * zero-price choice group (one option per eligible product), and every free group becomes a
 * zero-price capped copy of its source group. The generated groups are ordinary catalog groups,
 * so capture, quotation, order confirmation and printing need no special pricing path.
 */
export function applyPackageConfig(
  product: MenuProductV1,
  allProducts: readonly MenuProductV1[],
  catalogGroups: readonly MenuModifierGroupV1[],
  draft: MenuProductPackageV1,
  newId: () => string = () => crypto.randomUUID(),
): PackageApplication {
  const oldConfig = product.package;
  const oldGroupIds = new Set([
    ...(oldConfig?.slots.map((slot) => slot.groupId) ?? []),
    ...(oldConfig?.freeGroups.map((entry) => entry.groupId) ?? []),
  ]);
  const productsById = new Map(allProducts.filter((entry) => entry.productId !== product.productId).map((entry) => [entry.productId, entry]));
  const baseGroups = catalogGroups.filter((group) => !oldGroupIds.has(group.groupId));
  // A group generated by another package (or an old copy of this one) is never copied again as a source.
  const generatedElsewhere = packageGeneratedGroupIds(allProducts);
  const groupsBySourceId = new Map(catalogGroups.filter((group) => !oldGroupIds.has(group.groupId) && !generatedElsewhere.has(group.groupId))
    .map((group) => [group.groupId, group]));
  let order = nextOrder(baseGroups);
  const generated: MenuModifierGroupV1[] = [];
  const slots: MenuProductPackageSlotV1[] = [];
  for (const rawSlot of draft.slots) {
    const name = shortName(rawSlot.name, "Componente");
    const seenProducts = new Set<string>();
    const eligible = rawSlot.productIds.filter((productId) => {
      const candidate = productsById.get(productId);
      if (candidate === undefined || candidate.active === false || candidate.package !== undefined || seenProducts.has(productId)) return false;
      seenProducts.add(productId);
      return true;
    });
    if (eligible.length === 0) continue;
    const options = eligible.map((productId) => {
      const candidate = productsById.get(productId)!;
      return {
        active: true,
        imagePath: null,
        maximumQuantity: 1,
        name: shortName(candidate.name, "Producto"),
        optionId: newId(),
        unitPriceMinor: 0,
      };
    });
    slots.push({ groupId: rawSlot.groupId, name, productIds: eligible, slotId: rawSlot.slotId });
    generated.push({
      active: true,
      displayOrder: order,
      groupId: rawSlot.groupId,
      maximumQuantity: 1,
      minimumQuantity: 1,
      name: shortName(`Paquete · ${name}`, "Paquete · Componente"),
      options,
      productId: product.productId,
    });
    order += 1;
  }
  const freeGroups: MenuProductPackageFreeGroupV1[] = [];
  const seenSources = new Set<string>();
  for (const rawEntry of draft.freeGroups) {
    if (seenSources.has(rawEntry.sourceGroupId)) continue;
    const source = groupsBySourceId.get(rawEntry.sourceGroupId);
    const freeQuantity = Math.trunc(rawEntry.freeQuantity);
    if (source === undefined || !Number.isFinite(freeQuantity) || freeQuantity < 1) continue;
    const options = source.options.filter((option) => option.active).map((option) => ({
      ...option,
      imagePath: null,
      optionId: newId(),
      unitPriceMinor: 0,
    }));
    if (options.length === 0) continue;
    seenSources.add(rawEntry.sourceGroupId);
    const cappedQuantity = Math.min(1_000, freeQuantity);
    freeGroups.push({ freeQuantity: cappedQuantity, groupId: rawEntry.groupId, sourceGroupId: rawEntry.sourceGroupId });
    generated.push({
      active: true,
      displayOrder: order,
      groupId: rawEntry.groupId,
      maximumQuantity: cappedQuantity,
      minimumQuantity: 0,
      name: shortName(`${source.name || "Modificadores"} · gratis`, "Modificadores · gratis"),
      options,
      productId: product.productId,
    });
    order += 1;
  }
  const config: MenuProductPackageV1 = { freeGroups, slots };
  const previousAssigned = (product.modifierGroupIds ?? []).filter((groupId) => !oldGroupIds.has(groupId));
  const generatedIds = [...slots.map((slot) => slot.groupId), ...freeGroups.map((entry) => entry.groupId)];
  const withoutPackage: { -readonly [K in keyof MenuProductV1]?: MenuProductV1[K] } = { ...product };
  delete withoutPackage.package;
  const baseProduct = withoutPackage as MenuProductV1;
  const nextProduct: MenuProductV1 = config.slots.length === 0 && config.freeGroups.length === 0
    ? { ...baseProduct, modifierGroupIds: [...new Set([...previousAssigned, ...generatedIds])] }
    : { ...baseProduct, modifierGroupIds: [...new Set([...previousAssigned, ...generatedIds])], package: config };
  return { groups: [...baseGroups, ...generated], product: normalizePackageProduct(nextProduct) };
}

/**
 * True when the package draft has at least one output (a component or a free group) and every
 * included component has a name and at least one product. Free-group-only drafts add per-group free
 * quotas to an ordinary product without turning it into a combo.
 */
export function packageDraftIssue(draft: MenuProductPackageV1): string | null {
  if (draft.slots.length === 0 && draft.freeGroups.length === 0) {
    return "Agrega al menos un componente o un grupo de modificadores gratis.";
  }
  for (const slot of draft.slots) {
    if (slot.name.trim() === "") return "Cada componente necesita un nombre.";
    if (slot.productIds.length === 0) return `Elige al menos un producto para «${slot.name.trim()}».`;
  }
  if (draft.freeGroups.some((entry) => !Number.isSafeInteger(entry.freeQuantity) || entry.freeQuantity < 1)) {
    return "La cantidad de opciones gratis debe ser un entero mayor a cero.";
  }
  if (new Set(draft.freeGroups.map((entry) => entry.sourceGroupId)).size !== draft.freeGroups.length) {
    return "Cada grupo de modificadores se puede agregar una sola vez como grupo gratis.";
  }
  return null;
}
