import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Inject,
  Query,
  Req,
  ServiceUnavailableException,
} from "@nestjs/common";
import { CUSTOMER_SEGMENTS_MAX_DAYS, type CustomerDirectorySegmentPageV1, type CustomerSegmentsV1 } from "@super-restaurant/shared-types";

import { getAuthenticatedPrincipal } from "./auth/authentication.js";
import { CustomerSegmentsError, CustomerSegmentsService } from "./customer-segments.js";

@Controller("customers")
export class CustomerSegmentsController {
  public constructor(
    @Inject(CustomerSegmentsService) private readonly customerSegments: CustomerSegmentsService,
  ) {}

  @Get("segments-page")
  @Header("Cache-Control", "private, no-store")
  public async segmentPage(
    @Req() request: unknown,
    @Query() query: Record<string, string | undefined>,
  ): Promise<CustomerDirectorySegmentPageV1> {
    try {
      return await this.customerSegments.segmentPage(getAuthenticatedPrincipal(request), {
        restaurantId: query.restaurantId,
        branchId: query.branchId,
        segment: query.segment,
        page: query.page,
        pageSize: query.pageSize,
      });
    } catch (error: unknown) {
      if (!(error instanceof CustomerSegmentsError)) {
        throw new ServiceUnavailableException({ code: "REPORTS_UNAVAILABLE" });
      }
      if (error.code === "request") throw new BadRequestException({ code: "REPORTS_REQUEST_REJECTED" });
      if (error.code === "authorization") throw new ForbiddenException({ code: "ACTION_NOT_AUTHORIZED" });
      throw new ServiceUnavailableException({ code: "REPORTS_UNAVAILABLE" });
    }
  }

  @Get("segments")
  @Header("Cache-Control", "private, no-store")
  public async segments(
    @Req() request: unknown,
    @Query() query: Record<string, string | undefined>,
  ): Promise<CustomerSegmentsV1> {
    try {
      return await this.customerSegments.segments(getAuthenticatedPrincipal(request), {
        restaurantId: query.restaurantId,
        branchId: query.branchId,
        from: query.from,
        to: query.to,
        minOrders: query.minOrders,
        segment: query.segment,
        limit: query.limit,
        cursor: query.cursor,
      });
    } catch (error: unknown) {
      if (!(error instanceof CustomerSegmentsError)) {
        throw new ServiceUnavailableException({ code: "REPORTS_UNAVAILABLE" });
      }
      if (error.code === "request") {
        throw new BadRequestException({ code: "REPORTS_REQUEST_REJECTED" });
      }
      if (error.code === "range") {
        throw new BadRequestException({
          code: "REPORT_RANGE_REJECTED",
          from: error.range?.from ?? null,
          to: error.range?.to ?? null,
          maxDays: error.range?.maxDays ?? CUSTOMER_SEGMENTS_MAX_DAYS,
        });
      }
      if (error.code === "authorization") {
        throw new ForbiddenException({ code: "ACTION_NOT_AUTHORIZED" });
      }
      throw new ServiceUnavailableException({ code: "REPORTS_UNAVAILABLE" });
    }
  }
}
