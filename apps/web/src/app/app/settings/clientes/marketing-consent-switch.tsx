"use client";

import { useState, type ReactNode } from "react";

import { SettingSwitch, type SettingResult } from "../../../../components/setting-switch";
import { captureDeviceId } from "../../../../lib/capture-workspace";
import { marketingConsentSettingMessage, type MarketingConsentSettingResult } from "../../../../lib/marketing-consent-setting";
import { readMarketingConsentSettingAction, setMarketingConsentSettingAction } from "./actions";

function toSetting(result: MarketingConsentSettingResult, operation: "read" | "set"): SettingResult {
  return result.ok ? { ok: true, checked: result.enabled } : { ok: false, message: marketingConsentSettingMessage(result.error, operation) };
}

export function MarketingConsentSwitch({ restaurantId, branchId }: { readonly restaurantId: string; readonly branchId: string }): ReactNode {
  const [deviceId] = useState(() => captureDeviceId(typeof window === "undefined" ? undefined : window.localStorage,
    () => crypto.randomUUID()));
  const scope = { restaurantId, branchId };
  return <SettingSwitch label="Consentimiento de marketing"
    description={(checked) => `${checked === null ? "" : checked ? "Activado: la ficha del cliente muestra el panel de consentimiento. " : "Desactivado: la ficha del cliente oculta el panel de consentimiento. "}Vale para todo el restaurante (todas sus sucursales). Apagarlo oculta el panel sin borrar lo registrado.`}
    load={async () => toSetting(await readMarketingConsentSettingAction({ schemaVersion: 1, scope }), "read")}
    save={async (enabled, attempt) => toSetting(await setMarketingConsentSettingAction(
      { schemaVersion: 1, scope, enabled, deviceId, ...attempt }), "set")} />;
}
