import { MAX_ORDER_ITEM_MODIFIER_GROUPS } from "./orders.js";

/**
 * Opaque identifiers keep restaurant and branch scopes distinct across clients
 * without defining persistence models, domain entities, or transport DTOs.
 */
declare const restaurantIdBrand: unique symbol;
declare const branchIdBrand: unique symbol;

/**
 * Runtime scope contracts are deliberately versioned independently from any
 * transport or persistence model. Increment this only for a breaking shape
 * change and provide a separate parser for the previous version when needed.
 */
export const SCOPE_SCHEMA_VERSION = 1 as const;
export const BRANCH_MEMBERSHIP_LIST_SCHEMA_VERSION = 1 as const;
export const BRANCH_OPERATIONAL_CONTEXT_SCHEMA_VERSION = 1 as const;
export const RBAC_MATRIX_VERSION = 1 as const;
export const DINING_ZONE_SCHEMA_VERSION = 1 as const;
export const DINING_LAYOUT_SCHEMA_VERSION = 1 as const;
export const MENU_CATALOG_SCHEMA_VERSION = 1 as const;
export const SYSTEM_ONBOARDING_SCHEMA_VERSION = 1 as const;

export * from "./realtime.js";
export * from "./orders.js";
export * from "./order-cancellation.js";
export * from "./line-fraction.js";
export * from "./payments.js";
export * from "./payment-intent.js";
export * from "./payment-obligation.js";
export * from "./order-item-change-impact.js";
export * from "./operational-work-tray.js";
export * from "./branch-order-work-tray.js";
export * from "./reports.js";
export * from "./commercial-capture.js";
export * from "./capture-selection-plan.js";
export * from "./capture-line-quote.js";
export * from "./capture-payment-intent.js";
export * from "./capture-tray-lease.js";
export * from "./delivery-instructions.js";
export * from "./customer-order-history.js";
export * from "./delivery-quote.js";
export * from "./delivery-zones.js";
export * from "./deliveries.js";
export * from "./branch-members.js";
export * from "./sync.js";
export * from "./inventory.js";
export * from "./dashboard.js";
export * from "./customer-segments.js";

export const MEMBERSHIP_ROLE_CODES = Object.freeze([
  "owner",
  "admin",
  "manager",
  "supervisor",
  "cashier",
  "waiter",
  "kitchen",
  "courier",
  "viewer",
  "auditor",
] as const);

export type MembershipRoleCode = (typeof MEMBERSHIP_ROLE_CODES)[number];

export interface SystemRestaurantOnboardingRequestV1 {
  readonly idempotencyKey: string;
  readonly restaurant: { readonly name: string; readonly timeZone: string; readonly currency: string };
  readonly branch: { readonly name: string };
  readonly manager: { readonly email: string; readonly role: "manager" };
  readonly seedProfile: "development_minimal_v1";
}

export type SystemOnboardingResultStatusV1 = "invitation_pending" | "forbidden" | "invalid_request" | "duplicate" | "idempotency_conflict";

export interface SystemOnboardingResultV1 {
  readonly status: SystemOnboardingResultStatusV1;
  readonly operationId?: string;
  readonly restaurantId?: string;
  readonly branchId?: string;
  readonly managerEmail?: string;
  readonly seedProfile?: "development_minimal_v1";
}

export function parseSystemRestaurantOnboardingRequestV1(value: unknown): SystemRestaurantOnboardingRequestV1 | undefined {
  const record = parseExactPlainRecord(value, ["idempotencyKey", "restaurant", "branch", "manager", "seedProfile"]);
  if (record === undefined || ownValue(record, "seedProfile") !== "development_minimal_v1") return undefined;
  const idempotencyKey = parseUuid(ownValue(record, "idempotencyKey"));
  const restaurant = parseExactPlainRecord(ownValue(record, "restaurant"), ["name", "timeZone", "currency"]);
  const branch = parseExactPlainRecord(ownValue(record, "branch"), ["name"]);
  const manager = parseExactPlainRecord(ownValue(record, "manager"), ["email", "role"]);
  const name = restaurant === undefined ? undefined : parseDisplayName(ownValue(restaurant, "name"));
  const timeZone = restaurant === undefined ? undefined : parseDisplayName(ownValue(restaurant, "timeZone"), 100);
  const rawCurrency = restaurant === undefined ? undefined : ownValue(restaurant, "currency");
  const currency = typeof rawCurrency === "string" && /^[A-Z]{3}$/u.test(rawCurrency) ? rawCurrency : undefined;
  const branchName = branch === undefined ? undefined : parseDisplayName(ownValue(branch, "name"));
  const email = manager === undefined || typeof ownValue(manager, "email") !== "string" ? undefined : (ownValue(manager, "email") as string).trim().toLowerCase();
  const role = manager === undefined ? undefined : ownValue(manager, "role");
  if (idempotencyKey === undefined || name === undefined || timeZone === undefined || currency === undefined || branchName === undefined
    || email === undefined || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) || role !== "manager") return undefined;
  return Object.freeze({
    branch: Object.freeze({ name: branchName }),
    idempotencyKey,
    manager: Object.freeze({ email, role: "manager" as const }),
    restaurant: Object.freeze({ currency, name, timeZone }),
    seedProfile: "development_minimal_v1" as const,
  });
}

export function parseSystemOnboardingResultV1(value: unknown): SystemOnboardingResultV1 | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const record = value as PlainRecord;
  if (![Object.prototype, null].includes(Object.getPrototypeOf(record))) return undefined;
  const status = ownValue(record, "status");
  if (!["invitation_pending", "forbidden", "invalid_request", "duplicate", "idempotency_conflict"].includes(status as string)) return undefined;
  const operationId = ownValue(record, "operationId");
  const restaurantId = ownValue(record, "restaurantId");
  const branchId = ownValue(record, "branchId");
  const managerEmail = ownValue(record, "managerEmail");
  const seedProfile = ownValue(record, "seedProfile");
  if (operationId !== undefined && typeof operationId !== "string") return undefined;
  if (restaurantId !== undefined && typeof restaurantId !== "string") return undefined;
  if (branchId !== undefined && typeof branchId !== "string") return undefined;
  if (managerEmail !== undefined && typeof managerEmail !== "string") return undefined;
  if (seedProfile !== undefined && seedProfile !== "development_minimal_v1") return undefined;
  return Object.freeze({
    status: status as SystemOnboardingResultStatusV1,
    ...(typeof operationId === "string" ? { operationId } : {}),
    ...(typeof restaurantId === "string" ? { restaurantId } : {}),
    ...(typeof branchId === "string" ? { branchId } : {}),
    ...(typeof managerEmail === "string" ? { managerEmail } : {}),
    ...(seedProfile === "development_minimal_v1" ? { seedProfile } : {}),
  });
}

export const RBAC_PERMISSION_CODES = Object.freeze([
  "branch.select",
  "branch.settings.manage",
  "memberships.manage",
  "catalog.read",
  "catalog.manage",
  "tables.read",
  "tables.manage",
  "orders.read",
  "orders.create",
  "orders.update",
  "orders.cancel.pending",
  "orders.cancel.sent",
  "orders.cancel.order",
  "kds.read",
  "kds.transition",
  "payments.collect",
  "refunds.create",
  "cash-register.manage",
  "reports.read",
  "captures.read",
  "captures.create",
  "captures.update",
  "captures.claim",
  "captures.transfer",
  "captures.takeover",
  "customers.read",
  "customers.create",
  "customers.update",
  "customers.validate",
  "delivery_zones.manage",
  "deliveries.read",
  "deliveries.update.own",
  "deliveries.manage",
  "memberships.read",
] as const);

export type RbacPermissionCode = (typeof RBAC_PERMISSION_CODES)[number];

export function parseRbacPermissionCode(value: unknown): RbacPermissionCode | undefined {
  return typeof value === "string" && (RBAC_PERMISSION_CODES as readonly string[]).includes(value)
    ? value as RbacPermissionCode
    : undefined;
}

export type RestaurantId = string & {
  readonly [restaurantIdBrand]: "RestaurantId";
};

export type BranchId = string & {
  readonly [branchIdBrand]: "BranchId";
};

/** The minimum tenant scope required by shared clients and server contracts. */
export interface RestaurantScope {
  readonly restaurantId: RestaurantId;
}

/** A restaurant scope narrowed to one operating branch. */
export interface BranchScope extends RestaurantScope {
  readonly branchId: BranchId;
}

export interface BranchMembershipSummaryV1 {
  readonly branchName: string;
  readonly restaurantName: string;
  readonly roles: readonly MembershipRoleCode[];
  readonly scope: BranchScope;
}

export interface BranchMembershipListV1 {
  readonly memberships: readonly BranchMembershipSummaryV1[];
  readonly schemaVersion: typeof BRANCH_MEMBERSHIP_LIST_SCHEMA_VERSION;
}

/** Exact v1 response returned after Nest authorizes one branch selection. */
export interface BranchAuthorizationV1 {
  readonly branchId: BranchId;
  readonly restaurantId: RestaurantId;
  readonly roles: readonly MembershipRoleCode[];
}

/** Authoritative operating context returned after selecting an exact branch. */
export interface BranchOperationalContextV1 {
  readonly roles: readonly MembershipRoleCode[];
  readonly schemaVersion: typeof BRANCH_OPERATIONAL_CONTEXT_SCHEMA_VERSION;
  readonly scope: BranchScope;
  readonly timeZone: string;
  readonly branchName?: string;
  readonly locality?: string;
  readonly region?: string;
  readonly countryCode?: string;
}

export interface CreateDiningZoneCommandV1 {
  readonly deviceId: string;
  readonly eventId: string;
  readonly idempotencyKey: string;
  readonly name: string;
  readonly occurredAt: string;
  readonly schemaVersion: typeof DINING_ZONE_SCHEMA_VERSION;
  readonly scope: BranchScope;
  readonly zoneId: string;
}

export interface DiningZoneV1 {
  readonly createdAt: string;
  readonly createdBy: string;
  readonly name: string;
  readonly replayed: boolean;
  readonly schemaVersion: typeof DINING_ZONE_SCHEMA_VERSION;
  readonly scope: BranchScope;
  readonly version: number;
  readonly zoneId: string;
}

export const DINING_TABLE_SHAPES = Object.freeze(["round", "square", "rectangle"] as const);
export type DiningTableShape = (typeof DINING_TABLE_SHAPES)[number];

export interface DiningTableGeometryV1 {
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

export interface DiningTableV1 {
  readonly capacity: number;
  readonly layout: DiningTableGeometryV1;
  readonly name: string;
  readonly replayed: boolean;
  readonly schemaVersion: typeof DINING_LAYOUT_SCHEMA_VERSION;
  readonly scope: BranchScope;
  readonly shape: DiningTableShape;
  readonly tableId: string;
  readonly updatedAt: string;
  readonly updatedBy: string;
  readonly version: number;
  readonly zoneId: string;
}

export interface DiningLayoutZoneV1 {
  readonly name: string;
  readonly tables: readonly DiningTableV1[];
  readonly version: number;
  readonly zoneId: string;
}

export interface DiningLayoutV1 {
  readonly schemaVersion: typeof DINING_LAYOUT_SCHEMA_VERSION;
  readonly scope: BranchScope;
  readonly zones: readonly DiningLayoutZoneV1[];
}

export type MenuTaxInclusionV1 = "excluded" | "included";

export interface MenuTaxV1 {
  readonly inclusion: MenuTaxInclusionV1;
  readonly name: string;
  readonly rateDenominator: number;
  readonly rateNumerator: number;
  readonly taxId: string;
  readonly taxRuleVersion: string;
}

/** Closed pastel palette for categories; the single source for TypeScript, mirrored by a SQL CHECK. */
export const MENU_CATEGORY_COLORS = Object.freeze([
  "rose", "peach", "sand", "mint", "sky", "lilac", "butter", "sage",
] as const);
export type MenuCategoryColorV1 = (typeof MENU_CATEGORY_COLORS)[number];

/**
 * `{restaurantId}/categories/{categoryId}/{hash}.{ext}` with canonical UUID segments and the category's own id.
 * Product and option parsers use MENU_IMAGE_PATH_PATTERN plus their expected segment; database CHECKs enforce
 * the embedded entity id.
 */
function isMenuCategoryImagePath(path: string, categoryId: string): boolean {
  const parts = path.split("/");
  return parts.length === 4
    && uuidPattern.test(parts[0] ?? "")
    && parts[1] === "categories"
    && parts[2]?.toLowerCase() === categoryId.toLowerCase()
    && /^[0-9a-f]{32}\.(jpg|png|webp)$/u.test(parts[3] ?? "");
}

/**
 * Parses the optional appearance fields of a category-like record, normalizing absent ones to null and rejecting
 * present invalid ones. `categoryId` is the owner id the image path must embed.
 */
export function parseMenuCategoryAppearanceV1(
  value: unknown,
  categoryId: string,
): { readonly color: MenuCategoryColorV1 | null; readonly imagePath: string | null } | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const record = value as PlainRecord;
  const color = parseMenuCategoryColor(record);
  const imagePath = parseMenuCategoryImagePath(record, categoryId);
  return color === undefined || imagePath === undefined ? undefined : Object.freeze({ color, imagePath });
}

export interface MenuCategoryV1 {
  readonly active: boolean;
  readonly categoryId: string;
  readonly color: MenuCategoryColorV1 | null;
  readonly displayOrder: number;
  readonly imagePath: string | null;
  readonly name: string;
}

/**
 * Half-and-half setup. It lives on the product (`MenuProductV1.fraction`: every size, or the product
 * itself when it has no sizes); the same shape on a size is the legacy source, used only while the
 * product carries none. Flavors are the options of `flavorGroupId` (an option priced at zero uses the
 * size price, or the product price without sizes). `extraGroupId` is the ingredient group: its options
 * are the extras of a flavor half and the ingredients of a half built ingredient by ingredient.
 * Both are groups of the product.
 */
export interface MenuVariantFractionV1 {
  readonly enabled: boolean;
  /** Legado de sólo lectura: etiquetas de ingredientes excluibles (aceptadas/emitidas mientras exista la columna). Optional on input, normalized to [] if absent. */
  readonly excludableIngredientIds?: readonly string[];
  readonly extraGroupId: string | null;
  readonly flavorGroupId: string | null;
  /** Option IDs of extraGroupId that cannot be excluded. Optional on input, normalized to [] if absent. */
  readonly lockedIngredientOptionIds: readonly string[];
}

export type MenuProductFractionV1 = MenuVariantFractionV1;

/** A reusable size preset ("Chica", "Grande") defined once per catalog. */
export interface MenuSizePresetV1 {
  readonly active: boolean;
  readonly displayOrder: number;
  readonly id: string;
  readonly name: string;
}

export const MENU_CATALOG_MAX_SIZE_PRESETS = 24;

/** A size of a product ("Chica", "Grande") with its own whole-unit price. */
export interface MenuProductVariantV1 {
  readonly active: boolean;
  readonly displayOrder: number;
  /** Optional on input (older producers); the normalized output always carries it, `null` when absent. */
  readonly fraction?: MenuVariantFractionV1 | null;
  readonly name: string;
  /** Optional on input (older producers); the normalized output always carries it, `null` when absent. */
  readonly sizePresetId?: string | null;
  readonly sku: string | null;
  readonly unitPriceMinor: number;
  readonly variantId: string;
}

export const MENU_PRODUCT_MAX_VARIANTS = 12;
export const MENU_VARIANT_MAX_EXCLUDABLE_INGREDIENTS = 40;
export const MENU_VARIANT_MAX_LOCKED_INGREDIENTS = 40;

/**
 * Pizza model V2 (additive). Absent `pizzaMode` means a legacy product: no V2 field may be present and
 * existing half-and-half semantics are untouched. `specialty` is a fixed recipe (its ingredients can be
 * removed without discount); `custom` is a base whose first `freeIngredientCount` ingredients are free.
 */
export type MenuPizzaModeV1 = "specialty" | "custom";
export const MENU_PIZZA_MODES: readonly MenuPizzaModeV1[] = Object.freeze(["specialty", "custom"] as const);
export const MENU_PIZZA_MAX_FREE_INGREDIENTS = 40;
/** Legacy input bound: `extraGroupIds` is expanded to options on parse and never emitted. */
export const MENU_PIZZA_MAX_EXTRA_GROUPS = 24;
export const MENU_PIZZA_MAX_EXTRA_OPTIONS = 200;
export const MENU_PIZZA_MAX_ORDER_CHOICE_GROUPS = 200;
export const MENU_PIZZA_MAX_FREE_MODIFIER_GROUPS = 50;
export const MENU_PIZZA_MAX_GROUP_FREE_QUANTITY = 1_000;

export const MENU_PIZZA_MAX_RECIPE_CHOICES = 10;
export const MENU_PIZZA_MAX_RECIPE_CHOICE_OPTIONS = 200;

/**
 * One "this or that" of a specialty's recipe, answered at order time. Up to `pick` chosen options are part of
 * the recipe (included in the price); choosing more charges the rest in full. The picks travel in the half's
 * `ingredientOptionIds`.
 */
export interface MenuPizzaRecipeChoiceV1 {
  readonly optionIds: readonly string[];
  readonly pick: number;
  /** When true, an order that picks fewer than `pick` options is rejected. */
  readonly required: boolean;
}

/** How many selected modifier options of one group are free on the line (the cheapest first). */
export interface MenuModifierGroupFreeQuantityV1 {
  readonly freeQuantity: number;
  readonly groupId: string;
}

/** One choice slot of a package: the operator picks one of `productIds` at order time (included in the package price). */
export interface MenuProductPackageSlotV1 {
  readonly groupId: string;
  readonly name: string;
  readonly productIds: readonly string[];
  readonly slotId: string;
}

/**
 * A modifier group included in a package whose first `freeQuantity` selected options are free;
 * options beyond that quota keep their normal catalog price. `groupId` is kept for wire
 * compatibility and equals `sourceGroupId` once saved by the current package builder (legacy
 * drafts may still carry a generated copy id in `groupId`, which is normalized on load).
 */
export interface MenuProductPackageFreeGroupV1 {
  readonly freeQuantity: number;
  readonly groupId: string;
  readonly sourceGroupId: string;
}

/** Builder metadata of a package product; the real order behavior lives in its generated modifier groups. */
export interface MenuProductPackageV1 {
  readonly freeGroups: readonly MenuProductPackageFreeGroupV1[];
  readonly slots: readonly MenuProductPackageSlotV1[];
}

export interface MenuProductV1 {
  readonly active: boolean;
  /** Pizza V2: omitted on legacy products. */
  readonly pizzaMode?: MenuPizzaModeV1;
  /** Pizza V2: non-negative integer N shared by every base group (custom base). */
  readonly freeIngredientCount?: number;
  /** Pizza V2: groups of the product a custom base picks its N free ingredients from. */
  readonly baseGroupIds?: readonly string[];
  /** Legacy input: normalized to `baseGroupIds: [id]`; never emitted. */
  readonly baseGroupId?: string | null;
  /** Pizza V2: groups chosen at order time on a specialty (required/optional picks). */
  readonly orderChoiceGroupIds?: readonly string[];
  /** Per-group free quotas: the cheapest selected options of each group are free. Any product may use them. */
  readonly freeModifierGroupCounts?: readonly MenuModifierGroupFreeQuantityV1[];
  /** Pizza V2: option ids (from any of `baseGroupIds`) that make up a specialty's recipe. */
  readonly defaultIngredientOptionIds?: readonly string[];
  /** Pizza V2, specialty only: recipe parts chosen at order time; left out when there are none. */
  readonly recipeChoices?: readonly MenuPizzaRecipeChoiceV1[];
  /** Pizza V2: derived as `pizzaMode === "custom"`; a persisted legacy `true` is preserved on read. */
  readonly customizeAtOrder?: boolean;
  /** Pizza V2: loose charged options (never consume N). */
  readonly extraOptionIds?: readonly string[];
  /** Legacy input: expanded to the active options of those groups; never emitted. */
  readonly extraGroupIds?: readonly string[];
  readonly categoryId: string;
  readonly displayOrder: number;
  readonly imagePath: string | null;
  readonly name: string;
  readonly productId: string;
  readonly sku: string | null;
  readonly stationId: string;
  readonly tax: MenuTaxV1 | null;
  readonly unit: string;
  readonly unitPriceMinor: number;
  /** Package builder metadata (not used for pricing; generated groups/options carry the order behavior). */
  readonly package?: MenuProductPackageV1;
  /** Optional on input (older producers); the normalized output always carries it, `[]` when none. */
  readonly variants?: readonly MenuProductVariantV1[];
  /** Optional on input (older producers); the normalized output always carries it, `null` when absent. */
  readonly fraction?: MenuProductFractionV1 | null;
  /**
   * Ordered ids of the restaurant-level modifier groups this product offers (a group may be shared by
   * several products). Optional on input: when absent it is derived from the groups whose legacy
   * `productId` is this product. The normalized output always carries it.
   */
  readonly modifierGroupIds?: readonly string[];
}

export const MENU_PRODUCT_MAX_MODIFIER_GROUPS = 200;

export interface MenuModifierOptionV1 {
  readonly active: boolean;
  /**
   * Never free: it uses no free slot and replaces no removed ingredient, on pizzas, packages or any group with a
   * free quota. Optional on input; the normalized output carries it only when `true`.
   */
  readonly alwaysCharged?: boolean;
  readonly imagePath: string | null;
  readonly maximumQuantity: number | null;
  readonly name: string;
  readonly optionId: string;
  readonly unitPriceMinor: number;
}

/** Shape asserted by the API and the catalog image CHECK constraints. */
export const MENU_IMAGE_PATH_PATTERN =
  /^[0-9a-f-]{36}\/(products|options|groups|categories)\/[0-9a-f-]{36}\/[0-9a-f-]{32}\.(jpg|png|webp)$/u;

export interface MenuModifierGroupV1 {
  readonly active: boolean;
  readonly displayOrder: number;
  readonly groupId: string;
  readonly imagePath?: string | null;
  readonly maximumQuantity: number;
  readonly minimumQuantity: number;
  readonly name: string;
  readonly options: readonly MenuModifierOptionV1[];
  /**
   * Legacy single owner: set only while the group is used by exactly that product (older clients read
   * it). Optional on input; the normalized output always carries it, `null` for a shared or unassigned
   * group. The canonical relation is `MenuProductV1.modifierGroupIds`.
   */
  readonly productId?: string | null;
}

export interface MenuCatalogPayloadV1 {
  readonly catalogVersion: string;
  readonly categories: readonly MenuCategoryV1[];
  readonly currency: string;
  readonly modifierGroups: readonly MenuModifierGroupV1[];
  readonly products: readonly MenuProductV1[];
  /** Optional on input (older producers); the normalized output always carries it, `[]` when absent. */
  readonly sizePresets?: readonly MenuSizePresetV1[];
}

export interface MenuCatalogV1 extends MenuCatalogPayloadV1 {
  readonly replayed: boolean;
  readonly updatedAt: string;
  readonly updatedBy: string;
  readonly version: number;
}

export interface MenuCatalogStateV1 {
  readonly catalog: MenuCatalogV1 | null;
  readonly schemaVersion: typeof MENU_CATALOG_SCHEMA_VERSION;
  readonly scope: BranchScope;
}

export interface SaveMenuCatalogCommandV1 extends MenuCatalogPayloadV1 {
  readonly deviceId: string;
  readonly eventId: string;
  readonly expectedVersion: number;
  readonly idempotencyKey: string;
  readonly occurredAt: string;
  readonly schemaVersion: typeof MENU_CATALOG_SCHEMA_VERSION;
  readonly scope: BranchScope;
}

/** Server-persisted work-in-progress menu; publishing is a separate step. */
export interface MenuCatalogDraftV1 extends MenuCatalogPayloadV1 {
  readonly baseCatalogVersion: string | null;
  readonly baseVersion: number;
  readonly revision: number;
  readonly updatedAt: string;
  readonly updatedBy: string;
}

export interface MenuCatalogDraftStateV1 {
  readonly draft: MenuCatalogDraftV1 | null;
  readonly schemaVersion: typeof MENU_CATALOG_SCHEMA_VERSION;
  readonly scope: BranchScope;
}

export interface SaveMenuCatalogDraftCommandV1 extends MenuCatalogPayloadV1 {
  readonly deviceId: string;
  readonly eventId: string;
  readonly expectedRevision: number;
  readonly idempotencyKey: string;
  readonly occurredAt: string;
  readonly schemaVersion: typeof MENU_CATALOG_SCHEMA_VERSION;
  readonly scope: BranchScope;
}

export interface PublishMenuCatalogDraftCommandV1 {
  readonly catalogVersion: string;
  readonly deviceId: string;
  readonly eventId: string;
  readonly expectedRevision: number;
  readonly idempotencyKey: string;
  readonly occurredAt: string;
  readonly schemaVersion: typeof MENU_CATALOG_SCHEMA_VERSION;
  readonly scope: BranchScope;
}

export const MENU_IMAGE_MAX_DECODED_BYTES = 2_097_152;
const MENU_IMAGE_MAX_BASE64_LENGTH = Math.ceil(MENU_IMAGE_MAX_DECODED_BYTES / 3) * 4;
const MENU_IMAGE_CONTENT_TYPES = Object.freeze(["image/jpeg", "image/png", "image/webp"] as const);
export type MenuImageContentTypeV1 = (typeof MENU_IMAGE_CONTENT_TYPES)[number];

export interface UploadMenuImageCommandV1 {
  readonly contentType: MenuImageContentTypeV1;
  readonly dataBase64: string;
  readonly deviceId: string;
  readonly eventId: string;
  readonly idempotencyKey: string;
  readonly occurredAt: string;
  readonly schemaVersion: typeof MENU_CATALOG_SCHEMA_VERSION;
  readonly scope: BranchScope;
  readonly target: "category" | "group" | "option" | "product";
  readonly targetId: string;
}

export interface CopyMenuImageCommandV1 {
  readonly deviceId: string;
  readonly eventId: string;
  readonly idempotencyKey: string;
  readonly occurredAt: string;
  readonly schemaVersion: typeof MENU_CATALOG_SCHEMA_VERSION;
  readonly scope: BranchScope;
  readonly sourceImagePath: string;
  readonly target: "category" | "group" | "option" | "product";
  readonly targetId: string;
}

export interface MenuImageUploadResultV1 {
  readonly imagePath: string;
  readonly publicUrl: string;
  readonly schemaVersion: typeof MENU_CATALOG_SCHEMA_VERSION;
}

export function parseUploadMenuImageCommandV1(value: unknown): UploadMenuImageCommandV1 | undefined {
  const record = parseExactPlainRecord(value, [
    "schemaVersion", "scope", "target", "targetId", "contentType", "dataBase64",
    "eventId", "idempotencyKey", "deviceId", "occurredAt",
  ]);
  if (record === undefined || ownValue(record, "schemaVersion") !== MENU_CATALOG_SCHEMA_VERSION) return undefined;
  const scope = parseUuidBranchScope(ownValue(record, "scope"));
  const target = ownValue(record, "target");
  const targetId = parseUuid(ownValue(record, "targetId"));
  const contentType = ownValue(record, "contentType");
  const dataBase64 = ownValue(record, "dataBase64");
  const eventId = parseUuid(ownValue(record, "eventId"));
  const idempotencyKey = parseUuid(ownValue(record, "idempotencyKey"));
  const deviceId = parseUuid(ownValue(record, "deviceId"));
  const occurredAt = parseCanonicalTimestamp(ownValue(record, "occurredAt"));
  if (
    scope === undefined
    || (target !== "product" && target !== "option" && target !== "category" && target !== "group")
    || targetId === undefined
    || typeof contentType !== "string"
    || !(MENU_IMAGE_CONTENT_TYPES as readonly string[]).includes(contentType)
    || typeof dataBase64 !== "string"
    || dataBase64.length === 0
    || dataBase64.length > MENU_IMAGE_MAX_BASE64_LENGTH
    || !/^[A-Za-z0-9+/]+={0,2}$/u.test(dataBase64)
    || eventId === undefined
    || idempotencyKey === undefined
    || deviceId === undefined
    || occurredAt === undefined
  ) return undefined;
  return Object.freeze({
    contentType: contentType as MenuImageContentTypeV1,
    dataBase64,
    deviceId,
    eventId,
    idempotencyKey,
    occurredAt,
    schemaVersion: MENU_CATALOG_SCHEMA_VERSION,
    scope,
    target,
    targetId,
  });
}

export function parseCopyMenuImageCommandV1(value: unknown): CopyMenuImageCommandV1 | undefined {
  const record = parseExactPlainRecord(value, [
    "schemaVersion", "scope", "target", "targetId", "sourceImagePath",
    "eventId", "idempotencyKey", "deviceId", "occurredAt",
  ]);
  if (record === undefined || ownValue(record, "schemaVersion") !== MENU_CATALOG_SCHEMA_VERSION) return undefined;
  const scope = parseUuidBranchScope(ownValue(record, "scope"));
  const target = ownValue(record, "target");
  const targetId = parseUuid(ownValue(record, "targetId"));
  const sourceImagePath = ownValue(record, "sourceImagePath");
  const eventId = parseUuid(ownValue(record, "eventId"));
  const idempotencyKey = parseUuid(ownValue(record, "idempotencyKey"));
  const deviceId = parseUuid(ownValue(record, "deviceId"));
  const occurredAt = parseCanonicalTimestamp(ownValue(record, "occurredAt"));
  if (
    scope === undefined
    || (target !== "product" && target !== "option" && target !== "category" && target !== "group")
    || targetId === undefined
    || typeof sourceImagePath !== "string"
    || !MENU_IMAGE_PATH_PATTERN.test(sourceImagePath)
    || sourceImagePath.split("/", 1)[0] !== scope.restaurantId
    || eventId === undefined
    || idempotencyKey === undefined
    || deviceId === undefined
    || occurredAt === undefined
  ) return undefined;
  return Object.freeze({
    deviceId,
    eventId,
    idempotencyKey,
    occurredAt,
    schemaVersion: MENU_CATALOG_SCHEMA_VERSION,
    scope,
    sourceImagePath,
    target,
    targetId,
  });
}

interface DiningTableMutationCommandV1 {
  readonly deviceId: string;
  readonly eventId: string;
  readonly idempotencyKey: string;
  readonly occurredAt: string;
  readonly schemaVersion: typeof DINING_LAYOUT_SCHEMA_VERSION;
  readonly scope: BranchScope;
  readonly tableId: string;
}

export interface CreateDiningTableCommandV1 extends DiningTableMutationCommandV1 {
  readonly capacity: number;
  readonly layout: DiningTableGeometryV1;
  readonly name: string;
  readonly shape: DiningTableShape;
  readonly zoneId: string;
}

export interface UpdateDiningTableLayoutCommandV1 extends DiningTableMutationCommandV1 {
  readonly expectedVersion: number;
  readonly layout: DiningTableGeometryV1;
}

export interface UpdateDiningTableDetailsCommandV1 extends DiningTableMutationCommandV1 {
  readonly expectedVersion: number;
  readonly name: string;
  readonly capacity: number;
  readonly shape: DiningTableShape;
}

export function parseSaveMenuCatalogCommandV1(value: unknown): SaveMenuCatalogCommandV1 | undefined {
  const requiredKeys = [
    "schemaVersion", "scope", "eventId", "idempotencyKey", "deviceId", "occurredAt",
    "expectedVersion", "catalogVersion", "currency", "categories", "products", "modifierGroups",
  ];
  const record = parseExactPlainRecord(value, [...requiredKeys, "sizePresets"]) ?? parseExactPlainRecord(value, requiredKeys);
  if (record === undefined || ownValue(record, "schemaVersion") !== MENU_CATALOG_SCHEMA_VERSION) return undefined;
  const scope = parseUuidBranchScope(ownValue(record, "scope"));
  const eventId = parseUuid(ownValue(record, "eventId"));
  const idempotencyKey = parseUuid(ownValue(record, "idempotencyKey"));
  const deviceId = parseUuid(ownValue(record, "deviceId"));
  const occurredAt = parseCanonicalTimestamp(ownValue(record, "occurredAt"));
  const expectedVersion = parseBoundedInteger(ownValue(record, "expectedVersion"), 0, Number.MAX_SAFE_INTEGER);
  const payload = parseMenuCatalogPayload(record);
  if (
    scope === undefined
    || eventId === undefined
    || idempotencyKey === undefined
    || deviceId === undefined
    || occurredAt === undefined
    || expectedVersion === undefined
    || payload === undefined
  ) return undefined;
  return Object.freeze({
    ...payload,
    deviceId,
    eventId,
    expectedVersion,
    idempotencyKey,
    occurredAt,
    schemaVersion: MENU_CATALOG_SCHEMA_VERSION,
    scope,
  });
}

export function parseMenuCatalogV1(value: unknown): MenuCatalogV1 | undefined {
  const requiredKeys = [
    "catalogVersion", "currency", "categories", "products", "modifierGroups",
    "version", "updatedAt", "updatedBy", "replayed",
  ];
  const record = parseExactPlainRecord(value, [...requiredKeys, "sizePresets"]) ?? parseExactPlainRecord(value, requiredKeys);
  if (record === undefined) return undefined;
  const payload = parseMenuCatalogPayload(record);
  const version = parseBoundedInteger(ownValue(record, "version"), 1, Number.MAX_SAFE_INTEGER);
  const updatedAt = parseCanonicalTimestamp(ownValue(record, "updatedAt"));
  const updatedBy = parseUuid(ownValue(record, "updatedBy"));
  const replayed = ownValue(record, "replayed");
  if (payload === undefined || version === undefined || updatedAt === undefined || updatedBy === undefined || typeof replayed !== "boolean") return undefined;
  return Object.freeze({ ...payload, replayed, updatedAt, updatedBy, version });
}

export function parseMenuCatalogStateV1(value: unknown): MenuCatalogStateV1 | undefined {
  const record = parseExactPlainRecord(value, ["schemaVersion", "scope", "catalog"]);
  if (record === undefined || ownValue(record, "schemaVersion") !== MENU_CATALOG_SCHEMA_VERSION) return undefined;
  const scope = parseUuidBranchScope(ownValue(record, "scope"));
  const rawCatalog = ownValue(record, "catalog");
  const catalog = rawCatalog === null ? null : parseMenuCatalogV1(rawCatalog);
  if (scope === undefined || catalog === undefined) return undefined;
  return Object.freeze({ catalog, schemaVersion: MENU_CATALOG_SCHEMA_VERSION, scope });
}

export function parseSaveMenuCatalogDraftCommandV1(value: unknown): SaveMenuCatalogDraftCommandV1 | undefined {
  const requiredKeys = [
    "schemaVersion", "scope", "eventId", "idempotencyKey", "deviceId", "occurredAt",
    "expectedRevision", "catalogVersion", "currency", "categories", "products", "modifierGroups",
  ];
  const record = parseExactPlainRecord(value, [...requiredKeys, "sizePresets"]) ?? parseExactPlainRecord(value, requiredKeys);
  if (record === undefined || ownValue(record, "schemaVersion") !== MENU_CATALOG_SCHEMA_VERSION) return undefined;
  const scope = parseUuidBranchScope(ownValue(record, "scope"));
  const eventId = parseUuid(ownValue(record, "eventId"));
  const idempotencyKey = parseUuid(ownValue(record, "idempotencyKey"));
  const deviceId = parseUuid(ownValue(record, "deviceId"));
  const occurredAt = parseCanonicalTimestamp(ownValue(record, "occurredAt"));
  const expectedRevision = parseBoundedInteger(ownValue(record, "expectedRevision"), 0, Number.MAX_SAFE_INTEGER);
  const payload = parseMenuCatalogPayload(record);
  if (
    scope === undefined
    || eventId === undefined
    || idempotencyKey === undefined
    || deviceId === undefined
    || occurredAt === undefined
    || expectedRevision === undefined
    || payload === undefined
  ) return undefined;
  return Object.freeze({
    ...payload,
    deviceId,
    eventId,
    expectedRevision,
    idempotencyKey,
    occurredAt,
    schemaVersion: MENU_CATALOG_SCHEMA_VERSION,
    scope,
  });
}

export function parseMenuCatalogDraftV1(value: unknown): MenuCatalogDraftV1 | undefined {
  const requiredKeys = [
    "catalogVersion", "currency", "categories", "products", "modifierGroups",
    "baseCatalogVersion", "baseVersion", "revision", "updatedAt", "updatedBy",
  ];
  const record = parseExactPlainRecord(value, [...requiredKeys, "sizePresets"]) ?? parseExactPlainRecord(value, requiredKeys);
  if (record === undefined) return undefined;
  const payload = parseMenuCatalogPayload(record);
  const rawBaseCatalogVersion = ownValue(record, "baseCatalogVersion");
  const baseCatalogVersion = rawBaseCatalogVersion === null ? null : parseUuid(rawBaseCatalogVersion);
  const baseVersion = parseBoundedInteger(ownValue(record, "baseVersion"), 0, Number.MAX_SAFE_INTEGER);
  const revision = parseBoundedInteger(ownValue(record, "revision"), 1, Number.MAX_SAFE_INTEGER);
  const updatedAt = parseCanonicalTimestamp(ownValue(record, "updatedAt"));
  const updatedBy = parseUuid(ownValue(record, "updatedBy"));
  if (
    payload === undefined
    || baseCatalogVersion === undefined
    || baseVersion === undefined
    || revision === undefined
    || updatedAt === undefined
    || updatedBy === undefined
  ) return undefined;
  return Object.freeze({ ...payload, baseCatalogVersion, baseVersion, revision, updatedAt, updatedBy });
}

export function parseMenuCatalogDraftStateV1(value: unknown): MenuCatalogDraftStateV1 | undefined {
  const record = parseExactPlainRecord(value, ["schemaVersion", "scope", "draft"]);
  if (record === undefined || ownValue(record, "schemaVersion") !== MENU_CATALOG_SCHEMA_VERSION) return undefined;
  const scope = parseUuidBranchScope(ownValue(record, "scope"));
  const rawDraft = ownValue(record, "draft");
  const draft = rawDraft === null ? null : parseMenuCatalogDraftV1(rawDraft);
  if (scope === undefined || draft === undefined) return undefined;
  return Object.freeze({ draft, schemaVersion: MENU_CATALOG_SCHEMA_VERSION, scope });
}

export function parsePublishMenuCatalogDraftCommandV1(value: unknown): PublishMenuCatalogDraftCommandV1 | undefined {
  const record = parseExactPlainRecord(value, [
    "schemaVersion", "scope", "eventId", "idempotencyKey", "deviceId", "occurredAt",
    "expectedRevision", "catalogVersion",
  ]);
  if (record === undefined || ownValue(record, "schemaVersion") !== MENU_CATALOG_SCHEMA_VERSION) return undefined;
  const scope = parseUuidBranchScope(ownValue(record, "scope"));
  const eventId = parseUuid(ownValue(record, "eventId"));
  const idempotencyKey = parseUuid(ownValue(record, "idempotencyKey"));
  const deviceId = parseUuid(ownValue(record, "deviceId"));
  const occurredAt = parseCanonicalTimestamp(ownValue(record, "occurredAt"));
  const expectedRevision = parseBoundedInteger(ownValue(record, "expectedRevision"), 1, Number.MAX_SAFE_INTEGER);
  const catalogVersion = parseUuid(ownValue(record, "catalogVersion"));
  if (
    scope === undefined
    || eventId === undefined
    || idempotencyKey === undefined
    || deviceId === undefined
    || occurredAt === undefined
    || expectedRevision === undefined
    || catalogVersion === undefined
  ) return undefined;
  return Object.freeze({
    catalogVersion,
    deviceId,
    eventId,
    expectedRevision,
    idempotencyKey,
    occurredAt,
    schemaVersion: MENU_CATALOG_SCHEMA_VERSION,
    scope,
  });
}

export interface MenuProductsOrderUsageQueryV1 {
  readonly schemaVersion: typeof MENU_CATALOG_SCHEMA_VERSION;
  readonly scope: BranchScope;
  readonly productIds: readonly string[];
}

export interface MenuProductsOrderUsageResultV1 {
  readonly schemaVersion: typeof MENU_CATALOG_SCHEMA_VERSION;
  readonly usedProductIds: readonly string[];
}

function parseUuidList(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > 200) return undefined;
  const ids: string[] = [];
  for (const entry of value) {
    const id = parseUuid(entry);
    if (id === undefined || ids.includes(id)) return undefined;
    ids.push(id);
  }
  return Object.freeze(ids);
}

export function parseMenuProductsOrderUsageQueryV1(value: unknown): MenuProductsOrderUsageQueryV1 | undefined {
  const record = parseExactPlainRecord(value, ["schemaVersion", "scope", "productIds"]);
  if (record === undefined || ownValue(record, "schemaVersion") !== MENU_CATALOG_SCHEMA_VERSION) return undefined;
  const scope = parseUuidBranchScope(ownValue(record, "scope"));
  const productIds = parseUuidList(ownValue(record, "productIds"));
  if (scope === undefined || productIds === undefined) return undefined;
  return Object.freeze({ productIds, schemaVersion: MENU_CATALOG_SCHEMA_VERSION, scope });
}

export function parseMenuProductsOrderUsageResultV1(value: unknown): MenuProductsOrderUsageResultV1 | undefined {
  const record = parseExactPlainRecord(value, ["schemaVersion", "usedProductIds"]);
  if (record === undefined || ownValue(record, "schemaVersion") !== MENU_CATALOG_SCHEMA_VERSION) return undefined;
  const raw = ownValue(record, "usedProductIds");
  const usedProductIds = raw instanceof Array && raw.length === 0 ? Object.freeze([] as string[]) : parseUuidList(raw);
  if (usedProductIds === undefined) return undefined;
  return Object.freeze({ schemaVersion: MENU_CATALOG_SCHEMA_VERSION, usedProductIds });
}

export function parseCreateDiningZoneCommandV1(value: unknown): CreateDiningZoneCommandV1 | undefined {
  const record = parseExactPlainRecord(value, [
    "schemaVersion",
    "scope",
    "zoneId",
    "eventId",
    "idempotencyKey",
    "deviceId",
    "occurredAt",
    "name",
  ]);
  if (record === undefined || ownValue(record, "schemaVersion") !== DINING_ZONE_SCHEMA_VERSION) return undefined;
  const scope = parseUuidBranchScope(ownValue(record, "scope"));
  const zoneId = parseUuid(ownValue(record, "zoneId"));
  const eventId = parseUuid(ownValue(record, "eventId"));
  const idempotencyKey = parseUuid(ownValue(record, "idempotencyKey"));
  const deviceId = parseUuid(ownValue(record, "deviceId"));
  const occurredAt = parseCanonicalTimestamp(ownValue(record, "occurredAt"));
  const name = parseDisplayName(ownValue(record, "name"), 80);
  if (
    scope === undefined
    || zoneId === undefined
    || eventId === undefined
    || idempotencyKey === undefined
    || deviceId === undefined
    || occurredAt === undefined
    || name === undefined
  ) return undefined;
  return Object.freeze({
    deviceId,
    eventId,
    idempotencyKey,
    name,
    occurredAt,
    schemaVersion: DINING_ZONE_SCHEMA_VERSION,
    scope,
    zoneId,
  });
}

export function parseDiningZoneV1(value: unknown): DiningZoneV1 | undefined {
  const record = parseExactPlainRecord(value, [
    "schemaVersion",
    "scope",
    "zoneId",
    "name",
    "version",
    "createdAt",
    "createdBy",
    "replayed",
  ]);
  if (record === undefined || ownValue(record, "schemaVersion") !== DINING_ZONE_SCHEMA_VERSION) return undefined;
  const scope = parseUuidBranchScope(ownValue(record, "scope"));
  const zoneId = parseUuid(ownValue(record, "zoneId"));
  const name = parseDisplayName(ownValue(record, "name"), 80);
  const version = ownValue(record, "version");
  const createdAt = parseCanonicalTimestamp(ownValue(record, "createdAt"));
  const createdBy = parseUuid(ownValue(record, "createdBy"));
  const replayed = ownValue(record, "replayed");
  if (
    scope === undefined
    || zoneId === undefined
    || name === undefined
    || typeof version !== "number"
    || !Number.isSafeInteger(version)
    || version < 1
    || createdAt === undefined
    || createdBy === undefined
    || typeof replayed !== "boolean"
  ) return undefined;
  return Object.freeze({
    createdAt,
    createdBy,
    name,
    replayed,
    schemaVersion: DINING_ZONE_SCHEMA_VERSION,
    scope,
    version,
    zoneId,
  });
}

export function parseCreateDiningTableCommandV1(value: unknown): CreateDiningTableCommandV1 | undefined {
  const record = parseExactPlainRecord(value, [
    "schemaVersion", "scope", "tableId", "zoneId", "eventId", "idempotencyKey", "deviceId",
    "occurredAt", "name", "capacity", "shape", "layout",
  ]);
  if (record === undefined || ownValue(record, "schemaVersion") !== DINING_LAYOUT_SCHEMA_VERSION) return undefined;
  const common = parseDiningTableMutation(record);
  const zoneId = parseUuid(ownValue(record, "zoneId"));
  const name = parseDisplayName(ownValue(record, "name"), 40);
  const capacity = parseBoundedInteger(ownValue(record, "capacity"), 1, 50);
  const shape = parseDiningTableShape(ownValue(record, "shape"));
  const layout = parseDiningTableGeometryV1(ownValue(record, "layout"));
  if (common === undefined || zoneId === undefined || name === undefined || capacity === undefined || shape === undefined || layout === undefined) return undefined;
  return Object.freeze({ ...common, capacity, layout, name, shape, zoneId });
}

export function parseUpdateDiningTableLayoutCommandV1(value: unknown): UpdateDiningTableLayoutCommandV1 | undefined {
  const record = parseExactPlainRecord(value, [
    "schemaVersion", "scope", "tableId", "eventId", "idempotencyKey", "deviceId", "occurredAt",
    "expectedVersion", "layout",
  ]);
  if (record === undefined || ownValue(record, "schemaVersion") !== DINING_LAYOUT_SCHEMA_VERSION) return undefined;
  const common = parseDiningTableMutation(record);
  const expectedVersion = parseBoundedInteger(ownValue(record, "expectedVersion"), 1, Number.MAX_SAFE_INTEGER);
  const layout = parseDiningTableGeometryV1(ownValue(record, "layout"));
  if (common === undefined || expectedVersion === undefined || layout === undefined) return undefined;
  return Object.freeze({ ...common, expectedVersion, layout });
}

export function parseUpdateDiningTableDetailsCommandV1(value: unknown): UpdateDiningTableDetailsCommandV1 | undefined {
  const record = parseExactPlainRecord(value, [
    "schemaVersion", "scope", "tableId", "eventId", "idempotencyKey", "deviceId", "occurredAt",
    "expectedVersion", "name", "capacity", "shape",
  ]);
  if (record === undefined || ownValue(record, "schemaVersion") !== DINING_LAYOUT_SCHEMA_VERSION) return undefined;
  const common = parseDiningTableMutation(record);
  const expectedVersion = parseBoundedInteger(ownValue(record, "expectedVersion"), 1, Number.MAX_SAFE_INTEGER);
  const name = parseDisplayName(ownValue(record, "name"), 40);
  const capacity = parseBoundedInteger(ownValue(record, "capacity"), 1, 50);
  const shape = parseDiningTableShape(ownValue(record, "shape"));
  if (common === undefined || expectedVersion === undefined || name === undefined || capacity === undefined || shape === undefined) return undefined;
  return Object.freeze({ ...common, capacity, expectedVersion, name, shape });
}

export function parseDiningTableV1(value: unknown): DiningTableV1 | undefined {
  const record = parseExactPlainRecord(value, [
    "schemaVersion", "scope", "tableId", "zoneId", "name", "capacity", "shape", "layout",
    "version", "updatedAt", "updatedBy", "replayed",
  ]);
  if (record === undefined || ownValue(record, "schemaVersion") !== DINING_LAYOUT_SCHEMA_VERSION) return undefined;
  const scope = parseUuidBranchScope(ownValue(record, "scope"));
  const tableId = parseUuid(ownValue(record, "tableId"));
  const zoneId = parseUuid(ownValue(record, "zoneId"));
  const name = parseDisplayName(ownValue(record, "name"), 40);
  const capacity = parseBoundedInteger(ownValue(record, "capacity"), 1, 50);
  const shape = parseDiningTableShape(ownValue(record, "shape"));
  const layout = parseDiningTableGeometryV1(ownValue(record, "layout"));
  const version = parseBoundedInteger(ownValue(record, "version"), 1, Number.MAX_SAFE_INTEGER);
  const updatedAt = parseCanonicalTimestamp(ownValue(record, "updatedAt"));
  const updatedBy = parseUuid(ownValue(record, "updatedBy"));
  const replayed = ownValue(record, "replayed");
  if (scope === undefined || tableId === undefined || zoneId === undefined || name === undefined || capacity === undefined || shape === undefined || layout === undefined || version === undefined || updatedAt === undefined || updatedBy === undefined || typeof replayed !== "boolean") return undefined;
  return Object.freeze({ capacity, layout, name, replayed, schemaVersion: DINING_LAYOUT_SCHEMA_VERSION, scope, shape, tableId, updatedAt, updatedBy, version, zoneId });
}

export function parseDiningLayoutV1(value: unknown): DiningLayoutV1 | undefined {
  const record = parseExactPlainRecord(value, ["schemaVersion", "scope", "zones"]);
  if (record === undefined || ownValue(record, "schemaVersion") !== DINING_LAYOUT_SCHEMA_VERSION) return undefined;
  const scope = parseUuidBranchScope(ownValue(record, "scope"));
  const rawZones = parseExactArray(ownValue(record, "zones"), 100);
  if (scope === undefined || rawZones === undefined) return undefined;
  const zones: DiningLayoutZoneV1[] = [];
  let previousZoneId: string | undefined;
  for (const rawZone of rawZones) {
    const zoneRecord = parseExactPlainRecord(rawZone, ["zoneId", "name", "version", "tables"]);
    if (zoneRecord === undefined) return undefined;
    const zoneId = parseUuid(ownValue(zoneRecord, "zoneId"));
    const name = parseDisplayName(ownValue(zoneRecord, "name"), 80);
    const version = parseBoundedInteger(ownValue(zoneRecord, "version"), 1, Number.MAX_SAFE_INTEGER);
    const rawTables = parseExactArray(ownValue(zoneRecord, "tables"), 500);
    if (zoneId === undefined || name === undefined || version === undefined || rawTables === undefined || (previousZoneId !== undefined && compareCodeUnits(previousZoneId, zoneId) >= 0)) return undefined;
    previousZoneId = zoneId;
    const tables: DiningTableV1[] = [];
    let previousTableId: string | undefined;
    for (const rawTable of rawTables) {
      const table = parseDiningTableV1(rawTable);
      if (table === undefined || table.zoneId !== zoneId || table.scope.restaurantId !== scope.restaurantId || table.scope.branchId !== scope.branchId || (previousTableId !== undefined && compareCodeUnits(previousTableId, table.tableId) >= 0)) return undefined;
      previousTableId = table.tableId;
      tables.push(table);
    }
    zones.push(Object.freeze({ name, tables: Object.freeze(tables), version, zoneId }));
  }
  return Object.freeze({ schemaVersion: DINING_LAYOUT_SCHEMA_VERSION, scope, zones: Object.freeze(zones) });
}

/**
 * Parses the exact minimum restaurant scope shape. Invalid input is rejected
 * with `undefined`; callers must not fall back to an implicit tenant scope.
 */
export function parseRestaurantScope(value: unknown): RestaurantScope | undefined {
  const record = parseExactPlainRecord(value, ["restaurantId"]);
  if (record === undefined) return undefined;

  const restaurantId = parseNonEmptyId(record, "restaurantId");
  if (restaurantId === undefined) return undefined;

  return Object.freeze({ restaurantId: restaurantId as RestaurantId });
}

/**
 * Parses the exact minimum restaurant-and-branch scope shape. Invalid input
 * is rejected with `undefined`; callers must not widen it to a restaurant.
 */
export function parseBranchScope(value: unknown): BranchScope | undefined {
  const record = parseExactPlainRecord(value, ["restaurantId", "branchId"]);
  if (record === undefined) return undefined;

  const restaurantId = parseNonEmptyId(record, "restaurantId");
  const branchId = parseNonEmptyId(record, "branchId");
  if (restaurantId === undefined || branchId === undefined) return undefined;

  return Object.freeze({
    restaurantId: restaurantId as RestaurantId,
    branchId: branchId as BranchId,
  });
}

/** Parses the exact, ordered membership directory response returned by Nest. */
export function parseBranchMembershipListV1(value: unknown): BranchMembershipListV1 | undefined {
  const record = parseExactPlainRecord(value, ["schemaVersion", "memberships"]);
  if (record === undefined || ownValue(record, "schemaVersion") !== BRANCH_MEMBERSHIP_LIST_SCHEMA_VERSION) {
    return undefined;
  }

  const rawMemberships = parseExactArray(ownValue(record, "memberships"), 500);
  if (rawMemberships === undefined) return undefined;

  const memberships: BranchMembershipSummaryV1[] = [];
  let previousKey: string | undefined;
  for (const rawMembership of rawMemberships) {
    const membership = parseBranchMembershipSummary(rawMembership);
    if (membership === undefined) return undefined;
    const key = `${membership.scope.restaurantId}\u0000${membership.scope.branchId}`;
    if (previousKey !== undefined && compareCodeUnits(previousKey, key) >= 0) return undefined;
    previousKey = key;
    memberships.push(membership);
  }

  return Object.freeze({
    memberships: Object.freeze(memberships),
    schemaVersion: BRANCH_MEMBERSHIP_LIST_SCHEMA_VERSION,
  });
}

/** Parses the existing, unversioned-on-wire v1 branch authorization response. */
export function parseBranchAuthorizationV1(value: unknown): BranchAuthorizationV1 | undefined {
  const record = parseExactPlainRecord(value, ["branchId", "restaurantId", "roles"]);
  if (record === undefined) return undefined;

  const branchId = parseUuid(ownValue(record, "branchId"));
  const restaurantId = parseUuid(ownValue(record, "restaurantId"));
  const rawRoles = parseExactArray(ownValue(record, "roles"), MEMBERSHIP_ROLE_CODES.length);
  if (branchId === undefined || restaurantId === undefined || rawRoles === undefined || rawRoles.length === 0) {
    return undefined;
  }

  const roles: MembershipRoleCode[] = [];
  for (const rawRole of rawRoles) {
    if (
      typeof rawRole !== "string"
      || !(MEMBERSHIP_ROLE_CODES as readonly string[]).includes(rawRole)
      || roles.includes(rawRole as MembershipRoleCode)
    ) return undefined;
    roles.push(rawRole as MembershipRoleCode);
  }

  return Object.freeze({
    branchId: branchId as BranchId,
    restaurantId: restaurantId as RestaurantId,
    roles: Object.freeze(roles),
  });
}

/** Parses the versioned branch context used by operational clients. */
export function parseBranchOperationalContextV1(value: unknown): BranchOperationalContextV1 | undefined {
  const extended = parseExactPlainRecord(value, [
    "roles", "schemaVersion", "scope", "timeZone", "branchName", "locality", "region", "countryCode",
  ]);
  const legacy = extended === undefined
    ? parseExactPlainRecord(value, ["roles", "schemaVersion", "scope", "timeZone"])
    : undefined;
  const record = extended ?? legacy;
  if (record === undefined || ownValue(record, "schemaVersion") !== BRANCH_OPERATIONAL_CONTEXT_SCHEMA_VERSION) {
    return undefined;
  }

  const scope = parseNormalizedUuidBranchScope(ownValue(record, "scope"));
  const rawRoles = parseExactArray(ownValue(record, "roles"), MEMBERSHIP_ROLE_CODES.length);
  const timeZone = parseTimeZone(ownValue(record, "timeZone"));
  if (scope === undefined || rawRoles === undefined || rawRoles.length === 0 || timeZone === undefined) return undefined;

  const roles: MembershipRoleCode[] = [];
  for (const rawRole of rawRoles) {
    if (
      typeof rawRole !== "string"
      || !(MEMBERSHIP_ROLE_CODES as readonly string[]).includes(rawRole)
      || roles.includes(rawRole as MembershipRoleCode)
    ) return undefined;
    roles.push(rawRole as MembershipRoleCode);
  }

  if (extended !== undefined) {
    const branchName = parseDisplayName(ownValue(record, "branchName"), 200);
    const locality = parseDisplayName(ownValue(record, "locality"), 200);
    const region = parseDisplayName(ownValue(record, "region"), 200);
    const rawCountryCode = ownValue(record, "countryCode");
    if (branchName === undefined || locality === undefined || region === undefined
      || typeof rawCountryCode !== "string" || !/^[A-Z]{2}$/u.test(rawCountryCode)) return undefined;
    return Object.freeze({
      roles: Object.freeze(roles),
      schemaVersion: BRANCH_OPERATIONAL_CONTEXT_SCHEMA_VERSION,
      scope,
      timeZone,
      branchName,
      locality,
      region,
      countryCode: rawCountryCode,
    });
  }

  return Object.freeze({
    roles: Object.freeze(roles),
    schemaVersion: BRANCH_OPERATIONAL_CONTEXT_SCHEMA_VERSION,
    scope,
    timeZone,
  });
}

type PlainRecord = Record<string, unknown>;

function parseExactPlainRecord(value: unknown, expectedKeys: readonly string[]): PlainRecord | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;

  try {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return undefined;

    const ownKeys = Reflect.ownKeys(value);
    if (ownKeys.length !== expectedKeys.length) return undefined;

    for (const expectedKey of expectedKeys) {
      if (!ownKeys.includes(expectedKey)) return undefined;

      const descriptor = Object.getOwnPropertyDescriptor(value, expectedKey);
      if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) return undefined;
    }

    return value as PlainRecord;
  } catch {
    // Proxy traps and hostile objects must not make scope validation permissive.
    return undefined;
  }
}

function parseNonEmptyId(record: PlainRecord, key: string): string | undefined {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  if (descriptor === undefined || !("value" in descriptor)) return undefined;

  const value = descriptor.value;
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function parseBranchMembershipSummary(value: unknown): BranchMembershipSummaryV1 | undefined {
  const record = parseExactPlainRecord(value, ["scope", "restaurantName", "branchName", "roles"]);
  if (record === undefined) return undefined;
  const scope = parseBranchScope(ownValue(record, "scope"));
  const restaurantName = parseDisplayName(ownValue(record, "restaurantName"));
  const branchName = parseDisplayName(ownValue(record, "branchName"));
  const rawRoles = parseExactArray(ownValue(record, "roles"), MEMBERSHIP_ROLE_CODES.length);
  if (
    scope === undefined
    || !uuidPattern.test(scope.restaurantId)
    || !uuidPattern.test(scope.branchId)
    || restaurantName === undefined
    || branchName === undefined
    || rawRoles === undefined
    || rawRoles.length === 0
  ) return undefined;

  const roles: MembershipRoleCode[] = [];
  let previousRole: string | undefined;
  for (const rawRole of rawRoles) {
    if (typeof rawRole !== "string" || !(MEMBERSHIP_ROLE_CODES as readonly string[]).includes(rawRole)) return undefined;
    if (previousRole !== undefined && compareCodeUnits(previousRole, rawRole) >= 0) return undefined;
    previousRole = rawRole;
    roles.push(rawRole as MembershipRoleCode);
  }

  return Object.freeze({ branchName, restaurantName, roles: Object.freeze(roles), scope });
}

function parseExactArray(value: unknown, maximumLength: number): readonly unknown[] | undefined {
  if (!Array.isArray(value)) return undefined;
  try {
    if (Object.getPrototypeOf(value) !== Array.prototype || value.length > maximumLength) return undefined;
    const keys = Reflect.ownKeys(value);
    if (keys.some((key) => typeof key !== "string" || (key !== "length" && !/^(0|[1-9]\d*)$/u.test(key)))) {
      return undefined;
    }
    const result: unknown[] = [];
    for (let index = 0; index < value.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) return undefined;
      result.push(descriptor.value);
    }
    return result;
  } catch {
    return undefined;
  }
}

function ownValue(record: PlainRecord, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  return descriptor !== undefined && "value" in descriptor ? descriptor.value : undefined;
}

function parseDisplayName(value: unknown, maximumLength = 120): string | undefined {
  return typeof value === "string"
    && value === value.trim()
    && value.length > 0
    && value.length <= maximumLength
    && !/[\u0000-\u001f\u007f]/u.test(value)
    ? value
    : undefined;
}

function parseTimeZone(value: unknown): string | undefined {
  if (
    typeof value !== "string"
    || value !== value.trim()
    || value.length < 1
    || value.length > 100
    || /[\u0000-\u001f\u007f]/u.test(value)
  ) return undefined;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value }).format();
    return value;
  } catch {
    return undefined;
  }
}

function parseUuidBranchScope(value: unknown): BranchScope | undefined {
  const scope = parseBranchScope(value);
  return scope !== undefined && uuidPattern.test(scope.restaurantId) && uuidPattern.test(scope.branchId)
    ? scope
    : undefined;
}

function parseNormalizedUuidBranchScope(value: unknown): BranchScope | undefined {
  const scope = parseBranchScope(value);
  if (scope === undefined) return undefined;
  const restaurantId = parseUuid(scope.restaurantId);
  const branchId = parseUuid(scope.branchId);
  return restaurantId === undefined || branchId === undefined
    ? undefined
    : Object.freeze({ branchId: branchId as BranchId, restaurantId: restaurantId as RestaurantId });
}

function parseUuid(value: unknown): string | undefined {
  return typeof value === "string" && uuidPattern.test(value) ? value.toLowerCase() : undefined;
}

function parseMenuCatalogPayload(record: PlainRecord): MenuCatalogPayloadV1 | undefined {
  const catalogVersion = parseUuid(ownValue(record, "catalogVersion"));
  const currencyValue = ownValue(record, "currency");
  const currency = typeof currencyValue === "string" && /^[A-Z]{3}$/u.test(currencyValue)
    ? currencyValue
    : undefined;
  const rawCategories = parseExactArray(ownValue(record, "categories"), 200);
  const rawProducts = parseExactArray(ownValue(record, "products"), 2_000);
  const rawModifierGroups = parseExactArray(ownValue(record, "modifierGroups"), 2_000);
  const rawSizePresets = Object.hasOwn(record, "sizePresets")
    ? parseExactArray(ownValue(record, "sizePresets"), MENU_CATALOG_MAX_SIZE_PRESETS)
    : [];
  if (
    catalogVersion === undefined
    || currency === undefined
    || rawCategories === undefined
    || rawProducts === undefined
    || rawModifierGroups === undefined
    || rawSizePresets === undefined
  ) return undefined;

  const categories = rawCategories.map(parseMenuCategoryV1);
  const products = rawProducts.map(parseMenuProductV1);
  const modifierGroups = rawModifierGroups.map(parseMenuModifierGroupV1);
  const sizePresets = rawSizePresets.map(parseMenuSizePresetV1);
  if (
    categories.some(isUndefined)
    || products.some(isUndefined)
    || modifierGroups.some(isUndefined)
    || sizePresets.some(isUndefined)
  ) return undefined;

  const definedSizePresets = sizePresets as MenuSizePresetV1[];
  const presetIds = new Set<string>();
  const presetNames = new Set<string>();
  for (const preset of definedSizePresets) {
    const nameKey = preset.name.toLowerCase();
    if (presetIds.has(preset.id) || presetNames.has(nameKey)) return undefined;
    presetIds.add(preset.id);
    presetNames.add(nameKey);
  }
  definedSizePresets.sort((left, right) => left.displayOrder - right.displayOrder || compareCodeUnits(left.id, right.id));

  const definedCategories = categories as MenuCategoryV1[];
  const definedProducts = products as MenuProductV1[];
  const definedModifierGroups = modifierGroups as MenuModifierGroupV1[];
  const categoryIds = new Set(definedCategories.map(({ categoryId }) => categoryId));
  const productIds = new Set(definedProducts.map(({ productId }) => productId));
  if (categoryIds.size !== definedCategories.length || productIds.size !== definedProducts.length) return undefined;
  if (definedProducts.some(({ categoryId }) => !categoryIds.has(categoryId))) return undefined;

  const groupIds = new Set<string>();
  for (const group of definedModifierGroups) {
    if (groupIds.has(group.groupId)) return undefined;
    groupIds.add(group.groupId);
    if (group.productId !== undefined && group.productId !== null && !productIds.has(group.productId)) return undefined;
  }

  // Canonical relation: product.modifierGroupIds. Older producers omit it; derive it from the legacy owner.
  const legacyGroupsByProduct = new Map<string, string[]>();
  for (const group of [...definedModifierGroups].sort(compareModifierGroupOrder)) {
    if (group.productId === undefined || group.productId === null) continue;
    legacyGroupsByProduct.set(group.productId, [...(legacyGroupsByProduct.get(group.productId) ?? []), group.groupId]);
  }
  for (let index = 0; index < definedProducts.length; index += 1) {
    const product = definedProducts[index]!;
    const listed = product.modifierGroupIds ?? legacyGroupsByProduct.get(product.productId) ?? [];
    if (listed.some((groupId) => !groupIds.has(groupId))) return undefined;
    definedProducts[index] = Object.freeze({ ...product, modifierGroupIds: Object.freeze([...listed]) });
  }
  const groupsById = new Map(definedModifierGroups.map((group) => [group.groupId, group]));
  for (const product of definedProducts) {
    for (const groupId of product.modifierGroupIds ?? []) {
      const owner = groupsById.get(groupId)?.productId;
      if (owner !== undefined && owner !== null && owner !== product.productId) return undefined;
    }
  }
  for (const group of definedModifierGroups) {
    if (group.productId === undefined || group.productId === null) continue;
    const owner = definedProducts.find(({ productId }) => productId === group.productId);
    if (owner?.modifierGroupIds?.includes(group.groupId) !== true) return undefined;
  }
  for (let index = 0; index < definedProducts.length; index += 1) {
    const product = definedProducts[index]!;
    const canonical = canonicalizeMenuProductPizzaV1(product, groupsById);
    if (canonical === undefined) return undefined;
    definedProducts[index] = canonical;
  }
  for (const product of definedProducts) {
    const configs = [product.fraction, ...(product.variants ?? []).map((variant) => variant.fraction)];
    for (const config of configs) {
      for (const groupId of [config?.flavorGroupId, config?.extraGroupId]) {
        if (groupId !== undefined && groupId !== null && product.modifierGroupIds?.includes(groupId) !== true) return undefined;
      }
    }
  }

  const skus = new Set<string>();
  for (const { sku } of definedProducts) {
    if (sku === null) continue;
    if (skus.has(sku)) return undefined;
    skus.add(sku);
  }

  for (const product of definedProducts) {
    let required = 0;
    for (const groupId of product.modifierGroupIds ?? []) {
      const group = groupsById.get(groupId)!;
      if (group.active && group.minimumQuantity > 0) required += 1;
    }
    if (required > MAX_ORDER_ITEM_MODIFIER_GROUPS) return undefined;
  }

  definedCategories.sort(compareMenuEntityOrder);
  definedProducts.sort(compareMenuEntityOrder);
  definedModifierGroups.sort(compareModifierGroupOrder);
  return Object.freeze({
    catalogVersion,
    categories: Object.freeze(definedCategories),
    currency,
    modifierGroups: Object.freeze(definedModifierGroups),
    products: Object.freeze(definedProducts),
    sizePresets: Object.freeze(definedSizePresets),
  });
}

function compareModifierGroupOrder(left: MenuModifierGroupV1, right: MenuModifierGroupV1): number {
  return compareCodeUnits(left.productId ?? "", right.productId ?? "")
    || left.displayOrder - right.displayOrder
    || compareCodeUnits(left.groupId, right.groupId);
}

function parseMenuCategoryV1(value: unknown): MenuCategoryV1 | undefined {
  const record = parseExactRecordWithOptionalKeys(value, ["categoryId", "name", "active", "displayOrder"], ["color", "imagePath"]);
  if (record === undefined) return undefined;
  const categoryId = parseUuid(ownValue(record, "categoryId"));
  const name = parseDisplayName(ownValue(record, "name"), 80);
  const active = ownValue(record, "active");
  const displayOrder = parseBoundedInteger(ownValue(record, "displayOrder"), 0, 1_000_000);
  const color = parseMenuCategoryColor(record);
  const imagePath = categoryId === undefined ? null : parseMenuCategoryImagePath(record, categoryId);
  return categoryId !== undefined && name !== undefined && typeof active === "boolean" && displayOrder !== undefined
    && color !== undefined && imagePath !== undefined
    ? Object.freeze({ active, categoryId, color, displayOrder, imagePath, name })
    : undefined;
}

function parseMenuCategoryColor(record: PlainRecord): MenuCategoryColorV1 | null | undefined {
  if (!Object.hasOwn(record, "color")) return null;
  const value = ownValue(record, "color");
  if (value === null) return null;
  return typeof value === "string" && (MENU_CATEGORY_COLORS as readonly string[]).includes(value)
    ? value as MenuCategoryColorV1
    : undefined;
}

function parseMenuCategoryImagePath(record: PlainRecord, categoryId: string): string | null | undefined {
  if (!Object.hasOwn(record, "imagePath")) return null;
  const value = ownValue(record, "imagePath");
  if (value === null) return null;
  return typeof value === "string" && isMenuCategoryImagePath(value, categoryId) ? value : undefined;
}

function parseMenuProductV1(value: unknown): MenuProductV1 | undefined {
  const record = parseExactRecordWithOptionalKeys(value, [
    "productId", "categoryId", "name", "sku", "active", "displayOrder", "stationId",
    "unit", "unitPriceMinor", "tax",
  ], [
    "imagePath", "variants", "fraction", "modifierGroupIds", "package",
    "pizzaMode", "freeIngredientCount", "baseGroupIds", "baseGroupId", "orderChoiceGroupIds",
    "freeModifierGroupCounts", "defaultIngredientOptionIds",
    "customizeAtOrder", "extraOptionIds", "extraGroupIds", "recipeChoices",
  ]);
  if (record === undefined) return undefined;
  const pizza = parseMenuProductPizzaV1(record);
  if (pizza === undefined) return undefined;
  const freeModifierGroupCounts = parseMenuProductFreeModifierGroupCountsV1(record);
  if (freeModifierGroupCounts === undefined) return undefined;
  const packageValue = parseMenuProductPackageV1(record);
  if (packageValue === undefined) return undefined;
  const modifierGroupIds = parseMenuProductModifierGroupIdsV1(record);
  const variants = parseMenuProductVariantsV1(record);
  const fraction = Object.hasOwn(record, "fraction") ? parseMenuVariantFractionV1(ownValue(record, "fraction")) : null;
  const productId = parseUuid(ownValue(record, "productId"));
  const categoryId = parseUuid(ownValue(record, "categoryId"));
  const name = parseDisplayName(ownValue(record, "name"), 120);
  const rawSku = ownValue(record, "sku");
  const sku = rawSku === null ? null : parseDisplayName(rawSku, 64);
  const active = ownValue(record, "active");
  const displayOrder = parseBoundedInteger(ownValue(record, "displayOrder"), 0, 1_000_000);
  const stationId = parseDisplayName(ownValue(record, "stationId"), 64);
  const unit = parseDisplayName(ownValue(record, "unit"), 32);
  const unitPriceMinor = parseBoundedInteger(ownValue(record, "unitPriceMinor"), 0, Number.MAX_SAFE_INTEGER);
  const rawTax = ownValue(record, "tax");
  const tax = rawTax === null ? null : parseMenuTaxV1(rawTax);
  const imagePath = parseMenuImagePath(record, "products");
  if (
    productId === undefined
    || categoryId === undefined
    || name === undefined
    || sku === undefined
    || typeof active !== "boolean"
    || displayOrder === undefined
    || stationId === undefined
    || unit === undefined
    || unitPriceMinor === undefined
    || tax === undefined
    || imagePath === undefined
    || variants === undefined
    || fraction === undefined
    || modifierGroupIds === undefined
  ) return undefined;
  return Object.freeze({
    active, categoryId, displayOrder, fraction, imagePath, name, productId, sku, stationId, tax, unit, unitPriceMinor, variants,
    // Left out when absent so the payload parser can derive it from the legacy group owner.
    ...(modifierGroupIds === null ? {} : { modifierGroupIds }),
    ...(freeModifierGroupCounts === null ? {} : { freeModifierGroupCounts }),
    ...(packageValue === null ? {} : { package: packageValue }),
    ...pizza,
  });
}

/** Per-group free quotas are allowed on any product (pizza recipes and package/regular products). */
function parseMenuProductFreeModifierGroupCountsV1(record: PlainRecord): readonly MenuModifierGroupFreeQuantityV1[] | null | undefined {
  if (!Object.hasOwn(record, "freeModifierGroupCounts")) return null;
  const raw = parseExactArray(ownValue(record, "freeModifierGroupCounts"), MENU_PIZZA_MAX_FREE_MODIFIER_GROUPS);
  if (raw === undefined) return undefined;
  const entries: MenuModifierGroupFreeQuantityV1[] = [];
  const seenGroups = new Set<string>();
  for (const rawEntry of raw) {
    const entry = parseExactPlainRecord(rawEntry, ["groupId", "freeQuantity"]);
    if (entry === undefined) return undefined;
    const groupId = parseUuid(ownValue(entry, "groupId"));
    const freeQuantity = parseBoundedInteger(ownValue(entry, "freeQuantity"), 0, MENU_PIZZA_MAX_GROUP_FREE_QUANTITY);
    if (groupId === undefined || freeQuantity === undefined || seenGroups.has(groupId)) return undefined;
    seenGroups.add(groupId);
    entries.push(Object.freeze({ freeQuantity, groupId }));
  }
  return Object.freeze(entries);
}

/** Shape parser for the package builder metadata; `null` when the optional key is absent. */
function parseMenuProductPackageV1(record: PlainRecord): MenuProductPackageV1 | null | undefined {
  if (!Object.hasOwn(record, "package")) return null;
  const raw = ownValue(record, "package");
  const root = parseExactPlainRecord(raw, ["slots", "freeGroups"]);
  if (root === undefined) return undefined;
  const rawSlots = parseExactArray(ownValue(root, "slots"), 30);
  const rawFreeGroups = parseExactArray(ownValue(root, "freeGroups"), 30);
  if (rawSlots === undefined || rawFreeGroups === undefined) return undefined;
  const seenGroupIds = new Set<string>();
  const slots: MenuProductPackageSlotV1[] = [];
  for (const rawSlot of rawSlots) {
    const slot = parseExactPlainRecord(rawSlot, ["slotId", "name", "groupId", "productIds"]);
    if (slot === undefined) return undefined;
    const slotId = parseUuid(ownValue(slot, "slotId"));
    const groupId = parseUuid(ownValue(slot, "groupId"));
    const name = parseDisplayName(ownValue(slot, "name"), 80);
    const rawProductIds = parseExactArray(ownValue(slot, "productIds"), 50);
    if (slotId === undefined || groupId === undefined || name === undefined || rawProductIds === undefined || rawProductIds.length === 0) return undefined;
    const productIds = rawProductIds.map(parseUuid);
    if (productIds.some(isUndefined)) return undefined;
    const defined = productIds as string[];
    if (new Set(defined).size !== defined.length || seenGroupIds.has(groupId)) return undefined;
    seenGroupIds.add(groupId);
    slots.push(Object.freeze({ groupId, name, productIds: Object.freeze([...defined]), slotId }));
  }
  const sourceGroupIds = new Set<string>();
  const freeGroups: MenuProductPackageFreeGroupV1[] = [];
  for (const rawFreeGroup of rawFreeGroups) {
    const entry = parseExactPlainRecord(rawFreeGroup, ["sourceGroupId", "groupId", "freeQuantity"]);
    if (entry === undefined) return undefined;
    const sourceGroupId = parseUuid(ownValue(entry, "sourceGroupId"));
    const groupId = parseUuid(ownValue(entry, "groupId"));
    const freeQuantity = parseBoundedInteger(ownValue(entry, "freeQuantity"), 1, MENU_PIZZA_MAX_GROUP_FREE_QUANTITY);
    if (sourceGroupId === undefined || groupId === undefined || freeQuantity === undefined || seenGroupIds.has(groupId) || sourceGroupIds.has(sourceGroupId)) return undefined;
    seenGroupIds.add(groupId);
    sourceGroupIds.add(sourceGroupId);
    freeGroups.push(Object.freeze({ freeQuantity, groupId, sourceGroupId }));
  }
  return Object.freeze({ freeGroups: Object.freeze(freeGroups), slots: Object.freeze(slots) });
}

/**
 * Pizza V2 product fields. Returns `{}` for a legacy product; any V2 field without `pizzaMode` is
 * rejected. A custom base needs at least one base group; N is a bounded non-negative integer shared by
 * all base groups; ids are distinct UUIDs. `baseGroupId`/`extraGroupIds` are legacy input forms:
 * normalized to `baseGroupIds` here and to `extraOptionIds` once the modifier groups are known.
 */
function parseMenuProductPizzaV1(record: PlainRecord): Partial<MenuProductV1> | undefined {
  const v2Keys = [
    "freeIngredientCount", "baseGroupIds", "baseGroupId", "orderChoiceGroupIds",
    "defaultIngredientOptionIds", "customizeAtOrder", "extraOptionIds", "extraGroupIds", "recipeChoices",
  ];
  if (!Object.hasOwn(record, "pizzaMode")) return v2Keys.some((key) => Object.hasOwn(record, key)) ? undefined : {};
  const mode = ownValue(record, "pizzaMode");
  if (typeof mode !== "string" || !(MENU_PIZZA_MODES as readonly string[]).includes(mode)) return undefined;
  const pizzaMode = mode as MenuPizzaModeV1;

  const freeIngredientCount = Object.hasOwn(record, "freeIngredientCount")
    ? parseBoundedInteger(ownValue(record, "freeIngredientCount"), 0, MENU_PIZZA_MAX_FREE_INGREDIENTS)
    : 0;
  const customizeAtOrder = Object.hasOwn(record, "customizeAtOrder") ? ownValue(record, "customizeAtOrder") : false;
  if (freeIngredientCount === undefined || typeof customizeAtOrder !== "boolean") return undefined;

  const parseIds = (key: string, maximum: number): readonly string[] | undefined => {
    if (!Object.hasOwn(record, key)) return Object.freeze([]);
    const raw = parseExactArray(ownValue(record, key), maximum);
    if (raw === undefined) return undefined;
    const ids = raw.map(parseUuid);
    if (ids.some(isUndefined)) return undefined;
    const defined = ids as string[];
    return new Set(defined).size === defined.length ? Object.freeze(defined) : undefined;
  };

  // Legacy `baseGroupId` is read only when the canonical list is absent: emitting both is ambiguous.
  const hasBaseGroupIds = Object.hasOwn(record, "baseGroupIds");
  const hasBaseGroupId = Object.hasOwn(record, "baseGroupId");
  if (hasBaseGroupIds && hasBaseGroupId) return undefined;
  let baseGroupIds: readonly string[] = Object.freeze([]);
  if (hasBaseGroupIds) {
    const parsed = parseIds("baseGroupIds", MENU_PRODUCT_MAX_MODIFIER_GROUPS);
    if (parsed === undefined) return undefined;
    baseGroupIds = parsed;
  } else if (hasBaseGroupId) {
    const rawBase = ownValue(record, "baseGroupId");
    if (rawBase !== null) {
      const baseGroupId = parseUuid(rawBase);
      if (baseGroupId === undefined) return undefined;
      baseGroupIds = Object.freeze([baseGroupId]);
    }
  }

  // Legacy `extraGroupIds` and canonical `extraOptionIds` never travel together.
  const hasExtraOptionIds = Object.hasOwn(record, "extraOptionIds");
  const hasExtraGroupIds = Object.hasOwn(record, "extraGroupIds");
  if (hasExtraOptionIds && hasExtraGroupIds) return undefined;
  const extraOptionIds = hasExtraOptionIds
    ? parseIds("extraOptionIds", MENU_PIZZA_MAX_EXTRA_OPTIONS)
    : Object.freeze([]) as readonly string[];
  const extraGroupIds = hasExtraGroupIds
    ? parseIds("extraGroupIds", MENU_PIZZA_MAX_EXTRA_GROUPS)
    : undefined;
  const defaultIngredientOptionIds = parseIds("defaultIngredientOptionIds", MENU_VARIANT_MAX_LOCKED_INGREDIENTS);
  const orderChoiceGroupIds = parseIds("orderChoiceGroupIds", MENU_PIZZA_MAX_ORDER_CHOICE_GROUPS);
  if (extraOptionIds === undefined || defaultIngredientOptionIds === undefined || orderChoiceGroupIds === undefined) return undefined;

  if (pizzaMode === "custom" && baseGroupIds.length === 0) return undefined;
  if (pizzaMode === "custom" && orderChoiceGroupIds.length > 0) return undefined;
  if (defaultIngredientOptionIds.some((optionId) => extraOptionIds.includes(optionId))) return undefined;

  const recipeChoices = parseMenuPizzaRecipeChoicesV1(record);
  if (recipeChoices === undefined || (pizzaMode !== "specialty" && recipeChoices.length > 0)) return undefined;
  const choiceOptionIds = recipeChoices.flatMap((choice) => choice.optionIds);
  if (choiceOptionIds.some((id) => defaultIngredientOptionIds.includes(id) || extraOptionIds.includes(id))) return undefined;

  return {
    baseGroupIds,
    customizeAtOrder,
    defaultIngredientOptionIds,
    extraOptionIds,
    freeIngredientCount,
    orderChoiceGroupIds,
    pizzaMode,
    ...(recipeChoices.length === 0 ? {} : { recipeChoices }),
    // Legacy input carried only until the payload parser expands it from the modifier groups.
    ...(extraGroupIds === undefined ? {} : { extraGroupIds }),
  };
}

/** `[]` when the optional key is absent; ids are distinct across every choice of the product. */
function parseMenuPizzaRecipeChoicesV1(record: PlainRecord): readonly MenuPizzaRecipeChoiceV1[] | undefined {
  if (!Object.hasOwn(record, "recipeChoices")) return Object.freeze([]);
  const raw = parseExactArray(ownValue(record, "recipeChoices"), MENU_PIZZA_MAX_RECIPE_CHOICES);
  if (raw === undefined) return undefined;
  const seen = new Set<string>();
  const choices: MenuPizzaRecipeChoiceV1[] = [];
  for (const rawChoice of raw) {
    const choice = parseExactPlainRecord(rawChoice, ["optionIds", "pick", "required"]);
    if (choice === undefined) return undefined;
    const rawIds = parseExactArray(ownValue(choice, "optionIds"), MENU_PIZZA_MAX_RECIPE_CHOICE_OPTIONS);
    if (rawIds === undefined || rawIds.length < 2) return undefined;
    const optionIds: string[] = [];
    for (const rawId of rawIds) {
      const optionId = parseUuid(rawId);
      if (optionId === undefined || seen.has(optionId)) return undefined;
      seen.add(optionId);
      optionIds.push(optionId);
    }
    const pick = parseBoundedInteger(ownValue(choice, "pick"), 1, optionIds.length - 1);
    const required = ownValue(choice, "required");
    if (pick === undefined || typeof required !== "boolean") return undefined;
    choices.push(Object.freeze({ optionIds: Object.freeze(optionIds), pick, required }));
  }
  return Object.freeze(choices);
}

/**
 * Resolves the canonical Pizza V2 fields once every modifier group is known: expands the legacy
 * `extraGroupIds` to the active options of those groups and drops both legacy forms. Fails closed when a
 * base group is not assigned to the product, an extra option is not offered by an assigned group, a recipe
 * option (fixed or to choose) is outside the base groups, or a recipe option is also charged as an extra.
 */
function canonicalizeMenuProductPizzaV1(
  product: MenuProductV1,
  groupsById: ReadonlyMap<string, MenuModifierGroupV1>,
): MenuProductV1 | undefined {
  if (product.pizzaMode === undefined) {
    const assignedGroupIds = product.modifierGroupIds ?? [];
    const freeModifierGroupCounts = product.freeModifierGroupCounts ?? [];
    if (freeModifierGroupCounts.some((entry) => !assignedGroupIds.includes(entry.groupId))) return undefined;
    return product;
  }
  const assignedGroupIds = product.modifierGroupIds ?? [];
  const baseGroupIds = product.baseGroupIds ?? [];
  if (baseGroupIds.some((groupId) => !assignedGroupIds.includes(groupId))) return undefined;
  const orderChoiceGroupIds = product.orderChoiceGroupIds ?? [];
  if (orderChoiceGroupIds.some((groupId) => !assignedGroupIds.includes(groupId))) return undefined;
  const freeModifierGroupCounts = product.freeModifierGroupCounts ?? [];
  if (freeModifierGroupCounts.some((entry) => !assignedGroupIds.includes(entry.groupId))) return undefined;

  const choiceOptionIds = new Set((product.recipeChoices ?? []).flatMap((choice) => choice.optionIds));
  let extraOptionIds = product.extraOptionIds ?? [];
  if (product.extraGroupIds !== undefined) {
    const expanded: string[] = [];
    for (const groupId of product.extraGroupIds) {
      if (!assignedGroupIds.includes(groupId)) return undefined;
      for (const option of groupsById.get(groupId)?.options ?? []) {
        if (option.active && !choiceOptionIds.has(option.optionId)) expanded.push(option.optionId);
      }
    }
    extraOptionIds = expanded;
  }
  if (new Set(extraOptionIds).size !== extraOptionIds.length) return undefined;

  const assignedOptionIds = new Set<string>();
  for (const groupId of assignedGroupIds) {
    for (const option of groupsById.get(groupId)?.options ?? []) assignedOptionIds.add(option.optionId);
  }
  if (extraOptionIds.some((optionId) => !assignedOptionIds.has(optionId))) return undefined;

  const baseOptionIds = new Set<string>();
  for (const groupId of baseGroupIds) {
    for (const option of groupsById.get(groupId)?.options ?? []) baseOptionIds.add(option.optionId);
  }
  const defaultIngredientOptionIds = product.defaultIngredientOptionIds ?? [];
  if (defaultIngredientOptionIds.some((optionId) => !baseOptionIds.has(optionId))) return undefined;
  if (defaultIngredientOptionIds.some((optionId) => extraOptionIds.includes(optionId))) return undefined;
  if ([...choiceOptionIds].some((optionId) => !baseOptionIds.has(optionId))) return undefined;

  const rest = { ...product };
  delete rest.baseGroupId;
  delete rest.extraGroupIds;
  return Object.freeze({
    ...rest,
    baseGroupIds: Object.freeze([...baseGroupIds]),
    extraOptionIds: Object.freeze([...extraOptionIds]),
    customizeAtOrder: product.customizeAtOrder ?? false,
    freeModifierGroupCounts: Object.freeze(freeModifierGroupCounts.map((entry) => Object.freeze({ ...entry }))),
    orderChoiceGroupIds: Object.freeze([...orderChoiceGroupIds]),
  });
}

/** `null` when the key is absent (derive later); otherwise a frozen list of distinct UUIDs. */
function parseMenuProductModifierGroupIdsV1(record: PlainRecord): readonly string[] | null | undefined {
  if (!Object.hasOwn(record, "modifierGroupIds")) return null;
  const raw = parseExactArray(ownValue(record, "modifierGroupIds"), MENU_PRODUCT_MAX_MODIFIER_GROUPS);
  if (raw === undefined) return undefined;
  const ids = raw.map(parseUuid);
  if (ids.some(isUndefined)) return undefined;
  const defined = ids as string[];
  if (new Set(defined).size !== defined.length) return undefined;
  return Object.freeze(defined);
}

function parseMenuProductVariantsV1(record: PlainRecord): readonly MenuProductVariantV1[] | undefined {
  if (!Object.hasOwn(record, "variants")) return Object.freeze([]);
  const raw = ownValue(record, "variants");
  if (!Array.isArray(raw) || Object.getPrototypeOf(raw) !== Array.prototype || raw.length > MENU_PRODUCT_MAX_VARIANTS) {
    return undefined;
  }
  const variants: MenuProductVariantV1[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(raw, String(index));
    if (descriptor === undefined || !("value" in descriptor)) return undefined;
    const variant = parseMenuProductVariantV1(descriptor.value);
    if (variant === undefined) return undefined;
    const nameKey = variant.name.toLowerCase();
    if (ids.has(variant.variantId) || names.has(nameKey)) return undefined;
    ids.add(variant.variantId);
    names.add(nameKey);
    variants.push(variant);
  }
  variants.sort((left, right) => left.displayOrder - right.displayOrder || compareCodeUnits(left.variantId, right.variantId));
  return Object.freeze(variants);
}

export function parseMenuSizePresetV1(value: unknown): MenuSizePresetV1 | undefined {
  const record = parseExactPlainRecord(value, ["id", "name", "displayOrder", "active"]);
  if (record === undefined) return undefined;
  const id = parseUuid(ownValue(record, "id"));
  const name = parseDisplayName(ownValue(record, "name"), 80);
  const displayOrder = parseBoundedInteger(ownValue(record, "displayOrder"), 0, 1_000_000);
  const active = ownValue(record, "active");
  if (id === undefined || name === undefined || displayOrder === undefined || typeof active !== "boolean") {
    return undefined;
  }
  return Object.freeze({ active, displayOrder, id, name });
}

function parseMenuProductVariantV1(value: unknown): MenuProductVariantV1 | undefined {
  const requiredKeys = ["variantId", "name", "unitPriceMinor", "active", "displayOrder", "sku"];
  const record = parseExactRecordWithOptionalKeys(value, requiredKeys, ["fraction", "sizePresetId"]);
  if (record === undefined) return undefined;
  const fraction = Object.hasOwn(record, "fraction") ? parseMenuVariantFractionV1(ownValue(record, "fraction")) : null;
  const rawSizePresetId = Object.hasOwn(record, "sizePresetId") ? ownValue(record, "sizePresetId") : null;
  const parsedSizePresetId = rawSizePresetId === null ? null : parseUuid(rawSizePresetId);
  if (rawSizePresetId !== null && parsedSizePresetId === undefined) return undefined;
  const sizePresetId = parsedSizePresetId ?? null;
  const variantId = parseUuid(ownValue(record, "variantId"));
  const name = parseDisplayName(ownValue(record, "name"), 80);
  const unitPriceMinor = parseBoundedInteger(ownValue(record, "unitPriceMinor"), 0, Number.MAX_SAFE_INTEGER);
  const active = ownValue(record, "active");
  const displayOrder = parseBoundedInteger(ownValue(record, "displayOrder"), 0, 1_000_000);
  const rawSku = ownValue(record, "sku");
  const sku = rawSku === null ? null : parseDisplayName(rawSku, 64);
  if (
    variantId === undefined || name === undefined || unitPriceMinor === undefined
    || typeof active !== "boolean" || displayOrder === undefined || sku === undefined || fraction === undefined
  ) return undefined;
  return Object.freeze({ active, displayOrder, fraction, name, sizePresetId, sku, unitPriceMinor, variantId });
}

function parseMenuVariantFractionV1(value: unknown): MenuVariantFractionV1 | null | undefined {
  if (value === null) return null;
  const record = parseExactRecordWithOptionalKeys(
    value,
    ["enabled", "flavorGroupId", "extraGroupId"],
    ["lockedIngredientOptionIds", "excludableIngredientIds"],
  );
  if (record === undefined) return undefined;
  const enabled = ownValue(record, "enabled");
  const rawFlavor = ownValue(record, "flavorGroupId");
  const rawExtra = ownValue(record, "extraGroupId");
  const flavorGroupId = rawFlavor === null ? null : parseUuid(rawFlavor);
  const extraGroupId = rawExtra === null ? null : parseUuid(rawExtra);
  if (typeof enabled !== "boolean" || flavorGroupId === undefined || extraGroupId === undefined) {
    return undefined;
  }
  if (enabled && flavorGroupId === null) return undefined;
  if (flavorGroupId !== null && flavorGroupId === extraGroupId) return undefined;

  let lockedIngredientOptionIds: readonly string[] = [];
  if (Object.hasOwn(record, "lockedIngredientOptionIds")) {
    const rawLocked = parseExactArray(ownValue(record, "lockedIngredientOptionIds"), MENU_VARIANT_MAX_LOCKED_INGREDIENTS);
    if (rawLocked === undefined) return undefined;
    const parsedLocked = rawLocked.map(parseUuid);
    if (parsedLocked.some(isUndefined)) return undefined;
    const locked = parsedLocked as string[];
    if (new Set(locked).size !== locked.length) return undefined;
    if (extraGroupId === null && locked.length > 0) return undefined;
    lockedIngredientOptionIds = locked;
  }

  let excludableIngredientIds: readonly string[] = [];
  if (Object.hasOwn(record, "excludableIngredientIds")) {
    const rawLabels = parseExactArray(ownValue(record, "excludableIngredientIds"), MENU_VARIANT_MAX_EXCLUDABLE_INGREDIENTS);
    if (rawLabels === undefined) return undefined;
    const labels = rawLabels.map((label) => parseDisplayName(label, 80));
    if (labels.some(isUndefined)) return undefined;
    const excludable = labels as string[];
    if (new Set(excludable).size !== excludable.length) return undefined;
    excludableIngredientIds = excludable;
  }

  return Object.freeze({
    enabled,
    excludableIngredientIds: Object.freeze(excludableIngredientIds),
    extraGroupId,
    flavorGroupId,
    lockedIngredientOptionIds: Object.freeze(lockedIngredientOptionIds),
  });
}

/** Exact keys plus any subset of the optional ones (all subsets are tried; at most three keys here). */
function parseExactRecordWithOptionalKeys(
  value: unknown,
  keys: readonly string[],
  optional: readonly string[],
): PlainRecord | undefined {
  // Linear in the optional keys (the product has ten, so trying every subset is not an option).
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  let present: string[];
  try {
    present = optional.filter((key) => Object.hasOwn(value, key));
  } catch {
    return undefined;
  }
  return parseExactPlainRecord(value, [...keys, ...present]);
}

/** Input may omit imagePath (older producers); the normalized output always carries it. */
function parseMenuImagePath(record: PlainRecord, segment: "groups" | "options" | "products"): string | null | undefined {
  if (!Object.hasOwn(record, "imagePath")) return null;
  const value = ownValue(record, "imagePath");
  if (value === null) return null;
  return typeof value === "string"
    && MENU_IMAGE_PATH_PATTERN.test(value)
    && value.split("/")[1] === segment
    ? value
    : undefined;
}

function parseMenuTaxV1(value: unknown): MenuTaxV1 | undefined {
  const record = parseExactPlainRecord(value, [
    "taxId", "name", "taxRuleVersion", "rateNumerator", "rateDenominator", "inclusion",
  ]);
  if (record === undefined) return undefined;
  const taxId = parseDisplayName(ownValue(record, "taxId"), 64);
  const name = parseDisplayName(ownValue(record, "name"), 80);
  const taxRuleVersion = parseDisplayName(ownValue(record, "taxRuleVersion"), 64);
  const rateNumerator = parseBoundedInteger(ownValue(record, "rateNumerator"), 0, 1_000_000);
  const rateDenominator = parseBoundedInteger(ownValue(record, "rateDenominator"), 1, 1_000_000);
  const inclusion = ownValue(record, "inclusion");
  if (
    taxId === undefined
    || name === undefined
    || taxRuleVersion === undefined
    || rateNumerator === undefined
    || rateDenominator === undefined
    || (inclusion !== "included" && inclusion !== "excluded")
  ) return undefined;
  return Object.freeze({ inclusion, name, rateDenominator, rateNumerator, taxId, taxRuleVersion });
}

function parseMenuModifierGroupV1(value: unknown): MenuModifierGroupV1 | undefined {
  const record = parseExactRecordWithOptionalKeys(value, [
    "groupId", "name", "active", "displayOrder", "minimumQuantity",
    "maximumQuantity", "options",
  ], ["productId", "imagePath"]);
  if (record === undefined) return undefined;
  const groupId = parseUuid(ownValue(record, "groupId"));
  const rawProductId = Object.hasOwn(record, "productId") ? ownValue(record, "productId") : null;
  const productId = rawProductId === null ? null : parseUuid(rawProductId);
  const name = parseDisplayName(ownValue(record, "name"), 80);
  const active = ownValue(record, "active");
  const displayOrder = parseBoundedInteger(ownValue(record, "displayOrder"), 0, 1_000_000);
  const minimumQuantity = parseBoundedInteger(ownValue(record, "minimumQuantity"), 0, 1_000);
  const maximumQuantity = parseBoundedInteger(ownValue(record, "maximumQuantity"), 0, 1_000);
  const rawOptions = parseExactArray(ownValue(record, "options"), 200);
  const imagePath = parseMenuImagePath(record, "groups");
  if (
    groupId === undefined
    || productId === undefined
    || name === undefined
    || typeof active !== "boolean"
    || displayOrder === undefined
    || minimumQuantity === undefined
    || maximumQuantity === undefined
    || (maximumQuantity !== 0 && minimumQuantity > maximumQuantity)
    || rawOptions === undefined
    || rawOptions.length === 0
    || imagePath === undefined
  ) return undefined;
  const options = rawOptions.map(parseMenuModifierOptionV1);
  if (options.some(isUndefined)) return undefined;
  const definedOptions = options as MenuModifierOptionV1[];
  const optionIds = new Set(definedOptions.map(({ optionId }) => optionId));
  if (optionIds.size !== definedOptions.length) return undefined;
  definedOptions.sort((left, right) => compareCodeUnits(left.optionId, right.optionId));
  return Object.freeze({
    active,
    displayOrder,
    groupId,
    imagePath,
    maximumQuantity,
    minimumQuantity,
    name,
    options: Object.freeze(definedOptions),
    productId,
  });
}

function parseMenuModifierOptionV1(value: unknown): MenuModifierOptionV1 | undefined {
  const record = parseExactRecordWithOptionalKeys(value, [
    "optionId", "name", "unitPriceMinor", "active", "maximumQuantity",
  ], ["imagePath", "alwaysCharged"]);
  if (record === undefined) return undefined;
  const optionId = parseUuid(ownValue(record, "optionId"));
  const name = parseDisplayName(ownValue(record, "name"), 80);
  const unitPriceMinor = parseBoundedInteger(ownValue(record, "unitPriceMinor"), 0, Number.MAX_SAFE_INTEGER);
  const active = ownValue(record, "active");
  const rawMaximum = ownValue(record, "maximumQuantity");
  const maximumQuantity = rawMaximum === null ? null : parseBoundedInteger(rawMaximum, 1, 1_000);
  const imagePath = parseMenuImagePath(record, "options");
  const alwaysCharged = Object.hasOwn(record, "alwaysCharged") ? ownValue(record, "alwaysCharged") : false;
  if (
    optionId === undefined
    || name === undefined
    || unitPriceMinor === undefined
    || typeof active !== "boolean"
    || maximumQuantity === undefined
    || imagePath === undefined
    || typeof alwaysCharged !== "boolean"
  ) return undefined;
  return Object.freeze({ active, ...(alwaysCharged ? { alwaysCharged } : {}), imagePath, maximumQuantity, name, optionId, unitPriceMinor });
}

function compareMenuEntityOrder(
  left: { readonly categoryId?: string; readonly displayOrder: number; readonly productId?: string },
  right: { readonly categoryId?: string; readonly displayOrder: number; readonly productId?: string },
): number {
  const leftId = left.categoryId ?? left.productId ?? "";
  const rightId = right.categoryId ?? right.productId ?? "";
  return left.displayOrder - right.displayOrder || compareCodeUnits(leftId, rightId);
}

function isUndefined<T>(value: T | undefined): value is undefined {
  return value === undefined;
}

function parseCanonicalTimestamp(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length !== 24) return undefined;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value ? value : undefined;
}

function parseDiningTableMutation(record: PlainRecord): DiningTableMutationCommandV1 | undefined {
  const scope = parseUuidBranchScope(ownValue(record, "scope"));
  const tableId = parseUuid(ownValue(record, "tableId"));
  const eventId = parseUuid(ownValue(record, "eventId"));
  const idempotencyKey = parseUuid(ownValue(record, "idempotencyKey"));
  const deviceId = parseUuid(ownValue(record, "deviceId"));
  const occurredAt = parseCanonicalTimestamp(ownValue(record, "occurredAt"));
  if (scope === undefined || tableId === undefined || eventId === undefined || idempotencyKey === undefined || deviceId === undefined || occurredAt === undefined) return undefined;
  return Object.freeze({ deviceId, eventId, idempotencyKey, occurredAt, schemaVersion: DINING_LAYOUT_SCHEMA_VERSION, scope, tableId });
}

function parseDiningTableShape(value: unknown): DiningTableShape | undefined {
  return typeof value === "string" && (DINING_TABLE_SHAPES as readonly string[]).includes(value)
    ? value as DiningTableShape
    : undefined;
}

function parseDiningTableGeometryV1(value: unknown): DiningTableGeometryV1 | undefined {
  const record = parseExactPlainRecord(value, ["x", "y", "width", "height"]);
  if (record === undefined) return undefined;
  const x = parseBoundedInteger(ownValue(record, "x"), 0, 23);
  const y = parseBoundedInteger(ownValue(record, "y"), 0, 99);
  const width = parseBoundedInteger(ownValue(record, "width"), 2, 8);
  const height = parseBoundedInteger(ownValue(record, "height"), 2, 8);
  if (x === undefined || y === undefined || width === undefined || height === undefined || x + width > 24 || y + height > 100) return undefined;
  return Object.freeze({ height, width, x, y });
}

function parseBoundedInteger(value: unknown, minimum: number, maximum: number): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum && value <= maximum
    ? value
    : undefined;
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
export {
  OPERATIONAL_SHIFT_SCHEMA_VERSION,
  parseOpenOperationalShiftCommandV1,
  parseOpenOperationalShiftResultV1,
  parseOperationalShiftListV1,
  parseOperationalShiftSummaryV1,
} from "./shifts.js";
export type {
  OpenOperationalShiftCommandV1,
  OpenOperationalShiftResultV1,
  OperationalShiftListV1,
  OperationalShiftScopeV1,
  OperationalShiftSummaryV1,
} from "./shifts.js";
export { CUSTOMER_SEARCH_MODES, parseSaveCustomerProfileCommandV1, parseSaveCustomerAddressCommandV1, parseValidateCustomerAddressCommandV1, parseCustomerProfileRecordV1, parseCustomerAddressRecordV1, parseCustomerProfileMutationResultV1, parseCustomerAddressMutationResultV1, parseSearchCustomerDirectoryQueryV1, parseCustomerDirectorySearchResultV1, parseReadCustomerDirectoryQueryV1, parseCustomerDirectoryDetailV1, parseCustomerAddressFieldsV2 } from "./customers.js";
export type { CustomerCommandInputV1, CustomerPhoneInputV1, SaveCustomerProfileCommandV1, CustomerAddressFieldsV1, CustomerAddressFieldsV2, SaveCustomerAddressCommandV1, ValidateCustomerAddressCommandV1, CustomerPhoneV1, CustomerProfileRecordV1, CustomerAddressValidationV1, CustomerAddressRecordV1, CustomerProfileMutationResultV1, CustomerAddressMutationResultV1, CustomerSearchModeV1, CustomerSearchCursorV1, SearchCustomerDirectoryQueryV1, CustomerSearchAddressV1, CustomerSearchCandidateV1, CustomerDirectorySearchResultV1, ReadCustomerDirectoryQueryV1, CustomerDirectoryDetailAddressV1, CustomerDirectoryDetailV1 } from "./customers.js";
export {
  CONFIGURED_CATALOG_SCHEMA_VERSION,
  CONFIGURED_SELECTION_SCHEMA_VERSION,
  parseConfiguredCatalogReleaseV2,
  parseResolveConfiguredProductSelectionV2,
} from "./configured-catalog.js";
export type {
  ConfiguredCatalogCategoryV2,
  ConfiguredCatalogProductV2,
  ConfiguredCatalogReleaseV2,
  ConfiguredCatalogTaxV2,
  ConfiguredModifierConstraintV2,
  ConfiguredModifierTemplateOptionV2,
  ConfiguredModifierTemplateV2,
  ConfiguredOptionReferenceV2,
  ConfiguredProductVariantV2,
  ConfiguredSelectionGroupV2,
  ConfiguredSelectionOptionV2,
  ConfiguredVariantGroupV2,
  ConfiguredVariantOptionV2,
  ResolveConfiguredProductSelectionV2,
} from "./configured-catalog.js";

const allPermissions = Object.freeze([
  "branch.select",
  "branch.settings.manage",
  "memberships.manage",
  "catalog.read",
  "catalog.manage",
  "tables.read",
  "tables.manage",
  "orders.read",
  "orders.create",
  "orders.update",
  "orders.cancel.pending",
  "orders.cancel.sent",
  "orders.cancel.order",
  "kds.read",
  "kds.transition",
  "payments.collect",
  "refunds.create",
  "cash-register.manage",
  "reports.read",
  "captures.read",
  "captures.create",
  "captures.update",
  "captures.claim",
  "captures.transfer",
  "captures.takeover",
  "customers.read",
  "customers.create",
  "customers.update",
  "customers.validate",
  "delivery_zones.manage",
  "deliveries.read",
  "deliveries.update.own",
  "deliveries.manage",
  "memberships.read",
] satisfies readonly RbacPermissionCode[]);

const managerPermissions = without(allPermissions, "memberships.manage");
const supervisorPermissions = permissions(
  "branch.select",
  "catalog.read",
  "tables.read",
  "orders.read",
  "orders.create",
  "orders.update",
  "orders.cancel.pending",
  "orders.cancel.sent",
  "orders.cancel.order",
  "kds.read",
  "kds.transition",
  "payments.collect",
  "refunds.create",
  "cash-register.manage",
  "reports.read",
  "captures.read",
  "captures.create",
  "captures.update",
  "captures.claim",
  "captures.transfer",
  "captures.takeover",
  "customers.read",
  "customers.create",
  "customers.update",
  "customers.validate",
  "deliveries.read",
  "deliveries.update.own",
  "deliveries.manage",
  "memberships.read",
);

export const RBAC_ROLE_PERMISSIONS_V1 = Object.freeze({
  owner: allPermissions,
  admin: allPermissions,
  manager: managerPermissions,
  supervisor: supervisorPermissions,
  cashier: permissions(
    "branch.select",
    "catalog.read",
    "tables.read",
    "orders.read",
    "orders.create",
    "orders.update",
    "orders.cancel.pending",
    "payments.collect",
    "cash-register.manage",
    "captures.read",
    "captures.create",
    "captures.update",
    "captures.claim",
    "customers.read",
    "customers.create",
    "customers.update",
    "customers.validate",
    "deliveries.read",
    "deliveries.update.own",
    "deliveries.manage",
    "memberships.read",
  ),
  waiter: permissions(
    "branch.select",
    "catalog.read",
    "tables.read",
    "orders.read",
    "orders.create",
    "orders.update",
    "orders.cancel.pending",
    "kds.read",
    "captures.read",
    "captures.create",
    "captures.update",
    "captures.claim",
    "customers.read",
    "customers.create",
    "customers.update",
    "customers.validate",
  ),
  courier: permissions("branch.select", "deliveries.read", "deliveries.update.own"),
  kitchen: permissions("branch.select", "orders.read", "kds.read", "kds.transition"),
  viewer: permissions("branch.select", "catalog.read", "tables.read", "orders.read", "kds.read", "reports.read"),
  auditor: permissions("branch.select", "catalog.read", "tables.read", "orders.read", "kds.read", "reports.read"),
} satisfies Readonly<Record<MembershipRoleCode, readonly RbacPermissionCode[]>>);

export function rolesGrantPermission(roles: unknown, permission: unknown): boolean {
  const parsedPermission = parseRbacPermissionCode(permission);
  const parsedRoles = parseRoles(roles);
  if (parsedPermission === undefined || parsedRoles === undefined) return false;
  return parsedRoles.some((role) => RBAC_ROLE_PERMISSIONS_V1[role].includes(parsedPermission));
}

function permissions(...values: readonly RbacPermissionCode[]): readonly RbacPermissionCode[] {
  return Object.freeze([...values]);
}

function without(
  values: readonly RbacPermissionCode[],
  omitted: RbacPermissionCode,
): readonly RbacPermissionCode[] {
  return Object.freeze(values.filter((value) => value !== omitted));
}

function parseRoles(value: unknown): readonly MembershipRoleCode[] | undefined {
  try {
    if (!Array.isArray(value) || value.length === 0 || value.length > MEMBERSHIP_ROLE_CODES.length) return undefined;
    const parsed: MembershipRoleCode[] = [];
    for (const role of value as readonly unknown[]) {
      if (
        typeof role !== "string"
        || !(MEMBERSHIP_ROLE_CODES as readonly string[]).includes(role)
        || parsed.includes(role as MembershipRoleCode)
      ) return undefined;
      parsed.push(role as MembershipRoleCode);
    }
    return Object.freeze(parsed);
  } catch {
    return undefined;
  }
}

export * from "./customer-consents.js";
