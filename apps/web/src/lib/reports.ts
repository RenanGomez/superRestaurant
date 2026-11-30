import {
  parseBranchDaySummaryRequestV1,
  parseBranchDaySummaryV1,
  parseBranchOperationalDashboardV1,
  parseBranchRangeSummaryRequestV1,
  parseBranchRangeSummaryV1,
  type BranchDaySummaryV1,
  type BranchOperationalDashboardV1,
  type BranchRangeSummaryV1,
  type BranchScope,
} from "@super-restaurant/shared-types";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export type ReportsApiFailure = "invalid" | "unauthorized" | "unavailable";
export type ReportsApiResult<T> = Readonly<{ status: "ok"; value: T }> | Readonly<{ status: ReportsApiFailure }>;

/** Read-only: the server aggregates the day; this client only validates and displays. */
export async function readDaySummary(
  token: string,
  baseUrl: string,
  scope: BranchScope,
  date: string,
): Promise<ReportsApiResult<BranchDaySummaryV1>> {
  const body = parseBranchDaySummaryRequestV1({ date, schemaVersion: 1, scope });
  if (body === undefined) return failure("invalid");
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/api/v1/reports/day-summary`, {
      body: JSON.stringify(body),
      cache: "no-store",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      method: "POST",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return failure("unavailable");
  }
  if (!response.ok) return failure(statusFailure(response.status));
  try {
    const value = parseBranchDaySummaryV1(await response.json());
    return value !== undefined && value.date === date && value.scope.restaurantId === scope.restaurantId
      && value.scope.branchId === scope.branchId ? Object.freeze({ status: "ok", value }) : failure("unavailable");
  } catch {
    return failure("unavailable");
  }
}

/** Read-only: the server aggregates the range; this client only validates and displays. */
export async function readBranchRangeSummary(
  token: string,
  baseUrl: string,
  scope: BranchScope,
  from: string,
  to: string,
): Promise<ReportsApiResult<BranchRangeSummaryV1>> {
  const body = parseBranchRangeSummaryRequestV1({ from, schemaVersion: 1, scope, to });
  if (body === undefined) return failure("invalid");
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/api/v1/reports/branch-range`, {
      body: JSON.stringify(body),
      cache: "no-store",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      method: "POST",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return failure("unavailable");
  }
  if (!response.ok) return failure(statusFailure(response.status));
  try {
    const value = parseBranchRangeSummaryV1(await response.json());
    return value !== undefined && value.from === from && value.to === to
      && value.scope.restaurantId === scope.restaurantId && value.scope.branchId === scope.branchId
      ? Object.freeze({ status: "ok", value }) : failure("unavailable");
  } catch {
    return failure("unavailable");
  }
}

/** Read-only: the server aggregates today's operational dashboard; this client only validates and displays. */
export async function readBranchDashboard(
  token: string,
  baseUrl: string,
  scope: BranchScope,
): Promise<ReportsApiResult<BranchOperationalDashboardV1>> {
  if (!UUID_PATTERN.test(scope.restaurantId) || !UUID_PATTERN.test(scope.branchId)) {
    return failure("invalid");
  }
  const expectedRestaurantId = scope.restaurantId.toLowerCase();
  const expectedBranchId = scope.branchId.toLowerCase();
  const params = new URLSearchParams({ restaurantId: expectedRestaurantId });
  let response: Response;
  try {
    response = await fetch(
      `${baseUrl}/api/v1/reports/branches/${encodeURIComponent(expectedBranchId)}/dashboard?${params.toString()}`,
      {
        cache: "no-store",
        headers: { authorization: `Bearer ${token}` },
        method: "GET",
        signal: AbortSignal.timeout(10_000),
      },
    );
  } catch {
    return failure("unavailable");
  }
  if (!response.ok) return failure(statusFailure(response.status));
  try {
    const value = parseBranchOperationalDashboardV1(await response.json());
    return value !== undefined
      && value.restaurantId === expectedRestaurantId
      && value.branchId === expectedBranchId
      ? Object.freeze({ status: "ok", value })
      : failure("unavailable");
  } catch {
    return failure("unavailable");
  }
}

function statusFailure(status: number): ReportsApiFailure {
  if (status === 400) return "invalid";
  if (status === 401 || status === 403) return "unauthorized";
  return "unavailable";
}

function failure(status: ReportsApiFailure): Readonly<{ status: ReportsApiFailure }> {
  return Object.freeze({ status });
}
