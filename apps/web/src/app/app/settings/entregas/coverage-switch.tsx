"use client";

import { useState, type ReactNode } from "react";

import { SettingSwitch, type SettingResult } from "../../../../components/setting-switch";
import { captureDeviceId } from "../../../../lib/capture-workspace";
import { deliveryZonesAction, type DeliveryActionResult } from "../../delivery-zones/actions";

function toSetting(result: DeliveryActionResult, failure: string): SettingResult {
  if (result.ok && "enabled" in result.value) return { ok: true, checked: result.value.enabled };
  return { ok: false, message: !result.ok && result.error === "denied" ? "Tu sesión o rol ya no permite esta configuración." : failure };
}

export function CoverageSwitch({ restaurantId, branchId }: { readonly restaurantId: string; readonly branchId: string }): ReactNode {
  const [deviceId] = useState(() => captureDeviceId(typeof window === "undefined" ? undefined : window.localStorage,
    () => crypto.randomUUID()));
  const scope = { restaurantId, branchId };
  return <SettingSwitch label="Establecer zonas de cobertura"
    description={(checked) => checked === null ? "Define si la dirección de entrega debe estar dentro de una zona."
      : checked ? "Activado: para aceptar una dirección de entrega debe estar dentro de una zona de cobertura configurada."
        : "Desactivado: no se valida cobertura al elegir una dirección y el envío se cobra en $0.00. Las zonas guardadas no se toman en cuenta."}
    load={async () => toSetting(await deliveryZonesAction("coverage-setting/read", { schemaVersion: 1, scope }),
      "No se pudo leer si la cobertura por zonas está activa.")}
    save={async (enabled, attempt) => toSetting(await deliveryZonesAction("coverage-setting/set",
      { schemaVersion: 1, scope, enabled, deviceId, ...attempt }), "No se pudo confirmar el cambio de cobertura.")} />;
}
