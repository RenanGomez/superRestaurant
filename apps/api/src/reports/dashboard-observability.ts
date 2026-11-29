import { ReportsError } from "../reports.js";

export const DASHBOARD_READ_FIELDS = ["event", "correlationId", "restaurantId", "branchId", "durationMs", "outcome"] as const;

export type DashboardReadField = (typeof DASHBOARD_READ_FIELDS)[number];

export type DashboardReadOutcome = "ok" | "forbidden" | "rejected" | "unavailable";

export interface DashboardReadLogInput {
  correlationId: string;
  restaurantId: string;
  branchId: string;
  durationMs: number;
  outcome: DashboardReadOutcome;
}

export type DashboardReadLog = Readonly<Record<DashboardReadField, string | number>>;

export function buildDashboardReadLog(input: DashboardReadLogInput): DashboardReadLog {
  return {
    event: "dashboard.read",
    correlationId: input.correlationId,
    restaurantId: input.restaurantId,
    branchId: input.branchId,
    durationMs: Number.isFinite(input.durationMs) ? Math.max(0, Math.round(input.durationMs)) : 0,
    outcome: input.outcome,
  };
}

export function dashboardOutcome(error: unknown): DashboardReadOutcome {
  if (error instanceof ReportsError) {
    if (error.code === "authorization") return "forbidden";
    if (error.code === "request") return "rejected";
  }
  return "unavailable";
}
