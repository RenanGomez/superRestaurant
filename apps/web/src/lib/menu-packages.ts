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
  "freeModifierGroupCounts", "defaultIngredientOptionIds", "customizeAtOrder", "extraOptionIds", "extraGroupIds", "recipeChoices",
] as const;

export function hasPizzaAndPackage(product: MenuProductV1): boolean {
  return product.package !== undefined && product.pizzaMode !== undefined;
}

interface PackageNormalization {
  readonly legacyCopyGroupIds: readonly string[];
  readonly product: MenuProductV1;
}

/**
 * A package product is not a pizza recipe: when an old pizza product already has package metadata,
 * Paquete is the single source of truth. Strip every pizza V2 field and unassign the old base
 * groups. Package free groups keep the source group (with its real prices) and mark a per-group
 * free quota; legacy generated "· gratis" copy groups are unassigned and reported so the catalog
 * can drop them.
 */
function normalizePackageProductInternal(product: MenuProductV1): PackageNormalization {
  const currentPackage = product.package;
  if (currentPackage === undefined) return { legacyCopyGroupIds: [], product };
  const legacyCopyGroupIds: string[] = [];
  const copyToSource = new Map<string, string>();
  const sourceQuotas = new Map<string, number>();
  const freeGroups: MenuProductPackageFreeGroupV1[] = [];
  for (const entry of currentPackage.freeGroups) {
    if (entry.groupId !== entry.sourceGroupId) {
      legacyCopyGroupIds.push(entry.groupId);
      copyToSource.set(entry.groupId, entry.sourceGroupId);
    }
    sourceQuotas.set(entry.sourceGroupId, entry.freeQuantity);
    freeGroups.push({ freeQuantity: entry.freeQuantity, groupId: entry.sourceGroupId, sourceGroupId: entry.sourceGroupId });
  }
  const packageGroupIds = [
    ...currentPackage.slots.map((slot) => slot.groupId),
    ...freeGroups.map((entry) => entry.sourceGroupId),
  ];
  const packageSet = new Set(packageGroupIds);
  const legacyCopySet = new Set(legacyCopyGroupIds);
  const baseGroupIds = product.pizzaMode === undefined
    ? []
    : (product.baseGroupIds ?? (product.baseGroupId === undefined || product.baseGroupId === null ? [] : [product.baseGroupId]));
  const baseSet = new Set(baseGroupIds);
  const existing = product.modifierGroupIds ?? [];
  const ordered: string[] = [];
  for (const groupId of existing) {
    const replacement = copyToSource.get(groupId);
    if (replacement !== undefined) {
      if (!ordered.includes(replacement)) ordered.push(replacement);
      continue;
    }
    if (legacyCopySet.has(groupId)) continue;
    if (baseSet.has(groupId) && !packageSet.has(groupId)) continue;
    if (!ordered.includes(groupId)) ordered.push(groupId);
  }
  for (const groupId of packageGroupIds) {
    if (!ordered.includes(groupId)) ordered.push(groupId);
  }
  const existingQuotas = product.pizzaMode === undefined ? (product.freeModifierGroupCounts ?? []) : [];
  const quotaMap = new Map<string, number>();
  for (const entry of existingQuotas) {
    if (legacyCopySet.has(entry.groupId) || sourceQuotas.has(entry.groupId)) continue;
    quotaMap.set(entry.groupId, entry.freeQuantity);
  }
  for (const [groupId, freeQuantity] of sourceQuotas) quotaMap.set(groupId, freeQuantity);
  const freeModifierGroupCounts = [...quotaMap].map(([groupId, freeQuantity]) => ({ freeQuantity, groupId }));
  const packageChanged = freeGroups.some((entry, index) => {
    const previous = currentPackage.freeGroups[index];
    return previous === undefined || previous.groupId !== entry.groupId
      || previous.sourceGroupId !== entry.sourceGroupId || previous.freeQuantity !== entry.freeQuantity;
  });
  const pizzaFieldsPresent = product.pizzaMode !== undefined && PIZZA_CONFIGURATION_KEYS.some((key) => Object.hasOwn(product, key));
  const sameGroups = ordered.length === existing.length && ordered.every((groupId, index) => groupId === existing[index]);
  const previousQuotas = product.freeModifierGroupCounts ?? [];
  const sameQuotas = previousQuotas.length === freeModifierGroupCounts.length
    && freeModifierGroupCounts.every((entry, index) => {
      const previous = previousQuotas[index];
      return previous !== undefined && previous.groupId === entry.groupId && previous.freeQuantity === entry.freeQuantity;
    });
  if (!packageChanged && !pizzaFieldsPresent && sameGroups && sameQuotas) {
    return { legacyCopyGroupIds: [], product };
  }
  const copy: Record<string, unknown> = { ...product };
  if (product.pizzaMode !== undefined) for (const key of PIZZA_CONFIGURATION_KEYS) delete copy[key];
  copy.modifierGroupIds = ordered;
  copy.package = { freeGroups, slots: currentPackage.slots };
  if (product.pizzaMode !== undefined || freeModifierGroupCounts.length > 0 || product.freeModifierGroupCounts !== undefined) {
    copy.freeModifierGroupCounts = freeModifierGroupCounts;
  }
  return { legacyCopyGroupIds, product: copy as unknown as MenuProductV1 };
}

export function normalizePackageProduct(product: MenuProductV1): MenuProductV1 {
  return normalizePackageProductInternal(product).product;
}

/** Normalizes package products and drops legacy generated free-copy groups that are no longer referenced. */
export function normalizePackageCatalog(
  products: readonly MenuProductV1[],
  groups: readonly MenuModifierGroupV1[],
): { readonly groups: readonly MenuModifierGroupV1[]; readonly products: readonly MenuProductV1[] } {
  const legacyCopyIds = new Set<string>();
  const normalizedProducts = products.map((product) => {
    const normalized = normalizePackageProductInternal(product);
    for (const groupId of normalized.legacyCopyGroupIds) legacyCopyIds.add(groupId);
    return normalized.product;
  });
  const referenced = new Set<string>();
  for (const product of normalizedProducts) {
    for (const groupId of product.modifierGroupIds ?? []) referenced.add(groupId);
  }
  const normalizedGroups = groups.filter((group) => !legacyCopyIds.has(group.groupId) || referenced.has(group.groupId));
  const productsChanged = normalizedProducts.some((product, index) => product !== products[index]);
  return {
    groups: normalizedGroups.length === groups.length ? groups : normalizedGroups,
    products: productsChanged ? normalizedProducts : products,
  };
}

/**
 * Free quotas per assigned modifier group for a product: package source-group quotas plus
 * per-group quotas (`freeModifierGroupCounts`). When both name the same group, the larger quota
 * wins so the UI never understates what the operator gets.
 */
export function freeGroupQuantityMap(product: MenuProductV1): ReadonlyMap<string, number> {
  const quotas = new Map<string, number>();
  for (const entry of product.package?.freeGroups ?? []) {
    if (entry.freeQuantity > 0) quotas.set(entry.sourceGroupId, entry.freeQuantity);
  }
  for (const entry of product.freeModifierGroupCounts ?? []) {
    if (entry.freeQuantity <= 0) continue;
    const current = quotas.get(entry.groupId);
    if (current === undefined || entry.freeQuantity > current) quotas.set(entry.groupId, entry.freeQuantity);
  }
  return quotas;
}

/** Every modifier group generated by the package builder (`exceptProductId` skips one product). */
export function packageGeneratedGroupIds(products: readonly MenuProductV1[], exceptProductId?: string): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const product of products) {
    if (product.productId === exceptProductId || product.package === undefined) continue;
    for (const slot of product.package.slots) ids.add(slot.groupId);
    for (const entry of product.package.freeGroups) {
      if (entry.groupId !== entry.sourceGroupId) ids.add(entry.groupId);
    }
  }
  return ids;
}

export function newPackageSlot(newId: () => string = () => crypto.randomUUID()): MenuProductPackageSlotV1 {
  return { groupId: newId(), name: "Nuevo componente", productIds: [], slotId: newId() };
}

export function newPackageFreeGroup(sourceGroupId: string, freeQuantity = 1): MenuProductPackageFreeGroupV1 {
  return { freeQuantity: Math.max(1, Math.trunc(freeQuantity)), groupId: sourceGroupId, sourceGroupId };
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
 * zero-price choice group (one option per eligible product), and every free group keeps its
 * source modifier group with its real option prices, adding a per-group free quota so the first
 * `freeQuantity` selected options are free and any extra option is charged normally. The generated
 * component groups are ordinary catalog groups, so capture, quotation, order confirmation and
 * printing need only the existing modifier selection path plus the per-group quota.
 */
export function applyPackageConfig(
  product: MenuProductV1,
  allProducts: readonly MenuProductV1[],
  catalogGroups: readonly MenuModifierGroupV1[],
  draft: MenuProductPackageV1,
  newId: () => string = () => crypto.randomUUID(),
): PackageApplication {
  const oldConfig = product.package;
  const oldGeneratedIds = new Set([
    ...(oldConfig?.slots.map((slot) => slot.groupId) ?? []),
    ...(oldConfig?.freeGroups.filter((entry) => entry.groupId !== entry.sourceGroupId).map((entry) => entry.groupId) ?? []),
  ]);
  const oldPackageGroupIds = new Set([
    ...oldGeneratedIds,
    ...(oldConfig?.freeGroups.map((entry) => entry.sourceGroupId) ?? []),
  ]);
  const oldPackageSourceQuotaIds = new Set(oldConfig?.freeGroups.map((entry) => entry.sourceGroupId) ?? []);
  const productsById = new Map(allProducts.filter((entry) => entry.productId !== product.productId).map((entry) => [entry.productId, entry]));
  const baseGroups = catalogGroups.filter((group) => !oldGeneratedIds.has(group.groupId));
  // A group generated by another package slot (or a legacy copy of this one) is never a source.
  const generatedElsewhere = packageGeneratedGroupIds(allProducts);
  const groupsBySourceId = new Map(catalogGroups
    .filter((group) => !oldGeneratedIds.has(group.groupId) && !generatedElsewhere.has(group.groupId))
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
    if (!source.options.some((option) => option.active)) continue;
    seenSources.add(rawEntry.sourceGroupId);
    const cappedQuantity = Math.min(1_000, freeQuantity);
    freeGroups.push({ freeQuantity: cappedQuantity, groupId: source.groupId, sourceGroupId: source.groupId });
  }
  const config: MenuProductPackageV1 = { freeGroups, slots };
  const previousAssigned = (product.modifierGroupIds ?? []).filter((groupId) => !oldPackageGroupIds.has(groupId));
  const assignedPackageIds = [...slots.map((slot) => slot.groupId), ...freeGroups.map((entry) => entry.sourceGroupId)];
  const quotaMap = new Map<string, number>();
  for (const entry of product.freeModifierGroupCounts ?? []) {
    if (!oldPackageSourceQuotaIds.has(entry.groupId)) quotaMap.set(entry.groupId, entry.freeQuantity);
  }
  for (const entry of freeGroups) quotaMap.set(entry.sourceGroupId, entry.freeQuantity);
  const freeModifierGroupCounts = [...quotaMap].map(([groupId, freeQuantity]) => ({ freeQuantity, groupId }));
  const withoutPackage: { -readonly [K in keyof MenuProductV1]?: MenuProductV1[K] } = { ...product };
  delete withoutPackage.package;
  const baseProduct = withoutPackage as MenuProductV1;
  const nextBase: MenuProductV1 = {
    ...baseProduct,
    modifierGroupIds: [...new Set([...previousAssigned, ...assignedPackageIds])],
    ...(freeModifierGroupCounts.length > 0 || product.freeModifierGroupCounts !== undefined
      ? { freeModifierGroupCounts }
      : {}),
  };
  const nextProduct: MenuProductV1 = slots.length === 0 && freeGroups.length === 0
    ? nextBase
    : { ...nextBase, package: config };
  return { groups: [...baseGroups, ...generated], product: normalizePackageProduct(nextProduct) };
}

/**
 * True when the package draft has at least one output (a component or a free-group quota) and
 * every included component has a name and at least one product. Free-group-only drafts add
 * per-group free quotas to an ordinary product without turning it into a combo.
 */
export function packageDraftIssue(draft: MenuProductPackageV1): string | null {
  if (draft.slots.length === 0 && draft.freeGroups.length === 0) {
    return "Agrega al menos un componente o un cupo gratis por grupo.";
  }
  for (const slot of draft.slots) {
    if (slot.name.trim() === "") return "Cada componente necesita un nombre.";
    if (slot.productIds.length === 0) return `Elige al menos un producto para «${slot.name.trim()}».`;
  }
  if (draft.freeGroups.some((entry) => !Number.isSafeInteger(entry.freeQuantity) || entry.freeQuantity < 1)) {
    return "La cantidad de opciones gratis debe ser un entero mayor a cero.";
  }
  if (new Set(draft.freeGroups.map((entry) => entry.sourceGroupId)).size !== draft.freeGroups.length) {
    return "Cada grupo de modificadores se puede agregar una sola vez con cupo gratis.";
  }
  return null;
}
