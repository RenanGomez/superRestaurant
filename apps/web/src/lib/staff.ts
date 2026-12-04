import {
  MEMBERSHIP_ROLE_CODES,
  parseBranchMembersRequestV1,
  parseBranchMembersV1,
  rolesGrantPermission,
  type BranchMemberV1,
  type BranchScope,
  type MembershipRoleCode,
} from "@super-restaurant/shared-types";

/**
 * Pure helpers and the typed client for the Personal screen (OL-31).
 *
 * The API currently only exposes the read-only `POST /api/v1/access/branch-members` directory.
 * Creating an employee with a role, deactivating one and resetting a password have no server
 * endpoint yet, so those functions deliberately throw `StaffFeatureUnavailableError` instead of
 * inventing a route: the UI is wired and can be connected later by replacing the body of each
 * function, without touching the components.
 */

export const STAFF_MIN_PASSWORD_LENGTH = 12;
export const STAFF_MAX_PASSWORD_LENGTH = 1024;
export const STAFF_UNAVAILABLE_MESSAGE = "Esta función todavía no está disponible en el servidor.";

export const STAFF_ROLE_LABELS = Object.freeze({
  admin: "Administrador",
  auditor: "Auditor",
  cashier: "Cajero",
  courier: "Repartidor",
  kitchen: "Cocina",
  manager: "Gerente",
  owner: "Dueño",
  supervisor: "Supervisor",
  viewer: "Consulta",
  waiter: "Mesero",
} satisfies Readonly<Record<MembershipRoleCode, string>>);

export const STAFF_ROLE_OPTIONS: readonly { readonly label: string; readonly value: MembershipRoleCode }[] =
  Object.freeze(MEMBERSHIP_ROLE_CODES.map((role) => Object.freeze({ label: STAFF_ROLE_LABELS[role], value: role })));

/** UI hint only: the API revalidates roles/permissions on every request. */
export function canViewStaff(roles: unknown): boolean {
  return rolesGrantPermission(roles, "memberships.read")
    && Array.isArray(roles)
    && roles.some((role) => role === "owner" || role === "manager");
}

/** UI hint only; `memberships.manage` belongs to owner/admin in RBAC v1. */
export function canManageStaff(roles: unknown): boolean {
  return rolesGrantPermission(roles, "memberships.manage");
}

export function staffRoleLabel(role: unknown): string {
  return typeof role === "string" && (MEMBERSHIP_ROLE_CODES as readonly string[]).includes(role)
    ? STAFF_ROLE_LABELS[role as MembershipRoleCode]
    : typeof role === "string" ? role : "Sin rol";
}

export interface StaffCreateDraft {
  readonly displayName: string | null;
  readonly email: string;
  readonly initialPassword: string;
  readonly role: MembershipRoleCode;
}

/** Validates the create-employee draft before it reaches the (still missing) API endpoint. */
export function parseStaffCreateDraft(value: unknown): StaffCreateDraft | undefined {
  if (!isRecord(value) || !hasOnlyKeys(value, ["displayName", "email", "initialPassword", "role"])) return undefined;
  const email = parseEmail(own(value, "email"));
  const displayName = parseDisplayName(own(value, "displayName"));
  const role = parseRole(own(value, "role"));
  const initialPassword = parseStaffPassword(own(value, "initialPassword"));
  return email === undefined || displayName === undefined || role === undefined || initialPassword === undefined
    ? undefined
    : Object.freeze({ displayName, email, initialPassword, role });
}

/** Reset password payload; passwords are kept verbatim and never trimmed or logged. */
export function parseStaffPassword(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > STAFF_MAX_PASSWORD_LENGTH) return undefined;
  return value.trim().length >= STAFF_MIN_PASSWORD_LENGTH ? value : undefined;
}

/** Optional free-text reason for a deactivation; `null` means no reason. */
export function parseStaffReason(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length > 200 || CONTROL_CHARACTERS.test(trimmed)) return undefined;
  return trimmed === "" ? null : trimmed;
}

export type StaffApiResult<T> =
  | Readonly<{ readonly status: "ok"; readonly value: T }>
  | Readonly<{ readonly status: "denied" | "invalid" | "unavailable" }>;

export class StaffFeatureUnavailableError extends Error {
  public constructor() {
    super("STAFF_FEATURE_UNAVAILABLE");
    this.name = "StaffFeatureUnavailableError";
  }
}

export interface CreateStaffMemberCommandV1 {
  readonly displayName: string | null;
  readonly email: string;
  readonly initialPassword: string;
  readonly role: MembershipRoleCode;
  readonly schemaVersion: 1;
  readonly scope: BranchScope;
}

export interface SetStaffMemberActiveCommandV1 {
  readonly active: boolean;
  readonly reason: string | null;
  readonly schemaVersion: 1;
  readonly scope: BranchScope;
  readonly userId: string;
}

export interface ResetStaffPasswordCommandV1 {
  readonly initialPassword: string;
  readonly schemaVersion: 1;
  readonly scope: BranchScope;
  readonly userId: string;
}

/** Reads the active branch directory that the API already serves. */
export async function listStaff(
  token: string,
  baseUrl: string,
  scope: BranchScope,
): Promise<StaffApiResult<readonly BranchMemberV1[]>> {
  const body = parseBranchMembersRequestV1({ roles: null, schemaVersion: 1, scope });
  if (body === undefined) return failure("invalid");
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/api/v1/access/branch-members`, {
      body: JSON.stringify(body),
      cache: "no-store",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      method: "POST",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return failure("unavailable");
  }
  if (!response.ok) return failure(response.status === 401 || response.status === 403 ? "denied" : "unavailable");
  try {
    const value = parseBranchMembersV1(await response.json());
    return value !== undefined && value.scope.restaurantId === scope.restaurantId
      && value.scope.branchId === scope.branchId
      ? Object.freeze({ status: "ok", value: value.members })
      : failure("unavailable");
  } catch {
    return failure("unavailable");
  }
}

/** Missing API endpoint: wire this to the create-employee route once it exists. */
export async function createStaffMember(
  _token: string,
  _baseUrl: string,
  _command: CreateStaffMemberCommandV1,
): Promise<never> {
  void _token;
  void _baseUrl;
  void _command;
  throw new StaffFeatureUnavailableError();
}

/** Missing API endpoint: wire this to the deactivate/reactivate route once it exists. */
export async function setStaffMemberActive(
  _token: string,
  _baseUrl: string,
  _command: SetStaffMemberActiveCommandV1,
): Promise<never> {
  void _token;
  void _baseUrl;
  void _command;
  throw new StaffFeatureUnavailableError();
}

/** Missing API endpoint: wire this to the reset-password route once it exists. */
export async function resetStaffPassword(
  _token: string,
  _baseUrl: string,
  _command: ResetStaffPasswordCommandV1,
): Promise<never> {
  void _token;
  void _baseUrl;
  void _command;
  throw new StaffFeatureUnavailableError();
}

function failure(status: "denied" | "invalid" | "unavailable"): Readonly<{ readonly status: "denied" | "invalid" | "unavailable" }> {
  return Object.freeze({ status });
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  try {
    return typeof value === "object" && value !== null && !Array.isArray(value)
      && [Object.prototype, null].includes(Object.getPrototypeOf(value));
  } catch {
    return false;
  }
}

function hasOnlyKeys(record: Readonly<Record<string, unknown>>, allowed: readonly string[]): boolean {
  return Object.keys(record).every((key) => allowed.includes(key));
}

function own(record: Readonly<Record<string, unknown>>, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  return descriptor !== undefined && "value" in descriptor ? descriptor.value : undefined;
}

function parseEmail(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length >= 3 && trimmed.length <= 254 && EMAIL_PATTERN.test(trimmed) && !CONTROL_CHARACTERS.test(trimmed)
    ? trimmed
    : undefined;
}

function parseDisplayName(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  return trimmed.length <= 120 && !CONTROL_CHARACTERS.test(trimmed) ? trimmed : undefined;
}

function parseRole(value: unknown): MembershipRoleCode | undefined {
  return typeof value === "string" && (MEMBERSHIP_ROLE_CODES as readonly string[]).includes(value)
    ? value as MembershipRoleCode
    : undefined;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const CONTROL_CHARACTERS = /[\p{Cc}\p{Cf}]/u;
