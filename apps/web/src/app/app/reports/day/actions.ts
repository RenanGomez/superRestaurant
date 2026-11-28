"use server";

import { redirect } from "next/navigation";

import { isCalendarDate } from "../../../../lib/day-summary";

/** Validates the picked day and navigates; the page reads the figures from the API for that date. */
export async function selectSummaryDateAction(formData: FormData): Promise<void> {
  const date = formData.get("date");
  if (typeof date !== "string" || !isCalendarDate(date)) redirect("/app/reports/day?error=invalid_date");
  redirect(`/app/reports/day?date=${date}`);
}

/** Validates calendar dates and navigates to the explicit range; the server enforces the 31-day limit. */
export async function selectSummaryRangeAction(formData: FormData): Promise<void> {
  const from = formData.get("from");
  const to = formData.get("to");
  if (typeof from !== "string" || typeof to !== "string" || !isCalendarDate(from) || !isCalendarDate(to)) {
    redirect("/app/reports/day?error=invalid_range");
  }
  redirect(`/app/reports/day?from=${from}&to=${to}`);
}
