import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const DEFAULT_PATH = "../../.harness/state/tmp/local-stack/stack.json";

export interface StackCredential {
  readonly email: string;
  readonly name: string;
  readonly password: string;
}

export interface StackState {
  readonly actorIds?: Readonly<Record<string, string>>;
  readonly authUrl: string;
  readonly branchId: string;
  readonly credentials: readonly StackCredential[];
  readonly restaurantId: string;
  readonly tokens: Readonly<Record<string, string>>;
  readonly webUrl: string;
}

/**
 * Estado del stack local que escribe `tools/agentic/local-stack/start.mjs` (0600). Sólo lo usan
 * specs que necesitan datos que no viajan en la sesión guardada, como el id del repartidor o el
 * token con el que se siembra la orden del KDS.
 */
export function readStackState(): StackState | undefined {
  const path = resolve(process.env.E2E_STACK_STATE ?? DEFAULT_PATH);
  if (!existsSync(path)) return undefined;
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as {
      readonly authUrl?: unknown;
      readonly credentials?: unknown;
      readonly fixtures?: { readonly actorIds?: unknown; readonly branchId?: unknown; readonly restaurantId?: unknown };
      readonly tokens?: unknown;
      readonly webUrl?: unknown;
    };
    const authUrl = typeof raw.authUrl === "string" ? raw.authUrl : undefined;
    const branchId = typeof raw.fixtures?.branchId === "string" ? raw.fixtures.branchId : undefined;
    const restaurantId = typeof raw.fixtures?.restaurantId === "string" ? raw.fixtures.restaurantId : undefined;
    if (authUrl === undefined || branchId === undefined || restaurantId === undefined) return undefined;
    const credentials: StackCredential[] = [];
    if (Array.isArray(raw.credentials)) {
      for (const entry of raw.credentials) {
        if (typeof entry !== "object" || entry === null) continue;
        const name = (entry as { name?: unknown }).name;
        const email = (entry as { email?: unknown }).email;
        const password = (entry as { password?: unknown }).password;
        if (typeof name === "string" && typeof email === "string" && typeof password === "string") {
          credentials.push({ email, name, password });
        }
      }
    }
    const tokens: Record<string, string> = {};
    if (typeof raw.tokens === "object" && raw.tokens !== null) {
      for (const [name, value] of Object.entries(raw.tokens)) {
        if (typeof value === "string") tokens[name] = value;
      }
    }
    const actorIds: Record<string, string> = {};
    if (typeof raw.fixtures?.actorIds === "object" && raw.fixtures.actorIds !== null) {
      for (const [name, value] of Object.entries(raw.fixtures.actorIds)) {
        if (typeof value === "string") actorIds[name] = value;
      }
    }
    return {
      actorIds, authUrl, branchId, credentials, restaurantId, tokens,
      webUrl: typeof raw.webUrl === "string" ? raw.webUrl : "http://localhost:8082",
    };
  } catch {
    return undefined;
  }
}
