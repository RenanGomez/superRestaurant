import type { MenuCategoryV1, MenuModifierGroupV1, MenuProductV1 } from "@super-restaurant/shared-types";

/**
 * Identity of the photo content for the recent-photos strip. Uploads and copies name the object by its
 * bytes (and copies preserve the source file name), so the same photo assigned to several entities
 * shows once even though each entity owns a separate path.
 */
function photoContentKey(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? path : path.slice(slash + 1);
}

/** Distinct photos of the products, modifier groups, options and categories in the draft, in first-seen order (products first). */
export function collectUsedImagePaths(products: readonly Pick<MenuProductV1, "imagePath">[], groups: readonly Pick<MenuModifierGroupV1, "imagePath" | "options">[], categories: readonly Pick<MenuCategoryV1, "imagePath">[] = []): readonly string[] {
  const seen = new Set<string>();
  const paths: string[] = [];
  const add = (path: string): void => {
    const key = photoContentKey(path);
    if (seen.has(key)) return;
    seen.add(key);
    paths.push(path);
  };
  for (const product of products) if (product.imagePath !== null) add(product.imagePath);
  for (const group of groups) {
    if (group.imagePath !== undefined && group.imagePath !== null) add(group.imagePath);
    for (const option of group.options) if (option.imagePath !== null) add(option.imagePath);
  }
  for (const category of categories) if (category.imagePath !== null) add(category.imagePath);
  return paths;
}

/**
 * Paths that belong to one product, option or category. The database only accepts `{restaurantId}/products|options|categories/{entityId}/file`
 * with the entity's own id, so a photo of another entity can never be assigned.
 */
export function imagePathsOfEntity(paths: readonly string[], entityId: string): readonly string[] {
  return paths.filter((path) => path.split("/")[2] === entityId);
}

/**
 * Adds the current paths to the ones remembered during the session, so a photo that was removed by mistake
 * stays selectable until the page reloads. Returns `previous` itself when nothing is new.
 */
export function retainImagePaths(previous: readonly string[], current: readonly string[]): readonly string[] {
  const known = new Set(previous.map(photoContentKey));
  const added = current.filter((path) => {
    const key = photoContentKey(path);
    if (known.has(key)) return false;
    known.add(key);
    return true;
  });
  return added.length === 0 ? previous : [...previous, ...added];
}
