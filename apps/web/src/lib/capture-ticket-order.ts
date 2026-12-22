import type { MenuCatalogV1, MenuProductV1 } from "@super-restaurant/shared-types";
import { groupsForProduct } from "./menu-groups";
import { packageComponentOptionName } from "./package-components";

export interface TicketModifierLike {
  readonly groupId: string;
  readonly optionId: string;
  readonly name: string;
  readonly quantity: number;
}

export interface OrderedTicketModifier<T extends TicketModifierLike> {
  readonly modifier: T;
  /** True for a package component choice whose own modifiers follow it (e.g. "Mini Pizza:"). */
  readonly colon: boolean;
}

/**
 * Ticket display order: a package component choice is followed immediately by the component
 * product's own configured modifiers (e.g. Mini Pizza and its ingredients), then the rest of the
 * package modifiers keep their original order.
 */
export function orderTicketModifiers<T extends TicketModifierLike>(
  product: MenuProductV1 | undefined,
  catalog: Pick<MenuCatalogV1, "products" | "modifierGroups"> | null,
  modifiers: readonly T[],
): readonly OrderedTicketModifier<T>[] {
  if (product?.package === undefined || catalog === null || modifiers.length === 0) {
    return modifiers.map((modifier) => ({ colon: false, modifier }));
  }
  const groupsById = new Map(catalog.modifierGroups.map((group) => [group.groupId, group]));
  const productsById = new Map(catalog.products.map((candidate) => [candidate.productId, candidate]));
  const componentGroupIdsBySlot = new Map<string, ReadonlySet<string>>();
  for (const slot of product.package.slots) {
    const slotGroup = groupsById.get(slot.groupId);
    if (slotGroup === undefined) continue;
    const selected = modifiers.find((modifier) => modifier.groupId === slot.groupId);
    if (selected === undefined) continue;
    const option = slotGroup.options.find((candidate) => candidate.optionId === selected.optionId);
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
    if (component === undefined) continue;
    const componentGroups = component.modifierGroupIds === undefined
      ? groupsForProduct(component, catalog.modifierGroups).map((group) => group.groupId)
      : component.modifierGroupIds;
    const owned = new Set(componentGroups.filter((groupId) => modifiers.some((modifier) => modifier.groupId === groupId)));
    if (owned.size > 0) componentGroupIdsBySlot.set(slot.groupId, owned);
  }
  const deferredComponentGroups = new Set<string>();
  for (const groupIds of componentGroupIdsBySlot.values()) for (const groupId of groupIds) deferredComponentGroups.add(groupId);

  const emitted = new Set<T>();
  const ordered: OrderedTicketModifier<T>[] = [];
  for (const modifier of modifiers) {
    if (emitted.has(modifier)) continue;
    const owned = componentGroupIdsBySlot.get(modifier.groupId);
    if (owned !== undefined) {
      const following = modifiers.filter((candidate) => !emitted.has(candidate) && owned.has(candidate.groupId) && candidate.groupId !== modifier.groupId);
      ordered.push({ colon: following.length > 0, modifier });
      emitted.add(modifier);
      for (const candidate of following) {
        ordered.push({ colon: false, modifier: candidate });
        emitted.add(candidate);
      }
      continue;
    }
    if (deferredComponentGroups.has(modifier.groupId)) continue;
    ordered.push({ colon: false, modifier });
    emitted.add(modifier);
  }
  for (const modifier of modifiers) {
    if (!emitted.has(modifier)) {
      ordered.push({ colon: false, modifier });
      emitted.add(modifier);
    }
  }
  return ordered;
}
