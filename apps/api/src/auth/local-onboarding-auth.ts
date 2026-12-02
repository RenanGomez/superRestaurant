import { randomBytes } from "node:crypto";
import type { SystemOnboardingAuthPort } from "../system-onboarding.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const MIN_TEMPORARY_PASSWORD_LENGTH = 12;
const DEFAULT_PASSWORD_BYTES = 24;

function generateTemporaryPassword(): string {
  return randomBytes(DEFAULT_PASSWORD_BYTES).toString("base64url");
}

/** Local GoTrue admin adapter for onboarding without sending invitation emails. */
export class LocalOnboardingAuth implements SystemOnboardingAuthPort {
  private readonly baseUrl: string;
  readonly #adminToken: string;

  public constructor(
    url: string,
    adminToken: string,
    private readonly temporaryPassword: () => string = generateTemporaryPassword,
    private readonly request: typeof fetch = fetch,
  ) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error("AUTH_INVALID_LOCAL_URL");
    }
    if (
      parsed.protocol !== "http:" ||
      !["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      (parsed.pathname !== "/" && parsed.pathname !== "")
    ) {
      throw new Error("AUTH_INVALID_LOCAL_URL");
    }
    const normalizedToken = adminToken.trim();
    if (normalizedToken === "") throw new Error("AUTH_NOT_CONFIGURED");
    this.baseUrl = parsed.origin;
    this.#adminToken = normalizedToken;
  }

  private async call(path: string, method: string, body?: unknown): Promise<Response> {
    try {
      return await this.request(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.#adminToken}`,
          "Content-Type": "application/json",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new Error("AUTH_REQUEST_FAILED");
    }
  }

  public async findUserByEmail(email: string): Promise<Readonly<{ id: string }> | undefined> {
    const targetEmail = email.toLowerCase();
    for (let page = 1; page <= 10000; page += 1) {
      const response = await this.call(`/admin/users?page=${page}&per_page=1000`, "GET");
      if (!response.ok) throw new Error("AUTH_LOOKUP_FAILED");
      let data: unknown;
      try {
        data = await response.json();
      } catch {
        throw new Error("AUTH_LOOKUP_FAILED");
      }
      if (typeof data !== "object" || data === null || !("users" in data) || !Array.isArray(data.users)) {
        throw new Error("AUTH_LOOKUP_FAILED");
      }
      for (const user of data.users as unknown[]) {
        if (typeof user !== "object" || user === null) throw new Error("AUTH_LOOKUP_FAILED");
        const candidate = user as { readonly email?: unknown; readonly id?: unknown };
        if (candidate.email === null || candidate.email === undefined) continue;
        if (typeof candidate.email !== "string") throw new Error("AUTH_LOOKUP_FAILED");
        if (candidate.email.toLowerCase() !== targetEmail) continue;
        if (typeof candidate.id !== "string" || !uuid.test(candidate.id)) {
          throw new Error("AUTH_LOOKUP_FAILED");
        }
        return Object.freeze({ id: candidate.id });
      }
      if (data.users.length < 1000) return undefined;
    }
    throw new Error("AUTH_LOOKUP_FAILED");
  }

  public async inviteUser(email: string): Promise<Readonly<{ id: string }>> {
    const password = this.temporaryPassword();
    if (
      typeof password !== "string" ||
      password.trim().length < MIN_TEMPORARY_PASSWORD_LENGTH
    ) {
      throw new Error("AUTH_PASSWORD_REQUIRED");
    }
    const response = await this.call("/admin/users", "POST", {
      email,
      password,
      email_confirm: true,
      user_metadata: { must_change_password: true },
    });
    if (!response.ok) {
      if (response.status === 409 || response.status === 422) {
        const existing = await this.findUserByEmail(email);
        if (existing !== undefined) return existing;
      }
      throw new Error("AUTH_INVITE_FAILED");
    }
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      throw new Error("AUTH_INVITE_FAILED");
    }
    if (typeof data !== "object" || data === null || !("id" in data) || typeof data.id !== "string" || !uuid.test(data.id)) {
      throw new Error("AUTH_INVITE_FAILED");
    }
    return Object.freeze({ id: data.id });
  }

  public async deleteUser(id: string): Promise<void> {
    if (!uuid.test(id)) throw new Error("AUTH_DELETE_FAILED");
    const response = await this.call(`/admin/users/${id}`, "DELETE");
    if (!response.ok) throw new Error("AUTH_DELETE_FAILED");
  }
}
