/** Server-only client of the restaurant-wide «Consentimiento de marketing» switch. */
import {
  parseMarketingConsentSettingV1,
  parseReadMarketingConsentSettingQueryV1,
  parseSetMarketingConsentSettingCommandV1,
  parseSetMarketingConsentSettingResultV1,
  type MarketingConsentSettingScopeV1,
} from "@super-restaurant/shared-types";

export type MarketingConsentSettingFailure = "conflict" | "denied" | "invalid" | "unavailable";

export type MarketingConsentSettingResult =
  | Readonly<{ readonly ok: true; readonly enabled: boolean }>
  | Readonly<{ readonly ok: false; readonly error: MarketingConsentSettingFailure }>;

const failed = (error: MarketingConsentSettingFailure): MarketingConsentSettingResult => ({ error, ok: false });

function failure(status: number): MarketingConsentSettingFailure {
  if (status === 400) return "invalid";
  if (status === 401 || status === 403) return "denied";
  if (status === 409) return "conflict";
  return "unavailable";
}

export function marketingConsentSettingMessage(error: MarketingConsentSettingFailure, operation: "read" | "set"): string {
  if (error === "denied") return "Tu sesión o rol ya no permite esta configuración.";
  if (error === "conflict") return "El cambio no se aplicó porque entró en conflicto con otro. Recarga la página y revisa el valor.";
  return operation === "read" ? "No se pudo leer si el consentimiento de marketing está activo." : "No se pudo confirmar el cambio del consentimiento de marketing.";
}

/** Returns the parsed body of a 200, or why it cannot be used. */
async function post(token: string, baseUrl: string, operation: "read" | "set", body: unknown): Promise<
  Readonly<{ ok: true; body: unknown }> | Readonly<{ ok: false; error: MarketingConsentSettingFailure }>> {
  try {
    const response = await fetch(`${baseUrl}/api/v1/customers/consent-setting/${operation}`, {
      body: JSON.stringify(body),
      cache: "no-store",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      method: "POST",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return { error: failure(response.status), ok: false };
    return { body: await response.json(), ok: true };
  } catch {
    return { error: "unavailable", ok: false };
  }
}

function sameScope(left: MarketingConsentSettingScopeV1, right: MarketingConsentSettingScopeV1): boolean {
  return left.restaurantId === right.restaurantId && left.branchId === right.branchId;
}

export async function readMarketingConsentSetting(token: string, baseUrl: string, scope: unknown): Promise<MarketingConsentSettingResult> {
  const query = parseReadMarketingConsentSettingQueryV1({ schemaVersion: 1, scope });
  if (query === undefined) return failed("invalid");
  const reply = await post(token, baseUrl, "read", query);
  if (!reply.ok) return failed(reply.error);
  const value = parseMarketingConsentSettingV1(reply.body);
  return value !== undefined && sameScope(value.scope, query.scope) ? { enabled: value.enabled, ok: true } : failed("unavailable");
}

/** A replay answers with what that command did then, so the current value is read again. */
export async function setMarketingConsentSetting(token: string, baseUrl: string, input: unknown): Promise<MarketingConsentSettingResult> {
  const command = parseSetMarketingConsentSettingCommandV1(input);
  if (command === undefined) return failed("invalid");
  const reply = await post(token, baseUrl, "set", command);
  if (!reply.ok) return failed(reply.error);
  const value = parseSetMarketingConsentSettingResultV1(reply.body);
  if (value === undefined || !sameScope(value.scope, command.scope)) return failed("unavailable");
  if (value.replayed) return readMarketingConsentSetting(token, baseUrl, command.scope);
  return value.enabled === command.enabled ? { enabled: value.enabled, ok: true } : failed("unavailable");
}
