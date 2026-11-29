import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Header,
  Get,
  HttpException,
  HttpStatus,
  Inject,
  Logger,
  Param,
  Post,
  Query,
  Res,
  Req,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import {
  BRANCH_RANGE_SUMMARY_MAX_DAYS,
  parseBranchDaySummaryRequestV1,
  parseBranchRangeSummaryRequestV1,
  type BranchDaySummaryV1,
  type BranchOperationalDashboardV1,
  type BranchRangeSummaryV1,
} from "@super-restaurant/shared-types";

import { getAuthenticatedPrincipal } from "./auth/authentication.js";
import { ReportsError, ReportsService } from "./reports.js";
import {
  buildDashboardReadLog,
  dashboardOutcome,
  type DashboardReadOutcome,
} from "./reports/dashboard-observability.js";
import { daySummaryRows, rangeSummaryRows, serializeRfc4180 } from "./reports/export/csv.js";
import { serializeRangePdf } from "./reports/export/pdf.js";
import { countRangeXlsxRows, serializeRangeXlsx } from "./reports/export/xlsx.js";

@Controller("reports")
export class ReportsController {
  private readonly logger = new Logger(ReportsController.name);

  public constructor(@Inject(ReportsService) private readonly reports: ReportsService) {}

  @Get("branches/:branchId/dashboard")
  @Header("Cache-Control", "private, no-store")
  public async dashboard(
    @Req() request: unknown,
    @Param("branchId") branchId: string,
    @Query("restaurantId") restaurantId: string | undefined,
  ): Promise<BranchOperationalDashboardV1> {
    if (typeof restaurantId !== "string" || restaurantId.length === 0) {
      throw new BadRequestException({ code: "REPORTS_REQUEST_REJECTED" });
    }
    const started = performance.now();
    const correlationId = requestCorrelationId(request);
    const writeLog = (outcome: DashboardReadOutcome): void => {
      this.logger.log(JSON.stringify(buildDashboardReadLog({
        correlationId,
        restaurantId,
        branchId,
        durationMs: performance.now() - started,
        outcome,
      })));
    };
    let logged = false;
    try {
      const dashboard = await this.map(async () => {
        try {
          return await this.reports.dashboard(getAuthenticatedPrincipal(request), restaurantId, branchId);
        } catch (error: unknown) {
          writeLog(dashboardOutcome(error));
          logged = true;
          throw error;
        }
      });
      writeLog("ok");
      return dashboard;
    } catch (error: unknown) {
      if (!logged) writeLog(dashboardOutcome(error));
      throw error;
    }
  }

  @Post("day-summary")
  @Header("Cache-Control", "private, no-store")
  public daySummary(@Req() request: unknown, @Body() body: unknown): Promise<BranchDaySummaryV1> {
    return this.map(() => this.reports.daySummary(getAuthenticatedPrincipal(request), body));
  }

  @Get("day-summary/export")
  @Header("Cache-Control", "private, no-store")
  @Header("Content-Type", "text/csv; charset=utf-8")
  public async exportDaySummary(
    @Req() request: unknown,
    @Query() query: Record<string, string | undefined>,
    @Res({ passthrough: true }) response: { setHeader(name: string, value: string): void },
  ): Promise<string> {
    const candidate = (value: string | undefined): boolean => typeof value === "string"
      && parseBranchDaySummaryRequestV1({ schemaVersion: 1, scope: validationScope, date: value }) !== undefined;
    const dates = typeof query.date === "string" ? query.date.split(",").filter(candidate) : [];
    if (query.from !== undefined || query.to !== undefined || !candidate(query.date) || dates.length !== 1) {
      throw new BadRequestException({ code: "REPORT_EXPORT_RANGE_REJECTED", acceptedDates: dates.slice(0, 1),
        message: "Una sucursal y un día por petición." });
    }
    if (query.format !== "csv") throw new BadRequestException({ code: "REPORT_EXPORT_FORMAT_REJECTED" });
    const input = { schemaVersion: 1, scope: { restaurantId: query.restaurantId, branchId: query.branchId }, date: query.date };
    if (parseBranchDaySummaryRequestV1(input) === undefined) {
      throw new BadRequestException({ code: "REPORTS_REQUEST_REJECTED" });
    }
    return this.exportCsv(
      () => this.map(() => this.reports.daySummary(getAuthenticatedPrincipal(request), input)),
      daySummaryRows,
      `day-summary_${query.branchId}_${query.date}`,
      query.bom === "1",
      response,
    );
  }

  @Post("branch-range")
  @Header("Cache-Control", "private, no-store")
  public async rangeSummary(@Req() request: unknown, @Body() body: unknown): Promise<BranchRangeSummaryV1> {
    const parsed = parseBranchRangeSummaryRequestV1(body);
    if (parsed === undefined) {
      throw rangeRejected(rawRangeField(body, "from"), rawRangeField(body, "to"));
    }
    return this.map(
      () => this.reports.rangeSummary(getAuthenticatedPrincipal(request), parsed),
      { from: parsed.from, to: parsed.to },
    );
  }

  @Get("branch-range/export")
  @Header("Cache-Control", "private, no-store")
  public async exportRangeSummary(
    @Req() request: unknown,
    @Query() query: Record<string, string | undefined>,
    @Res({ passthrough: true }) response: { setHeader(name: string, value: string): void },
  ): Promise<string | StreamableFile> {
    if (query.format !== "csv" && query.format !== "xlsx" && query.format !== "pdf") {
      throw new BadRequestException({ code: "REPORT_EXPORT_FORMAT_REJECTED" });
    }
    const input = {
      schemaVersion: 1,
      scope: { restaurantId: query.restaurantId, branchId: query.branchId },
      from: query.from,
      to: query.to,
    };
    const parsed = parseBranchRangeSummaryRequestV1(input);
    if (parsed === undefined) {
      throw rangeRejected(query.from, query.to);
    }
    const load = () => this.map(
      () => this.reports.rangeSummary(getAuthenticatedPrincipal(request), parsed),
      { from: query.from, to: query.to },
    );
    const filenamePrefix = `range-summary_${parsed.scope.branchId}_${parsed.from}_${parsed.to}`;
    if (query.format === "xlsx") {
      return this.exportXlsx(load, filenamePrefix);
    }
    if (query.format === "pdf") {
      return this.exportPdf(load, filenamePrefix);
    }
    return this.exportCsv(load, rangeSummaryRows, filenamePrefix, query.bom === "1", response);
  }

  private async loadWithExportTimeout<T>(load: () => Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        load(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new HttpException({ code: "REPORT_EXPORT_TIMEOUT" }, HttpStatus.GATEWAY_TIMEOUT)),
            30_000,
          );
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  private async exportCsv<T>(
    load: () => Promise<T>,
    toRows: (summary: T) => readonly (readonly string[])[],
    filenamePrefix: string,
    bom: boolean,
    response: { setHeader(name: string, value: string): void },
  ): Promise<string> {
    const summary = await this.loadWithExportTimeout(load);
    const rows = toRows(summary);
    assertExportSize(rows.length, 0);
    const csv = serializeRfc4180(rows, { bom });
    assertExportSize(rows.length, Buffer.byteLength(csv, "utf8"));
    response.setHeader("Content-Type", "text/csv; charset=utf-8");
    response.setHeader("Content-Disposition", `attachment; filename="${filenamePrefix}_${exportTimestamp()}.csv"`);
    return csv;
  }

  private async exportXlsx(
    load: () => Promise<BranchRangeSummaryV1>,
    filenamePrefix: string,
  ): Promise<StreamableFile> {
    const summary = await this.loadWithExportTimeout(load);
    const rows = countRangeXlsxRows(summary);
    assertExportSize(rows, 0);
    const buffer = await serializeRangeXlsx(summary);
    assertExportSize(rows, buffer.byteLength);
    return new StreamableFile(buffer, {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      disposition: `attachment; filename="${filenamePrefix}_${exportTimestamp()}.xlsx"`,
    });
  }

  private async exportPdf(
    load: () => Promise<BranchRangeSummaryV1>,
    filenamePrefix: string,
  ): Promise<StreamableFile> {
    const summary = await this.loadWithExportTimeout(load);
    const rows = summary.days.length + 1;
    assertExportSize(rows, 0);
    const buffer = await serializeRangePdf(summary);
    assertExportSize(rows, buffer.byteLength);
    return new StreamableFile(buffer, {
      type: "application/pdf",
      disposition: `attachment; filename="${filenamePrefix}_${exportTimestamp()}.pdf"`,
    });
  }

  private async map<T>(operation: () => Promise<T>, range?: { from: unknown; to: unknown }): Promise<T> {
    try { return await operation(); } catch (error: unknown) {
      if (!(error instanceof ReportsError)) throw unavailable();
      if (error.code === "request") throw new BadRequestException({ code: "REPORTS_REQUEST_REJECTED" });
      if (error.code === "range") throw rangeRejected(range?.from, range?.to);
      if (error.code === "authorization") throw new ForbiddenException({ code: "ACTION_NOT_AUTHORIZED" });
      throw unavailable();
    }
  }
}

function requestCorrelationId(request: unknown): string {
  const correlationId = (request as { correlationId?: unknown } | null)?.correlationId;
  return typeof correlationId === "string" && correlationId.length > 0 ? correlationId : "unknown";
}

function rangeRejected(from: unknown, to: unknown): BadRequestException {
  return new BadRequestException({
    code: "REPORT_RANGE_REJECTED",
    from: from ?? null,
    to: to ?? null,
    maxDays: BRANCH_RANGE_SUMMARY_MAX_DAYS,
  });
}

function rawRangeField(input: unknown, key: "from" | "to"): unknown {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(input, key);
  return descriptor !== undefined && "value" in descriptor ? descriptor.value : undefined;
}

function unavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({ code: "REPORTS_UNAVAILABLE" });
}

const validationScope = { restaurantId: "1e37ae13-8507-484c-969f-2176f77b7000", branchId: "23723e10-c0bf-49fd-9363-4f0e2c60e955" };

function exportTimestamp(): string {
  return new Date().toISOString().replace(/[-:]/gu, "").replace(/\.\d{3}Z$/u, "Z");
}

export function assertExportSize(rows: number, bytes: number): void {
  const maxRows = 50_000;
  if (rows > maxRows || bytes > 20 * 1024 * 1024) {
    throw new HttpException({ code: "REPORT_EXPORT_TOO_LARGE", rows, maxRows }, HttpStatus.PAYLOAD_TOO_LARGE);
  }
}
