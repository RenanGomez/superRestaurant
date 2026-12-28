import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  ServiceUnavailableException,
} from "@nestjs/common";
import type {
  CustomerConsentMutationResultV1,
  CustomerConsentStateV1,
  MarketingConsentSettingV1,
  SetMarketingConsentSettingResultV1,
} from "@super-restaurant/shared-types";

import { getAuthenticatedPrincipal, RateLimited } from "./auth/authentication.js";
import { CustomerConsentError, CustomerConsentsService, MarketingConsentSettingService } from "./customer-consents.js";

@Controller("customers")
export class CustomerConsentsController {
  public constructor(@Inject(CustomerConsentsService) private readonly consents: CustomerConsentsService) {}

  @Get(":customerId/consents")
  @Header("Cache-Control", "private, no-store")
  public read(
    @Req() request: unknown,
    @Param("customerId") customerId: unknown,
    @Query("restaurantId") restaurantId: unknown,
    @Query("limit") limit: unknown,
    @Query("cursor") cursor: unknown,
  ): Promise<CustomerConsentStateV1> {
    return execute(() => this.consents.read(getAuthenticatedPrincipal(request), {
      schemaVersion: 1,
      restaurantId,
      customerId,
      ...(limit === undefined ? {} : { limit: typeof limit === "string" ? Number(limit) : limit }),
      ...(cursor === undefined ? {} : { cursor }),
    }));
  }

  @RateLimited({ limit: 60, windowMs: 60_000 }) @Post(":customerId/consents")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  public record(
    @Req() request: unknown,
    @Param("customerId") customerId: unknown,
    @Body() body: unknown,
  ): Promise<CustomerConsentMutationResultV1> {
    return execute(() => this.consents.record(getAuthenticatedPrincipal(request), body, customerId));
  }
}

@Controller("customers/consent-setting")
export class MarketingConsentSettingController {
  public constructor(
    @Inject(MarketingConsentSettingService) private readonly settings: MarketingConsentSettingService,
  ) {}

  @Post("read")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  public read(@Req() request: unknown, @Body() body: unknown): Promise<MarketingConsentSettingV1> {
    return execute(() => this.settings.read(getAuthenticatedPrincipal(request), body));
  }

  @RateLimited({ limit: 60, windowMs: 60_000 }) @Post("set")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  public set(@Req() request: unknown, @Body() body: unknown): Promise<SetMarketingConsentSettingResultV1> {
    return execute(() => this.settings.set(getAuthenticatedPrincipal(request), body));
  }
}

async function execute<T>(operation: () => Promise<T>): Promise<T> {
  try { return await operation(); } catch (error: unknown) {
    if (error instanceof CustomerConsentError) {
      if (error.code === "request") throw new BadRequestException({ code: "CUSTOMER_CONSENT_REQUEST_REJECTED" });
      if (error.code === "authorization") throw new ForbiddenException({ code: "ACTION_NOT_AUTHORIZED" });
      if (error.code === "conflict") throw new ConflictException({ code: "CUSTOMER_CONSENT_CONFLICT" });
      if (error.code === "disabled") throw new ConflictException({ code: "CUSTOMER_CONSENT_DISABLED" });
    }
    throw new ServiceUnavailableException({ code: "CUSTOMER_CONSENT_UNAVAILABLE" });
  }
}
