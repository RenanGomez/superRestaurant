export interface KdsConfig {
  readonly apiBaseUrl: string;
  readonly supabasePublishableKey: string;
  readonly supabaseUrl: string;
}

export interface LoadKdsConfigOptions {
  readonly configUrl?: string;
  readonly fetchImpl?: typeof fetch;
}

export const KDS_CONFIGURATION_USER_MESSAGE =
  "Falta la configuración de conexión de la pantalla de cocina. Revisa la configuración del dispositivo o pide ayuda al encargado.";

const RUNTIME_CONFIG_TIMEOUT_MS = 3_000;

export class KdsConfigurationError extends Error {
  public readonly code = "KDS_CONFIGURATION_INVALID";
  public readonly userMessage: string;

  public constructor(userMessage = KDS_CONFIGURATION_USER_MESSAGE) {
    super(`KDS_CONFIGURATION_INVALID: ${userMessage}`);
    this.name = "KdsConfigurationError";
    this.userMessage = userMessage;
  }
}

export function readKdsConfig(environment: Readonly<Record<string, string | undefined>>): KdsConfig {
  return validateKdsConfig({
    apiBaseUrl: environment.VITE_API_BASE_URL,
    supabasePublishableKey: environment.VITE_SUPABASE_PUBLISHABLE_KEY,
    supabaseUrl: environment.VITE_SUPABASE_URL,
  });
}

export async function loadKdsConfig(
  environment: Readonly<Record<string, string | undefined>>,
  options: LoadKdsConfigOptions = {},
): Promise<KdsConfig> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const configUrl = options.configUrl ?? "/config.json";

  if (typeof fetchImpl === "function") {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      controller.abort();
    }, RUNTIME_CONFIG_TIMEOUT_MS);

    try {
      const response = await fetchImpl(configUrl, {
        cache: "no-store",
        headers: { accept: "application/json" },
        signal: controller.signal,
      });
      if (response.ok) {
        const payload: unknown = await response.json();
        const runtimeConfig = parseRuntimeKdsConfig(payload);
        if (runtimeConfig !== undefined) {
          return runtimeConfig;
        }
      }
    } catch {
      // Si /config.json falta, tarda demasiado, no responde o es inválido, se usa VITE_* de compilación.
    } finally {
      clearTimeout(timeoutId);
    }
  }

  return readKdsConfig(environment);
}

function parseRuntimeKdsConfig(payload: unknown): KdsConfig | undefined {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return undefined;
  }

  const record = payload as Readonly<Record<string, unknown>>;
  const apiBaseUrl = readStringField(record, "apiBaseUrl", "VITE_API_BASE_URL");
  const supabaseUrl = readStringField(record, "supabaseUrl", "VITE_SUPABASE_URL");
  const supabasePublishableKey = readStringField(record, "supabasePublishableKey", "VITE_SUPABASE_PUBLISHABLE_KEY");

  try {
    return validateKdsConfig({ apiBaseUrl, supabasePublishableKey, supabaseUrl });
  } catch {
    return undefined;
  }
}

function readStringField(
  record: Readonly<Record<string, unknown>>,
  primaryKey: string,
  fallbackKey: string,
): string | undefined {
  const value = record[primaryKey] ?? record[fallbackKey];
  return typeof value === "string" ? value : undefined;
}

function validateKdsConfig(raw: {
  readonly apiBaseUrl: string | undefined;
  readonly supabasePublishableKey: string | undefined;
  readonly supabaseUrl: string | undefined;
}): KdsConfig {
  const supabaseUrl = strictHttps(raw.supabaseUrl);
  const apiBaseUrl = apiOrigin(raw.apiBaseUrl);
  const supabasePublishableKey = bounded(raw.supabasePublishableKey, 2_048);
  if (
    supabasePublishableKey === undefined
    || !supabasePublishableKey.startsWith("sb_publishable_")
    || supabasePublishableKey.length <= "sb_publishable_".length
  ) {
    throw new KdsConfigurationError();
  }
  return Object.freeze({ apiBaseUrl, supabasePublishableKey, supabaseUrl });
}

function strictHttps(value: string | undefined): string {
  const parsed = parseUrl(value);
  if (parsed.protocol !== "https:" || !isRootOrigin(parsed)) {
    throw new KdsConfigurationError();
  }
  return parsed.origin;
}

function apiOrigin(value: string | undefined): string {
  const parsed = parseUrl(value);
  const localhost = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
  if ((parsed.protocol !== "https:" && !(localhost && parsed.protocol === "http:")) || !isRootOrigin(parsed)) {
    throw new KdsConfigurationError();
  }
  return parsed.origin;
}

function isRootOrigin(parsed: URL): boolean {
  return parsed.hostname !== ""
    && !parsed.hostname.includes("*")
    && parsed.username === ""
    && parsed.password === ""
    && parsed.pathname === "/"
    && parsed.search === ""
    && parsed.hash === "";
}

function parseUrl(value: string | undefined): URL {
  const boundedValue = bounded(value, 2_048);
  if (boundedValue === undefined) throw new KdsConfigurationError();
  try { return new URL(boundedValue); } catch { throw new KdsConfigurationError(); }
}

function bounded(value: string | undefined, maximum: number): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length <= maximum && value === value.trim()
    ? value : undefined;
}
