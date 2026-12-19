import {
  parseBranchScope,
  parseMenuCatalogStateV1,
  parseMenuProductsOrderUsageQueryV1,
  parseMenuProductsOrderUsageResultV1,
  parseSaveMenuCatalogCommandV1,
  type BranchScope,
  type MenuCatalogStateV1,
  type MenuProductsOrderUsageQueryV1,
  type MenuProductsOrderUsageResultV1,
  type SaveMenuCatalogCommandV1,
} from "@super-restaurant/shared-types";
import { Money, validateMenuCatalog } from "@super-restaurant/domain";
import { Inject, Injectable } from "@nestjs/common";

import type { AuthenticatedPrincipal } from "./auth/authentication.js";
import { MembershipAuthorizationService } from "./auth/membership-authorization.js";
import { DATABASE_CLIENT, type DatabaseClientPort } from "./database.js";
import { pizzaCatalogIssues, toDomainFraction, toDomainPizzaConfig } from "./menu-catalog-domain.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const readCatalogSql = "select app_private.get_menu_catalog($1::uuid, $2::uuid, $3::uuid) as state";
const saveCatalogSql = `
select status, state
from app_private.save_menu_catalog(
  $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7::timestamptz,
  $8::bigint, $9::uuid, $10::text, $11::jsonb
)
`;

export type MenuCatalogApplicationErrorCode = "authorization" | "conflict" | "request" | "unavailable";

export class MenuCatalogApplicationError extends Error {
  public constructor(public readonly code: MenuCatalogApplicationErrorCode) {
    super(`MENU_CATALOG_${code.toUpperCase()}`);
    this.name = "MenuCatalogApplicationError";
  }
}

export type SaveMenuCatalogResult =
  | Readonly<{ status: "conflict" | "forbidden" }>
  | Readonly<{ state: MenuCatalogStateV1; status: "replayed" | "saved" }>;

export interface MenuCatalogPort {
  read(actorId: string, scope: BranchScope): Promise<MenuCatalogStateV1 | "forbidden">;
  save(actorId: string, command: SaveMenuCatalogCommandV1): Promise<SaveMenuCatalogResult>;
  productsInOrders?(restaurantId: string, productIds: readonly string[]): Promise<readonly string[]>;
}

export const MENU_CATALOG_PORT = Symbol("MENU_CATALOG_PORT");

@Injectable()
export class PostgresMenuCatalogAdapter implements MenuCatalogPort {
  public constructor(@Inject(DATABASE_CLIENT) private readonly database: DatabaseClientPort) {}

  public async read(actorId: string, scope: BranchScope): Promise<MenuCatalogStateV1 | "forbidden"> {
    const result = await this.database.query(readCatalogSql, [actorId, scope.restaurantId, scope.branchId]);
    if (result.rows.length !== 1) throw unavailable();
    const row = exactRecord(result.rows[0], ["state"]);
    if (row === undefined) throw unavailable();
    const rawState = dataProperty(row, "state");
    if (rawState === null) return "forbidden";
    const state = parseMenuCatalogStateV1(rawState);
    if (state === undefined || !sameScope(state.scope, scope)) throw unavailable();
    return state;
  }

  public async productsInOrders(restaurantId: string, productIds: readonly string[]): Promise<readonly string[]> {
    if (!UUID_PATTERN.test(restaurantId) || productIds.length === 0) return Object.freeze([]);
    const result = await this.database.query(
      "select app_private.menu_products_in_orders($1::uuid, $2::uuid[]) as result",
      [restaurantId, [...productIds]],
    );
    if (result.rows.length !== 1) throw unavailable();
    const row = exactRecord(result.rows[0], ["result"]);
    if (row === undefined) throw unavailable();
    const raw = dataProperty(row, "result");
    if (!Array.isArray(raw)) {
      if (raw !== null && typeof raw === "object" && (raw as Record<string, unknown>).status !== undefined) throw unavailable();
      throw unavailable();
    }
    const ids: string[] = [];
    for (const entry of raw) {
      if (typeof entry !== "string" || !UUID_PATTERN.test(entry)) throw unavailable();
      ids.push(entry.toLowerCase());
    }
    return Object.freeze(ids);
  }

  public async save(actorId: string, command: SaveMenuCatalogCommandV1): Promise<SaveMenuCatalogResult> {
    const payload = JSON.stringify({
      ...(command.sizePresets === undefined ? {} : { sizePresets: command.sizePresets }),
      categories: command.categories,
      modifierGroups: command.modifierGroups,
      products: command.products,
    });
    const result = await this.database.query(saveCatalogSql, [
      actorId,
      command.scope.restaurantId,
      command.scope.branchId,
      command.eventId,
      command.idempotencyKey,
      command.deviceId,
      command.occurredAt,
      command.expectedVersion,
      command.catalogVersion,
      command.currency,
      payload,
    ]);
    if (result.rows.length !== 1) throw unavailable();
    const row = exactRecord(result.rows[0], ["status", "state"]);
    if (row === undefined) throw unavailable();
    const status = dataProperty(row, "status");
    const rawState = dataProperty(row, "state");
    if (status === "conflict" || status === "forbidden") {
      if (rawState !== null) throw unavailable();
      return Object.freeze({ status });
    }
    if (status !== "saved" && status !== "replayed") throw unavailable();
    const state = parseMenuCatalogStateV1(rawState);
    if (
      state === undefined
      || state.catalog === null
      || !sameScope(state.scope, command.scope)
      || !catalogMatchesCommand(state, command)
      || state.catalog.replayed !== (status === "replayed")
    ) throw unavailable();
    return Object.freeze({ state, status });
  }
}

@Injectable()
export class MenuCatalogService {
  public constructor(
    @Inject(MembershipAuthorizationService) private readonly authorization: MembershipAuthorizationService,
    @Inject(MENU_CATALOG_PORT) private readonly catalogs: MenuCatalogPort,
  ) {}

  public async read(principal: AuthenticatedPrincipal, input: unknown): Promise<MenuCatalogStateV1> {
    const scope = parseUuidScope(input);
    if (scope === undefined) throw applicationError("request");
    const actorId = await this.authorize(principal, scope, "catalog.read");
    try {
      const result = await this.catalogs.read(actorId, scope);
      if (result === "forbidden") throw applicationError("authorization");
      return result;
    } catch (error: unknown) {
      if (error instanceof MenuCatalogApplicationError) throw error;
      throw unavailable();
    }
  }

  public async save(principal: AuthenticatedPrincipal, input: unknown): Promise<MenuCatalogStateV1> {
    const command = parseSaveMenuCatalogCommandV1(input);
    if (command === undefined || !validDomainCatalog(command)) throw applicationError("request");
    const actorId = await this.authorize(principal, command.scope, "catalog.manage");
    // Definitive removal: a product that appears in any order blocks publishing and must be archived.
    if (this.catalogs.productsInOrders !== undefined) {
      let current: MenuCatalogStateV1 | "forbidden";
      try { current = await this.catalogs.read(actorId, command.scope); } catch { throw unavailable(); }
      if (current === "forbidden") throw applicationError("authorization");
      const kept = new Set(command.products.map((product) => product.productId));
      const removed = (current.catalog?.products ?? []).map((product) => product.productId).filter((id) => !kept.has(id));
      if (removed.length > 0) {
        let used: readonly string[];
        try { used = await this.catalogs.productsInOrders(command.scope.restaurantId, removed); } catch { throw unavailable(); }
        if (used.some((id) => removed.includes(id))) throw applicationError("conflict");
      }
    }
    let result: SaveMenuCatalogResult;
    try {
      result = await this.catalogs.save(actorId, command);
    } catch {
      throw unavailable();
    }
    switch (result.status) {
      case "forbidden":
        throw applicationError("authorization");
      case "conflict":
        throw applicationError("conflict");
      case "replayed":
      case "saved":
        return result.state;
    }
  }

  public async orderUsage(principal: AuthenticatedPrincipal, input: unknown): Promise<MenuProductsOrderUsageResultV1> {
    const query: MenuProductsOrderUsageQueryV1 | undefined = parseMenuProductsOrderUsageQueryV1(input);
    if (query === undefined) throw applicationError("request");
    await this.authorize(principal, query.scope, "catalog.manage");
    if (this.catalogs.productsInOrders === undefined) throw unavailable();
    let used: readonly string[];
    try { used = await this.catalogs.productsInOrders(query.scope.restaurantId, query.productIds); } catch { throw unavailable(); }
    const result = parseMenuProductsOrderUsageResultV1({
      schemaVersion: 1,
      usedProductIds: used.filter((id) => query.productIds.includes(id)),
    });
    if (result === undefined) throw unavailable();
    return result;
  }

  private async authorize(
    principal: AuthenticatedPrincipal,
    scope: BranchScope,
    permission: "catalog.manage" | "catalog.read",
  ): Promise<string> {
    try {
      return (await this.authorization.authorizeBranch(principal, scope, permission)).principal.actorId;
    } catch {
      throw applicationError("authorization");
    }
  }
}

function validDomainCatalog(command: SaveMenuCatalogCommandV1): boolean {
  // One source of truth: an enabled product-level setup cannot coexist with an enabled legacy size one.
  if (command.products.some((product) => product.fraction?.enabled === true
    && (product.variants ?? []).some((variant) => variant.fraction?.enabled === true))) return false;
  // Pizza V2 cross-checks mirror save_menu_catalog so an invalid release never reaches the database.
  if (pizzaCatalogIssues(command).length > 0) return false;
  try {
    validateMenuCatalog({
      catalogVersion: command.catalogVersion,
      ...(command.sizePresets === undefined ? {} : {
        sizePresets: command.sizePresets.map((preset) => ({
          active: preset.active,
          displayOrder: preset.displayOrder,
          id: preset.id,
          name: preset.name,
        })),
      }),
      categories: command.categories.map((category) => ({
        active: category.active,
        catalogVersion: command.catalogVersion,
        displayOrder: category.displayOrder,
        id: category.categoryId,
        name: category.name,
        restaurantId: command.scope.restaurantId,
      })),
      currency: command.currency,
      modifierGroups: command.modifierGroups.map((group) => ({
        active: group.active,
        catalogVersion: command.catalogVersion,
        id: group.groupId,
        maximumQuantity: group.maximumQuantity,
        minimumQuantity: group.minimumQuantity,
        name: group.name,
        options: group.options.map((option) => ({
          active: option.active,
          id: option.optionId,
          ...(option.maximumQuantity === null ? {} : { maximumQuantity: option.maximumQuantity }),
          name: option.name,
          unitPrice: new Money(option.unitPriceMinor, command.currency),
        })),
        productId: group.productId ?? null,
        restaurantId: command.scope.restaurantId,
      })),
      products: command.products.map((product) => ({
        active: product.active,
        catalogVersion: command.catalogVersion,
        categoryId: product.categoryId,
        displayOrder: product.displayOrder,
        id: product.productId,
        modifierGroupIds: product.modifierGroupIds !== undefined
          ? [...product.modifierGroupIds]
          : command.modifierGroups
            .filter(({ productId }) => productId === product.productId)
            .map(({ groupId }) => groupId),
        name: product.name,
        restaurantId: command.scope.restaurantId,
        ...(product.sku === null ? {} : { sku: product.sku }),
        stationId: product.stationId,
        ...(product.tax === null ? {} : {
          tax: {
            inclusion: product.tax.inclusion,
            name: product.tax.name,
            rate: {
              denominator: BigInt(product.tax.rateDenominator),
              numerator: BigInt(product.tax.rateNumerator),
            },
            taxId: product.tax.taxId,
            taxRuleVersion: product.tax.taxRuleVersion,
          },
        }),
        unit: product.unit,
        unitPrice: new Money(product.unitPriceMinor, command.currency),
        ...((product.variants ?? []).length === 0 ? {} : {
          variants: (product.variants ?? []).map((variant) => ({
            active: variant.active,
            displayOrder: variant.displayOrder,
            id: variant.variantId,
            name: variant.name,
            ...(variant.sku === null ? {} : { sku: variant.sku }),
            ...(variant.sizePresetId === undefined || variant.sizePresetId === null ? {} : { sizePresetId: variant.sizePresetId }),
            unitPrice: new Money(variant.unitPriceMinor, command.currency),
            ...(variant.fraction === undefined || variant.fraction === null ? {} : { fraction: toDomainFraction(variant.fraction) }),
          })),
        }),
        ...(product.fraction === undefined || product.fraction === null ? {} : { fraction: toDomainFraction(product.fraction) }),
        ...toDomainPizzaConfig(product),
      })),
      restaurantId: command.scope.restaurantId,
      sizePresets: (command.sizePresets ?? []).map((preset) => ({
        active: preset.active,
        displayOrder: preset.displayOrder,
        id: preset.id,
        name: preset.name,
      })),
    });
    return true;
  } catch {
    return false;
  }
}

function catalogMatchesCommand(state: MenuCatalogStateV1, command: SaveMenuCatalogCommandV1): boolean {
  const catalog = state.catalog;
  return catalog !== null
    && catalog.catalogVersion === command.catalogVersion
    && catalog.currency === command.currency
    && JSON.stringify(catalog.sizePresets ?? []) === JSON.stringify(command.sizePresets ?? [])
    && JSON.stringify(catalog.categories) === JSON.stringify(command.categories)
    && JSON.stringify(catalog.products) === JSON.stringify(command.products)
    && JSON.stringify(catalog.modifierGroups) === JSON.stringify(command.modifierGroups);
}

function parseUuidScope(value: unknown): BranchScope | undefined {
  const scope = parseBranchScope(value);
  return scope !== undefined && UUID_PATTERN.test(scope.restaurantId) && UUID_PATTERN.test(scope.branchId)
    ? scope
    : undefined;
}

function sameScope(left: BranchScope, right: BranchScope): boolean {
  return left.restaurantId === right.restaurantId && left.branchId === right.branchId;
}

function exactRecord(value: unknown, keys: readonly string[]): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  try {
    if (![Object.prototype, null].includes(Object.getPrototypeOf(value))) return undefined;
    const ownKeys = Reflect.ownKeys(value);
    if (ownKeys.length !== keys.length || keys.some((key) => !ownKeys.includes(key))) return undefined;
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor === undefined || !("value" in descriptor) || !descriptor.enumerable) return undefined;
    }
    return value as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function dataProperty(record: Record<string, unknown>, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  return descriptor !== undefined && "value" in descriptor ? descriptor.value : undefined;
}

function unavailable(): MenuCatalogApplicationError {
  return applicationError("unavailable");
}

function applicationError(code: MenuCatalogApplicationErrorCode): MenuCatalogApplicationError {
  return new MenuCatalogApplicationError(code);
}
