import type { SystemOnboardingAuthPort } from "../system-onboarding.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/** The caller supplies the temporary password through a secure, request-scoped channel. */
export class LocalOnboardingAuth implements SystemOnboardingAuthPort {
  private readonly baseUrl: string;
  public constructor(url: string, private readonly adminToken: string, private readonly temporaryPassword: () => string, private readonly request: typeof fetch = fetch) {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) || parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname !== "/" && parsed.pathname !== "")) throw new Error("AUTH_INVALID_LOCAL_URL");
    if (!adminToken) throw new Error("AUTH_NOT_CONFIGURED");
    this.baseUrl = parsed.origin;
  }
  private async call(path: string, method: string, body?: unknown): Promise<Response> {
    try {
      return await this.request(`${this.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${this.adminToken}`, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    } catch { throw new Error("AUTH_REQUEST_FAILED"); }
  }
  public async findUserByEmail(email: string): Promise<Readonly<{ id: string }> | undefined> {
    for (let page = 1; page <= 10000; page += 1) {
      const response = await this.call(`/admin/users?page=${page}&per_page=1000`, "GET");
      if (!response.ok) throw new Error("AUTH_LOOKUP_FAILED");
      let data: unknown; try { data = await response.json(); } catch { throw new Error("AUTH_LOOKUP_FAILED"); }
      if (typeof data !== "object" || data === null || !("users" in data) || !Array.isArray(data.users)) throw new Error("AUTH_LOOKUP_FAILED");
      for (const user of data.users as unknown[]) {
        if (typeof user !== "object" || user === null || !("email" in user) || !("id" in user) || typeof user.email !== "string" || typeof user.id !== "string" || !uuid.test(user.id)) throw new Error("AUTH_LOOKUP_FAILED");
        if (user.email.toLowerCase() === email.toLowerCase()) return Object.freeze({ id: user.id });
      }
      if (data.users.length < 1000) return undefined;
    }
    throw new Error("AUTH_LOOKUP_FAILED");
  }
  public async inviteUser(email: string): Promise<Readonly<{ id: string }>> {
    const password = this.temporaryPassword();
    if (!password) throw new Error("AUTH_PASSWORD_REQUIRED");
    const response = await this.call("/admin/users", "POST", { email, password, email_confirm: true, user_metadata: { must_change_password: true } });
    if (!response.ok) throw new Error("AUTH_INVITE_FAILED");
    let data: unknown; try { data = await response.json(); } catch { throw new Error("AUTH_INVITE_FAILED"); }
    if (typeof data !== "object" || data === null || !("id" in data) || typeof data.id !== "string" || !uuid.test(data.id)) throw new Error("AUTH_INVITE_FAILED");
    return Object.freeze({ id: data.id });
  }
  public async deleteUser(id: string): Promise<void> {
    if (!uuid.test(id)) throw new Error("AUTH_DELETE_FAILED");
    const response = await this.call(`/admin/users/${id}`, "DELETE");
    if (!response.ok) throw new Error("AUTH_DELETE_FAILED");
  }
}
