import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  Put,
  Query,
  Req,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { MenuCatalogDraftStateV1, MenuCatalogStateV1, MenuProductsOrderUsageResultV1 } from "@super-restaurant/shared-types";

import { getAuthenticatedPrincipal, RateLimited } from "./auth/authentication.js";
import { MenuCatalogApplicationError, MenuCatalogService } from "./menu-catalog.js";

@Controller("catalog/menu")
export class MenuCatalogController {
  public constructor(@Inject(MenuCatalogService) private readonly catalogs: MenuCatalogService) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  public read(
    @Req() request: unknown,
    @Query("restaurantId") restaurantId: unknown,
    @Query("branchId") branchId: unknown,
  ): Promise<MenuCatalogStateV1> {
    return this.map(() => this.catalogs.read(getAuthenticatedPrincipal(request), { branchId, restaurantId }));
  }

  @RateLimited({ limit: 60, windowMs: 60_000 }) @Put()
  @Header("Cache-Control", "private, no-store")
  public save(@Req() request: unknown, @Body() body: unknown): Promise<MenuCatalogStateV1> {
    return this.map(() => this.catalogs.save(getAuthenticatedPrincipal(request), body));
  }

  @Get("draft")
  @Header("Cache-Control", "private, no-store")
  public readDraft(
    @Req() request: unknown,
    @Query("restaurantId") restaurantId: unknown,
    @Query("branchId") branchId: unknown,
  ): Promise<MenuCatalogDraftStateV1> {
    return this.map(() => this.catalogs.readDraft(getAuthenticatedPrincipal(request), { branchId, restaurantId }));
  }

  @RateLimited({ limit: 60, windowMs: 60_000 }) @Put("draft")
  @Header("Cache-Control", "private, no-store")
  public saveDraft(@Req() request: unknown, @Body() body: unknown): Promise<MenuCatalogDraftStateV1> {
    return this.map(() => this.catalogs.saveDraft(getAuthenticatedPrincipal(request), body));
  }

  @RateLimited({ limit: 30, windowMs: 60_000 }) @Post("publish")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  public publishDraft(@Req() request: unknown, @Body() body: unknown): Promise<MenuCatalogStateV1> {
    return this.map(() => this.catalogs.publishDraft(getAuthenticatedPrincipal(request), body));
  }

  @RateLimited({ limit: 30, windowMs: 60_000 }) @Delete("draft")
  @Header("Cache-Control", "private, no-store")
  public deleteDraft(@Req() request: unknown, @Body() body: unknown): Promise<MenuCatalogDraftStateV1> {
    return this.map(() => this.catalogs.deleteDraft(getAuthenticatedPrincipal(request), body));
  }

  @Post("order-usage")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  public orderUsage(@Req() request: unknown, @Body() body: unknown): Promise<MenuProductsOrderUsageResultV1> {
    return this.map(() => this.catalogs.orderUsage(getAuthenticatedPrincipal(request), body));
  }

  private async map<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error: unknown) {
      if (!(error instanceof MenuCatalogApplicationError)) throw unavailable();
      if (error.code === "request") throw new BadRequestException({ code: "MENU_CATALOG_REQUEST_REJECTED" });
      if (error.code === "authorization") throw new ForbiddenException({ code: "ACTION_NOT_AUTHORIZED" });
      if (error.code === "conflict") throw new ConflictException({ code: "MENU_CATALOG_CONFLICT" });
      throw unavailable();
    }
  }
}

function unavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({ code: "MENU_CATALOG_UNAVAILABLE" });
}
