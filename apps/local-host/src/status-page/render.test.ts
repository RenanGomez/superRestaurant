import assert from "node:assert/strict";
import test from "node:test";

import type { ServiceStatus } from "../processes.js";
import {
  DEFAULT_QR_PLACEHOLDER_SVG,
  QR_READY_ICON_SVG,
  computeOverallStatus,
  formatBytesEs,
  mapServiceToDisplayItem,
  renderStatusPage,
  resolveQrIconSvg,
  sanitizeApkUrl,
} from "./render.js";
import type { PairingQrIconId, StatusSnapshot } from "./types.js";

function makeSnapshot(overrides: Partial<StatusSnapshot> = {}): StatusSnapshot {
  const services = overrides.services ?? [
    mapServiceToDisplayItem({ name: "postgres", state: "healthy", pid: 1001, restarts: 0 }),
    mapServiceToDisplayItem({ name: "api", state: "healthy", pid: 1002, restarts: 0 }),
    mapServiceToDisplayItem({ name: "kds", state: "healthy", pid: 1003, restarts: 0 }),
  ];
  const overall = computeOverallStatus(services);
  return {
    services,
    overallLight: overrides.overallLight ?? overall.light,
    overallText: overrides.overallText ?? overall.text,
    backup: overrides.backup !== undefined
      ? overrides.backup
      : { lastBackupAt: new Date("2026-12-01T18:30:00Z"), ok: true },
    disk: overrides.disk !== undefined
      ? overrides.disk
      : { freeBytes: 42.5 * 1024 ** 3, totalBytes: 100 * 1024 ** 3 },
    pairing: overrides.pairing !== undefined
      ? overrides.pairing
      : {
          label: "Sucursal Centro",
          apkUrl: "/descargas/super-restaurant.apk",
          apkLabel: "Descargar aplicación para Android",
        },
    checkedAt: overrides.checkedAt ?? new Date("2026-12-02T12:00:00Z"),
    ...(overrides.notice === undefined ? {} : { notice: overrides.notice }),
    ...(overrides.dataWarning === undefined ? {} : { dataWarning: overrides.dataWarning }),
  };
}

test("renderStatusPage renders Spanish UI without technical jargon, popups, or secrets", () => {
  const html = renderStatusPage({
    snapshot: makeSnapshot(),
    csrfToken: "csrf-token-ejemplo-123",
  });

  assert.match(html, /<html lang="es">/u);
  assert.match(html, /Estado del equipo del restaurante/u);
  assert.match(html, /Todo funciona correctamente/u);
  assert.match(html, /Base de datos del restaurante/u);
  assert.match(html, /Pedidos y cobros/u);
  assert.match(html, /Pantalla de cocina/u);
  assert.match(html, /Último respaldo/u);
  assert.match(html, /Espacio en disco/u);
  assert.match(html, /42,5 GB libres/u);
  assert.match(html, /Conectar tablets y celulares/u);
  assert.match(html, /Descargar aplicación para Android/u);
  assert.match(html, /href="\/descargas\/super-restaurant\.apk"/u);
  assert.match(html, /Reiniciar servicios/u);
  assert.match(html, /action="\/estado\/reiniciar"/u);
  assert.match(html, /name="csrfToken" value="csrf-token-ejemplo-123"/u);

  // Responsive & accessible touch targets (>= 44px) and reduced motion
  assert.match(html, /width=device-width, initial-scale=1/u);
  assert.match(html, /min-height:\s*44px/u);
  assert.match(html, /min-width:\s*44px/u);
  assert.match(html, /prefers-reduced-motion:\s*reduce/u);

  // Never use browser popups or inline script tags
  assert.doesNotMatch(html, /\b(alert|confirm|prompt)\s*\(/u);
  assert.doesNotMatch(html, /<script\b/iu);

  // Never leak raw service names or PIDs
  assert.doesNotMatch(html, /\bpostgres\b/u);
  assert.doesNotMatch(html, /\bgotrue\b/u);
  assert.doesNotMatch(html, /\bcaddy\b/u);
  assert.doesNotMatch(html, /\bcloudflared\b/u);
  assert.doesNotMatch(html, /\b1001\b/u);
});

test("mapServiceToDisplayItem maps traffic lights and honors failing HealthProbe", () => {
  const cases: ReadonlyArray<{
    readonly status: ServiceStatus;
    readonly probe?: boolean;
    readonly expectedLight: "verde" | "amarillo" | "rojo";
    readonly expectedText: string;
  }> = [
    {
      status: { name: "web", state: "healthy", pid: 1, restarts: 0 },
      expectedLight: "verde",
      expectedText: "En marcha",
    },
    {
      status: { name: "web", state: "healthy", pid: 1, restarts: 0 },
      probe: false,
      expectedLight: "rojo",
      expectedText: "Sin respuesta",
    },
    {
      status: { name: "api", state: "starting", pid: 2, restarts: 0 },
      expectedLight: "amarillo",
      expectedText: "Iniciando",
    },
    {
      status: { name: "api", state: "restarting", pid: 2, restarts: 1 },
      expectedLight: "amarillo",
      expectedText: "Reiniciando",
    },
    {
      status: { name: "gotrue", state: "pending", pid: undefined, restarts: 0 },
      expectedLight: "amarillo",
      expectedText: "En espera",
    },
    {
      status: { name: "caddy", state: "stopped", pid: undefined, restarts: 0 },
      expectedLight: "rojo",
      expectedText: "Detenido",
    },
    {
      status: { name: "cloudflared", state: "failed", pid: undefined, restarts: 5 },
      expectedLight: "rojo",
      expectedText: "Con problemas",
    },
  ];

  for (const entry of cases) {
    const item = mapServiceToDisplayItem(entry.status, entry.probe);
    assert.equal(item.light, entry.expectedLight);
    assert.equal(item.stateText, entry.expectedText);
  }
});

test("renderStatusPage uses fixed internal QR SVG icons and never injects external HTML", () => {
  assert.equal(resolveQrIconSvg(undefined), DEFAULT_QR_PLACEHOLDER_SVG);
  assert.equal(resolveQrIconSvg("placeholder"), DEFAULT_QR_PLACEHOLDER_SVG);
  assert.equal(resolveQrIconSvg("ready"), QR_READY_ICON_SVG);
  assert.equal(resolveQrIconSvg("toString"), DEFAULT_QR_PLACEHOLDER_SVG);
  assert.equal(resolveQrIconSvg("__proto__"), DEFAULT_QR_PLACEHOLDER_SVG);

  const injectedSvgPayload = "<svg></svg><p>inyectado</p><svg></svg>";
  assert.equal(resolveQrIconSvg(injectedSvgPayload), DEFAULT_QR_PLACEHOLDER_SVG);

  const htmlWithReady = renderStatusPage({
    snapshot: makeSnapshot({ pairing: { qrIconId: "ready" } }),
    csrfToken: "tok",
  });
  assert.ok(htmlWithReady.includes(QR_READY_ICON_SVG));

  const htmlWithInjected = renderStatusPage({
    snapshot: makeSnapshot({
      pairing: { qrIconId: injectedSvgPayload as unknown as PairingQrIconId },
    }),
    csrfToken: "tok",
  });
  assert.ok(htmlWithInjected.includes(DEFAULT_QR_PLACEHOLDER_SVG));
  assert.doesNotMatch(htmlWithInjected, /<p>inyectado<\/p>/u);
});

test("sanitizeApkUrl rejects javascript: and protocol-relative URLs", () => {
  assert.equal(sanitizeApkUrl("/descargas/app.apk"), "/descargas/app.apk");
  assert.equal(sanitizeApkUrl("https://ejemplo.local/app.apk"), "https://ejemplo.local/app.apk");
  assert.equal(sanitizeApkUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeApkUrl("//evil.example/app.apk"), null);
  assert.equal(sanitizeApkUrl("data:text/html,hi"), null);
  assert.equal(sanitizeApkUrl(""), null);
});

test("renderStatusPage escapes HTML in pairing label and handles missing backup/disk gracefully", () => {
  const html = renderStatusPage({
    snapshot: makeSnapshot({
      backup: null,
      disk: null,
      pairing: { label: '<script>x</script>"Sucursal"', apkUrl: "javascript:void(0)" },
      notice: "reinicio-ok",
    }),
    csrfToken: 'tok"quote',
  });

  assert.match(html, /&lt;script&gt;x&lt;\/script&gt;&quot;Sucursal&quot;/u);
  assert.match(html, /Sin respaldos registrados/u);
  assert.match(html, /No disponible/u);
  assert.match(html, /Se solicitó el reinicio de los servicios/u);
  assert.doesNotMatch(html, /javascript:/iu);
  assert.equal(formatBytesEs(512 * 1024 * 1024), "512 MB");
});
