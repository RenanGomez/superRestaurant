import { cookies } from "next/headers";

import { getServerEnv } from "../../../../../env";
import { isCalendarDate } from "../../../../../lib/day-summary";
import { BRANCH_PREFERENCE_COOKIE, parseBranchPreference } from "../../../../../lib/memberships";
import { isRangeExportFormat, type RangeExportFormat } from "../../../../../lib/report-export";
import { createServerSupabaseClient } from "../../../../../lib/supabase-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Upper bound for one upstream export; the route never hangs on a stalled API. */
const UPSTREAM_TIMEOUT_MS = 30_000;

const FORMATS: Readonly<Record<RangeExportFormat, string>> = {
  csv: "text/csv",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
};

/**
 * Same-origin bridge for `GET /api/reports/branch-range/export`.
 *
 * Authenticates via the httpOnly session cookie and reads Restaurant/Branch scope
 * exclusively from the branch preference cookie (never from query parameters),
 * then forwards the API response bytes untouched to the browser.
 */
export async function GET(request: Request): Promise<Response> {
  const scope = parseBranchPreference((await cookies()).get(BRANCH_PREFERENCE_COOKIE)?.value);
  if (scope === undefined) return new Response(null, { status: 401 });

  const supabase = await createServerSupabaseClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (session === null) return new Response(null, { status: 401 });

  const { searchParams } = new URL(request.url);
  const from = searchParams.get("from");
  const to = searchParams.get("to");
  if (from === null || to === null || !isCalendarDate(from) || !isCalendarDate(to)) {
    return new Response(null, { status: 400 });
  }

  const rawFormat = searchParams.get("format") ?? "csv";
  if (!isRangeExportFormat(rawFormat)) return new Response(null, { status: 400 });

  const query = new URLSearchParams({
    branchId: scope.branchId,
    format: rawFormat,
    from,
    restaurantId: scope.restaurantId,
    to,
  });
  if (searchParams.get("bom") === "1") query.set("bom", "1");

  const env = getServerEnv();
  let upstream: Response;
  try {
    upstream = await fetch(`${env.apiBaseUrl}/api/v1/reports/branch-range/export?${query.toString()}`, {
      cache: "no-store",
      headers: {
        accept: FORMATS[rawFormat],
        authorization: `Bearer ${session.access_token}`,
      },
      method: "GET",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    return new Response(null, { status: 503 });
  }

  const headers = new Headers({ "cache-control": "no-store" });
  const contentType = upstream.headers.get("content-type");
  if (contentType !== null) headers.set("content-type", contentType);
  const contentDisposition = upstream.headers.get("content-disposition");
  if (contentDisposition !== null) headers.set("content-disposition", contentDisposition);

  let body: ArrayBuffer;
  try {
    body = await upstream.arrayBuffer();
  } catch {
    return new Response(null, { status: 503 });
  }

  return new Response(body, {
    headers,
    status: upstream.status,
  });
}
