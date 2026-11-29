import { formatSyncTime, SYNC_MATRIX_MESSAGES } from "./sync-ui";

/** Visual weight of the dashboard card; no business meaning beyond presentation. */
export type SyncHealthTone = "neutral" | "attention" | "offline";

export interface SyncHealthInput {
  readonly pendingCount: number;
  readonly pendingReviewCount: number;
  readonly lastConfirmedAt: string | null;
  readonly followerNotice: string | null;
  readonly online: boolean;
  readonly timeZone?: string | undefined;
}

export interface SyncHealth {
  readonly headline: string;
  readonly detail: string;
  readonly tone: SyncHealthTone;
}

function normalizeCount(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.trunc(value));
}

function pendingHeadline(count: number): string {
  return `${count} pendientes`;
}

function confirmationText(lastConfirmedAt: string | null, timeZone: string | undefined): string {
  const time = formatSyncTime(lastConfirmedAt, timeZone);
  return time === null ? "Sin confirmaciones todavía." : `Última confirmación: ${time}.`;
}

function reviewText(count: number): string | null {
  return count === 0 ? null : `Revisiones pendientes: ${count}.`;
}

function join(parts: readonly (string | null)[]): string {
  return parts.filter((part): part is string => part !== null && part.trim() !== "").join(" ");
}

/**
 * Turns the sync state that already exists in the shell (outbox counts, open reviews, last
 * confirmation and the follower notice) into dashboard copy. Pure and display-only: it formats
 * what the runtime reports and never invents a count or a date.
 *
 * The follower notice wins over everything else because it explains why this tab is not sending;
 * without connectivity the pending work is still named, never hidden.
 */
export function buildSyncHealth(input: SyncHealthInput): SyncHealth {
  const pendingCount = normalizeCount(input.pendingCount);
  const reviewCount = normalizeCount(input.pendingReviewCount);
  const confirmation = confirmationText(input.lastConfirmedAt, input.timeZone);
  const review = reviewText(reviewCount);
  const headline = pendingHeadline(pendingCount);
  const followerNotice = input.followerNotice?.trim() ?? "";

  if (followerNotice !== "") {
    return {
      headline: "Esta pestaña no sincroniza",
      detail: join([
        followerNotice,
        pendingCount > 0 ? SYNC_MATRIX_MESSAGES.pendingQueue(pendingCount) : null,
        review,
        confirmation,
      ]),
      tone: "attention",
    };
  }

  if (!input.online) {
    return {
      headline: "Sin conexión",
      detail: join([
        SYNC_MATRIX_MESSAGES.offlineSavedLocally,
        pendingCount > 0 ? SYNC_MATRIX_MESSAGES.pendingQueue(pendingCount) : null,
        review,
        confirmation,
      ]),
      tone: "offline",
    };
  }

  if (pendingCount > 0) {
    return {
      headline,
      detail: join([SYNC_MATRIX_MESSAGES.pendingQueue(pendingCount), review, confirmation]),
      tone: "attention",
    };
  }

  return {
    headline,
    detail: join([review, confirmation]),
    tone: reviewCount > 0 ? "attention" : "neutral",
  };
}
