import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Header,
  HttpCode,
  HttpException,
  Inject,
  Injectable,
  Post,
  Req,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createHash } from "node:crypto";

import {
  parseSystemOnboardingResultV1,
  parseSystemRestaurantOnboardingRequestV1,
  type SystemOnboardingResultV1,
  type SystemRestaurantOnboardingRequestV1,
} from "@super-restaurant/shared-types";

import { Public, RateLimited, RateLimitStore } from "./auth/authentication.js";
import { DATABASE_CLIENT, type DatabaseClientPort } from "./database.js";
import {
  SYSTEM_ONBOARDING_AUTH,
  SystemOnboardingError,
  hashRequest,
  type SystemOnboardingAuthPort,
} from "./system-onboarding.js";

const TUNNEL_HEADERS = Object.freeze([
  "cf-connecting-ip",
  "forwarded",
  "x-forwarded-for",
  "x-forwarded-host",
] as const);
const REQUIRED_KEYS = Object.freeze([
  "ownerEmail",
  "ownerPassword",
  "restaurantName",
  "branchName",
  "timeZone",
  "currency",
] as const);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const MIN_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_LENGTH = 1_024;
const MAX_DISPLAY_NAME_LENGTH = 120;
const MAX_TIME_ZONE_LENGTH = 100;
const LOCAL_SETUP_RATE_LIMIT = Object.freeze({ limit: 5, windowMs: 60_000 });

export const LOCAL_SETUP_RESTAURANT_PROBE = Symbol("LOCAL_SETUP_RESTAURANT_PROBE");
export const LOCAL_SETUP_PROVISIONER = Symbol("LOCAL_SETUP_PROVISIONER");

const hasRestaurantSql = "select app_private.local_setup_has_restaurant() as has_any";
const provisionFirstSql =
  "select app_private.provision_local_first_restaurant($1::uuid,$2::text,$3::uuid,$4::text,$5::text,$6::text,$7::text,$8::text) as result";

export interface LocalSetupAuthPort extends SystemOnboardingAuthPort {
  createUserWithPassword(email: string, password: string): Promise<Readonly<{ id: string }>>;
}

export interface LocalSetupRestaurantProbePort {
  hasAnyRestaurant(): Promise<boolean>;
}

export interface LocalSetupProvisionerPort {
  provision(principal: Readonly<{ actorId: string }>, input: unknown): Promise<SystemOnboardingResultV1>;
}

/** Calls the narrow app_private.provision_local_first_restaurant function (one atomic transaction in SQL). */
@Injectable()
export class PostgresLocalSetupProvisioner implements LocalSetupProvisionerPort {
  public constructor(@Inject(DATABASE_CLIENT) private readonly database: DatabaseClientPort) {}

  public async provision(principal: Readonly<{ actorId: string }>, input: unknown): Promise<SystemOnboardingResultV1> {
    const request = parseSystemRestaurantOnboardingRequestV1(input);
    if (request === undefined) throw new SystemOnboardingError("request");
    let rows: readonly unknown[];
    try {
      rows = (await this.database.query(provisionFirstSql, [
        principal.actorId,
        request.manager.email,
        request.idempotencyKey,
        hashRequest(request),
        request.restaurant.name,
        request.restaurant.timeZone,
        request.restaurant.currency,
        request.branch.name,
      ])).rows;
    } catch (error: unknown) {
      const code = typeof error === "object" && error !== null ? (error as { readonly code?: unknown }).code : undefined;
      if (code === "LS409") throw new SystemOnboardingError("duplicate");
      if (code === "22023") throw new SystemOnboardingError("request");
      throw new SystemOnboardingError("unavailable");
    }
    const row = rows[0];
    const parsed = rows.length === 1 && typeof row === "object" && row !== null
      ? parseSystemOnboardingResultV1((row as { readonly result?: unknown }).result)
      : undefined;
    if (parsed === undefined || parsed.status !== "invitation_pending") throw new SystemOnboardingError("unavailable");
    return parsed;
  }
}

@Injectable()
export class PostgresLocalSetupRestaurantProbe implements LocalSetupRestaurantProbePort {
  public constructor(@Inject(DATABASE_CLIENT) private readonly database: DatabaseClientPort) {}

  public async hasAnyRestaurant(): Promise<boolean> {
    const { rows } = await this.database.query(hasRestaurantSql, []);
    const row = rows[0];
    return typeof row === "object" && row !== null && (row as { readonly has_any?: unknown }).has_any === true;
  }
}

interface LocalSetupInput {
  readonly ownerEmail: string;
  readonly ownerPassword: string;
  readonly restaurantName: string;
  readonly branchName: string;
  readonly timeZone: string;
}

@Controller("local-setup")
export class LocalSetupController {
  private readonly limiter = new RateLimitStore();
  private critical: Promise<void> = Promise.resolve();
  private completed = false;

  public constructor(
    @Inject(LOCAL_SETUP_PROVISIONER) private readonly onboarding: LocalSetupProvisionerPort,
    @Inject(SYSTEM_ONBOARDING_AUTH) private readonly auth: LocalSetupAuthPort,
    @Inject(LOCAL_SETUP_RESTAURANT_PROBE) private readonly restaurants: LocalSetupRestaurantProbePort,
  ) {}

  @Public()
  @RateLimited(LOCAL_SETUP_RATE_LIMIT)
  @Post("bootstrap")
  @HttpCode(201)
  @Header("Cache-Control", "private, no-store")
  public async bootstrap(@Req() request: unknown, @Body() body: unknown): Promise<unknown> {
    const socketAddress = assertLocalRequest(request);
    this.assertRateLimit(socketAddress);
    const input = parseLocalSetupInput(body);
    if (input === undefined) throw requestRejected();
    return this.runExclusive(() => this.bootstrapLocked(input));
  }

  private async bootstrapLocked(input: LocalSetupInput): Promise<unknown> {
    if (this.completed) throw alreadyDone();
    let hasAnyRestaurant: boolean;
    try {
      hasAnyRestaurant = await this.restaurants.hasAnyRestaurant();
    } catch {
      throw unavailable();
    }
    if (hasAnyRestaurant) {
      this.completed = true;
      throw alreadyDone();
    }

    let owner: Readonly<{ id: string }>;
    try {
      owner = await this.auth.createUserWithPassword(input.ownerEmail, input.ownerPassword);
    } catch (error: unknown) {
      if (error instanceof Error && error.message === "AUTH_USER_ALREADY_EXISTS") {
        throw new ConflictException({ code: "LOCAL_SETUP_OWNER_EXISTS" });
      }
      throw unavailable();
    }
    if (!UUID_PATTERN.test(owner.id)) {
      await this.auth.deleteUser(owner.id).catch(() => undefined);
      throw unavailable();
    }

    try {
      const result = await this.onboarding.provision(
        Object.freeze({ actorId: owner.id.toLowerCase() }),
        buildOnboardingRequest(input),
      );
      this.completed = true;
      return Object.freeze({
        status: "created" as const,
        ...(result.restaurantId === undefined ? {} : { restaurantId: result.restaurantId }),
        ...(result.branchId === undefined ? {} : { branchId: result.branchId }),
        ownerEmail: input.ownerEmail,
      });
    } catch (error: unknown) {
      await this.auth.deleteUser(owner.id).catch(() => undefined);
      if (error instanceof SystemOnboardingError) {
        // `completed` is only latched when the probe confirms restaurants; SQL refusal is just a 409.
        if (error.code === "duplicate" || error.code === "idempotency") throw alreadyDone();
        if (error.code === "request") throw requestRejected();
      }
      throw unavailable();
    }
  }

  private assertRateLimit(socketAddress: string): void {
    const retryAfter = this.limiter.consume(
      `local-setup|${socketAddress}`,
      LOCAL_SETUP_RATE_LIMIT.limit,
      LOCAL_SETUP_RATE_LIMIT.windowMs,
    );
    if (retryAfter > 0) throw new HttpException({ code: "RATE_LIMITED" }, 429);
  }

  private runExclusive<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.critical.then(operation, operation);
    this.critical = run.then(() => undefined, () => undefined);
    return run;
  }
}

function assertLocalRequest(request: unknown): string {
  if (process.env.DEPLOYMENT_MODE !== "local") throw localSetupForbidden();
  if (typeof request !== "object" || request === null) throw localSetupForbidden();
  const headers = (request as { readonly headers?: unknown }).headers;
  const socket = (request as { readonly socket?: unknown }).socket;
  const remoteAddress = typeof socket === "object" && socket !== null
    ? (socket as { readonly remoteAddress?: unknown }).remoteAddress
    : undefined;
  // NOTE: under docker compose a published port can reach the API with the bridge gateway IP instead of
  // loopback, which this strict check would reject. OL-73/OL-33 must verify the compose path; do not relax this rule.
  if (!isLoopback(remoteAddress)) throw localSetupForbidden();
  if (headers !== undefined) {
    if (typeof headers !== "object" || headers === null) throw localSetupForbidden();
    for (const name of Object.keys(headers)) {
      if (TUNNEL_HEADERS.includes(name.toLowerCase() as (typeof TUNNEL_HEADERS)[number])) throw localSetupForbidden();
    }
  }
  return remoteAddress.trim().toLowerCase();
}

function isLoopback(address: unknown): address is string {
  if (typeof address !== "string") return false;
  const normalized = address.trim().toLowerCase();
  return normalized === "127.0.0.1" || normalized === "::1" || normalized === "::ffff:127.0.0.1"
    || normalized === "0:0:0:0:0:0:0:1";
}

function parseLocalSetupInput(value: unknown): LocalSetupInput | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return undefined;
  const keys = Object.keys(value);
  if (keys.length !== REQUIRED_KEYS.length || !REQUIRED_KEYS.every((key) => keys.includes(key))) return undefined;

  const record = value as Readonly<Record<string, unknown>>;
  const ownerEmail = typeof record.ownerEmail === "string" ? record.ownerEmail.trim().toLowerCase() : "";
  const ownerPassword = record.ownerPassword;
  const restaurantName = readDisplayName(record.restaurantName);
  const branchName = readDisplayName(record.branchName);
  const timeZone = readDisplayName(record.timeZone, MAX_TIME_ZONE_LENGTH);
  if (
    ownerEmail.length < 3
    || ownerEmail.length > 320
    || !EMAIL_PATTERN.test(ownerEmail)
    || typeof ownerPassword !== "string"
    || ownerPassword.trim().length < MIN_PASSWORD_LENGTH
    || ownerPassword.length > MAX_PASSWORD_LENGTH
    || ownerPassword.includes("\u0000")
    || restaurantName === undefined
    || branchName === undefined
    || timeZone === undefined
    || !isIanaTimeZone(timeZone)
    || record.currency !== "MXN"
  ) return undefined;

  return Object.freeze({ ownerEmail, ownerPassword, restaurantName, branchName, timeZone });
}

function readDisplayName(value: unknown, maxLength = MAX_DISPLAY_NAME_LENGTH): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed !== value || trimmed.length < 1 || trimmed.length > maxLength) return undefined;
  return trimmed;
}

function isIanaTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

function buildOnboardingRequest(input: LocalSetupInput): SystemRestaurantOnboardingRequestV1 {
  return Object.freeze({
    idempotencyKey: deriveIdempotencyKey(input),
    restaurant: Object.freeze({ name: input.restaurantName, timeZone: input.timeZone, currency: "MXN" }),
    branch: Object.freeze({ name: input.branchName }),
    manager: Object.freeze({ email: input.ownerEmail, role: "manager" as const }),
    seedProfile: "development_minimal_v1" as const,
  });
}

function deriveIdempotencyKey(input: LocalSetupInput): string {
  const digest = createHash("sha256")
    .update(`local-setup-v1|${input.restaurantName}|${input.branchName}|${input.timeZone}|${input.ownerEmail}`, "utf8")
    .digest("hex");
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

function localSetupForbidden(): ForbiddenException {
  return new ForbiddenException({ code: "LOCAL_SETUP_FORBIDDEN" });
}

function alreadyDone(): ConflictException {
  return new ConflictException({ code: "LOCAL_SETUP_ALREADY_DONE" });
}

function requestRejected(): BadRequestException {
  return new BadRequestException({ code: "LOCAL_SETUP_REQUEST_REJECTED" });
}

function unavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({ code: "LOCAL_SETUP_UNAVAILABLE" });
}
