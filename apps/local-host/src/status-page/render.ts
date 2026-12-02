import type { ServiceState, ServiceStatus } from "../processes.js";
import type {
  BackupStatus,
  DiskSpaceStatus,
  NoticeKind,
  PairingQrIconId,
  RenderStatusPageOptions,
  ServiceDisplayItem,
  StatusSnapshot,
  TrafficLight,
} from "./types.js";

const SERVICE_LABELS: Readonly<Record<string, string>> = {
  postgres: "Base de datos del restaurante",
  gotrue: "Acceso de usuarios",
  api: "Pedidos y cobros",
  web: "Caja y administración",
  kds: "Pantalla de cocina",
  caddy: "Conexión local segura",
  cloudflared: "Conexión a internet",
};

const LOW_DISK_FREE_RATIO = 0.15;

export const DEFAULT_QR_PLACEHOLDER_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" width="160" height="160" role="img" aria-label="Código QR de emparejamiento pendiente">',
  '<rect width="160" height="160" rx="12" fill="#f8fafc" stroke="#cbd5e1" stroke-width="2"/>',
  '<rect x="18" y="18" width="38" height="38" rx="4" fill="none" stroke="#334155" stroke-width="6"/>',
  '<rect x="29" y="29" width="16" height="16" rx="2" fill="#334155"/>',
  '<rect x="104" y="18" width="38" height="38" rx="4" fill="none" stroke="#334155" stroke-width="6"/>',
  '<rect x="115" y="29" width="16" height="16" rx="2" fill="#334155"/>',
  '<rect x="18" y="104" width="38" height="38" rx="4" fill="none" stroke="#334155" stroke-width="6"/>',
  '<rect x="29" y="115" width="16" height="16" rx="2" fill="#334155"/>',
  '<rect x="72" y="72" width="16" height="16" rx="2" fill="#64748b"/>',
  '<rect x="96" y="72" width="12" height="12" rx="2" fill="#94a3b8"/>',
  '<rect x="72" y="96" width="12" height="12" rx="2" fill="#94a3b8"/>',
  '<rect x="104" y="104" width="36" height="36" rx="4" fill="#e2e8f0" stroke="#94a3b8" stroke-width="2"/>',
  "</svg>",
].join("");

export const QR_READY_ICON_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" width="160" height="160" role="img" aria-label="Código QR de emparejamiento listo">',
  '<rect width="160" height="160" rx="12" fill="#ffffff" stroke="#0f172a" stroke-width="2"/>',
  '<rect x="18" y="18" width="38" height="38" rx="4" fill="none" stroke="#0f172a" stroke-width="6"/>',
  '<rect x="29" y="29" width="16" height="16" rx="2" fill="#0f172a"/>',
  '<rect x="104" y="18" width="38" height="38" rx="4" fill="none" stroke="#0f172a" stroke-width="6"/>',
  '<rect x="115" y="29" width="16" height="16" rx="2" fill="#0f172a"/>',
  '<rect x="18" y="104" width="38" height="38" rx="4" fill="none" stroke="#0f172a" stroke-width="6"/>',
  '<rect x="29" y="115" width="16" height="16" rx="2" fill="#0f172a"/>',
  '<rect x="70" y="70" width="20" height="20" rx="2" fill="#0f172a"/>',
  '<rect x="102" y="70" width="14" height="14" rx="2" fill="#0f172a"/>',
  '<rect x="70" y="102" width="14" height="14" rx="2" fill="#0f172a"/>',
  '<rect x="104" y="104" width="36" height="36" rx="4" fill="#16a34a" stroke="#14532d" stroke-width="2"/>',
  "</svg>",
].join("");

const INTERNAL_QR_ICONS: Readonly<Record<PairingQrIconId, string>> = {
  placeholder: DEFAULT_QR_PLACEHOLDER_SVG,
  ready: QR_READY_ICON_SVG,
};

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Resolves a fixed internal SVG icon by identifier without ever accepting raw
 * HTML or SVG markup from external integrations.
 */
export function resolveQrIconSvg(iconId: string | undefined): string {
  if (iconId === undefined) return DEFAULT_QR_PLACEHOLDER_SVG;
  if (Object.prototype.hasOwnProperty.call(INTERNAL_QR_ICONS, iconId)) {
    return INTERNAL_QR_ICONS[iconId as PairingQrIconId];
  }
  return DEFAULT_QR_PLACEHOLDER_SVG;
}

/**
 * Allows only relative paths starting with `/` (not `//`) or `http:`/`https:` URLs.
 */
export function sanitizeApkUrl(rawUrl: string | undefined): string | null {
  if (rawUrl === undefined) return null;
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function mapStateToLight(state: ServiceState, probeHealthy?: boolean): {
  readonly light: TrafficLight;
  readonly stateText: string;
} {
  if (state === "healthy") {
    if (probeHealthy === false) {
      return { light: "rojo", stateText: "Sin respuesta" };
    }
    return { light: "verde", stateText: "En marcha" };
  }
  switch (state) {
    case "starting":
      return { light: "amarillo", stateText: "Iniciando" };
    case "restarting":
      return { light: "amarillo", stateText: "Reiniciando" };
    case "pending":
      return { light: "amarillo", stateText: "En espera" };
    case "stopped":
      return { light: "rojo", stateText: "Detenido" };
    case "failed":
      return { light: "rojo", stateText: "Con problemas" };
  }
}

export function mapServiceToDisplayItem(
  service: ServiceStatus,
  probeHealthy?: boolean,
): ServiceDisplayItem {
  const label = SERVICE_LABELS[service.name] ?? "Servicio adicional";
  const mapped = mapStateToLight(service.state, probeHealthy);
  return {
    label,
    light: mapped.light,
    stateText: mapped.stateText,
  };
}

export function computeOverallStatus(services: readonly ServiceDisplayItem[]): {
  readonly light: TrafficLight;
  readonly text: string;
} {
  if (services.length === 0) {
    return { light: "amarillo", text: "Sin servicios registrados todavía" };
  }
  if (services.some((item) => item.light === "rojo")) {
    return { light: "rojo", text: "Hay servicios que requieren atención" };
  }
  if (services.some((item) => item.light === "amarillo")) {
    return { light: "amarillo", text: "Algunos servicios se están preparando" };
  }
  return { light: "verde", text: "Todo funciona correctamente" };
}

export function formatBytesEs(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "No disponible";
  const gigabytes = bytes / (1024 * 1024 * 1024);
  if (gigabytes >= 1) {
    return `${gigabytes.toFixed(1).replace(".", ",")} GB`;
  }
  const megabytes = bytes / (1024 * 1024);
  return `${Math.round(megabytes)} MB`;
}

export function formatDateTimeEs(input: Date | string | null): string | null {
  if (input === null) return null;
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat("es-MX", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 16).replace("T", " ");
  }
}

function renderNotice(notice: NoticeKind | undefined): string {
  if (notice === undefined) return "";
  switch (notice) {
    case "reinicio-ok":
      return '<div class="notice notice-verde" role="status">Se solicitó el reinicio de los servicios. Espera unos segundos y actualiza esta página.</div>';
    case "reinicio-en-curso":
      return '<div class="notice notice-amarillo" role="status">Ya hay un reinicio en curso. Espera unos segundos antes de volver a intentarlo.</div>';
    case "reinicio-error":
      return '<div class="notice notice-rojo" role="alert">No se pudieron reiniciar los servicios en este momento. Intenta nuevamente en unos segundos.</div>';
    case "solicitud-invalida":
      return '<div class="notice notice-rojo" role="alert">La solicitud de reinicio expiró o no es válida. Actualiza la página e intenta de nuevo.</div>';
  }
}

function renderBackupSection(backup: BackupStatus | null): string {
  if (backup === null) {
    return [
      '<div class="metric-card">',
      '<div class="metric-header">',
      "<h3>Último respaldo</h3>",
      '<span class="pill pill-amarillo"><span class="dot dot-amarillo" aria-hidden="true"></span>Sin datos</span>',
      "</div>",
      '<p class="metric-value">Sin respaldos registrados</p>',
      '<p class="metric-hint">Cuando se realice una copia de seguridad aparecerá aquí.</p>',
      "</div>",
    ].join("");
  }

  const formattedDate = formatDateTimeEs(backup.lastBackupAt);
  const light: TrafficLight = backup.ok && formattedDate !== null ? "verde" : "rojo";
  const badgeText = backup.ok
    ? formattedDate !== null
      ? "Al día"
      : "Pendiente"
    : "Con error";
  const valueText = formattedDate ?? "Aún no se ha completado";
  const hintText = backup.ok
    ? "Tus ventas y configuraciones tienen copia reciente."
    : "El último intento de respaldo falló. Conviene revisarlo.";

  return [
    '<div class="metric-card">',
    '<div class="metric-header">',
    "<h3>Último respaldo</h3>",
    `<span class="pill pill-${light}"><span class="dot dot-${light}" aria-hidden="true"></span>${escapeHtml(badgeText)}</span>`,
    "</div>",
    `<p class="metric-value">${escapeHtml(valueText)}</p>`,
    `<p class="metric-hint">${escapeHtml(hintText)}</p>`,
    "</div>",
  ].join("");
}

function renderDiskSection(disk: DiskSpaceStatus | null): string {
  if (
    disk === null ||
    !Number.isFinite(disk.freeBytes) ||
    !Number.isFinite(disk.totalBytes) ||
    disk.totalBytes <= 0 ||
    disk.freeBytes < 0
  ) {
    return [
      '<div class="metric-card">',
      '<div class="metric-header">',
      "<h3>Espacio en disco</h3>",
      '<span class="pill pill-amarillo"><span class="dot dot-amarillo" aria-hidden="true"></span>No disponible</span>',
      "</div>",
      '<p class="metric-value">No disponible</p>',
      '<p class="metric-hint">No fue posible leer el espacio libre de este equipo.</p>',
      "</div>",
    ].join("");
  }

  const clampedFree = Math.min(disk.freeBytes, disk.totalBytes);
  const usedBytes = Math.max(0, disk.totalBytes - clampedFree);
  const usedPercent = Math.min(100, Math.max(0, Math.round((usedBytes / disk.totalBytes) * 100)));
  const freeRatio = clampedFree / disk.totalBytes;
  const light: TrafficLight =
    freeRatio < 0.08 ? "rojo" : freeRatio < LOW_DISK_FREE_RATIO ? "amarillo" : "verde";
  const badgeText =
    light === "rojo"
      ? "Espacio crítico"
      : light === "amarillo"
        ? "Poco espacio"
        : "Disponible";

  return [
    '<div class="metric-card">',
    '<div class="metric-header">',
    "<h3>Espacio en disco</h3>",
    `<span class="pill pill-${light}"><span class="dot dot-${light}" aria-hidden="true"></span>${escapeHtml(badgeText)}</span>`,
    "</div>",
    `<p class="metric-value">${escapeHtml(formatBytesEs(clampedFree))} libres</p>`,
    `<div class="progress-track" role="progressbar" aria-label="Espacio utilizado en disco" aria-valuenow="${usedPercent}" aria-valuemin="0" aria-valuemax="100">`,
    `<div class="progress-fill progress-${light}" style="width: ${usedPercent}%"></div>`,
    "</div>",
    `<p class="metric-hint">${usedPercent}% usado de ${escapeHtml(formatBytesEs(disk.totalBytes))} totales.</p>`,
    "</div>",
  ].join("");
}

function renderServiceRow(item: ServiceDisplayItem): string {
  return [
    '<li class="service-row">',
    `<span class="service-name">${escapeHtml(item.label)}</span>`,
    `<span class="pill pill-${item.light}" aria-label="${escapeHtml(`${item.label}: ${item.stateText}`)}">`,
    `<span class="dot dot-${item.light}" aria-hidden="true"></span>`,
    escapeHtml(item.stateText),
    "</span>",
    "</li>",
  ].join("");
}

function renderPairingSection(snapshot: StatusSnapshot): string {
  const qrSvg = resolveQrIconSvg(snapshot.pairing?.qrIconId);
  const label = snapshot.pairing?.label?.trim();
  const apkUrl = sanitizeApkUrl(snapshot.pairing?.apkUrl);
  const apkLabel = snapshot.pairing?.apkLabel?.trim() || "Descargar aplicación para Android";

  const apkBlock =
    apkUrl !== null
      ? `<a class="btn btn-primary" href="${escapeHtml(apkUrl)}">${escapeHtml(apkLabel)}</a>`
      : '<p class="metric-hint">El enlace de descarga para Android estará disponible pronto.</p>';

  const labelBlock =
    label !== undefined && label.length > 0
      ? `<p class="qr-label">${escapeHtml(label)}</p>`
      : "";

  return [
    '<section class="card" aria-labelledby="sec-conectar">',
    '<h2 id="sec-conectar">Conectar tablets y celulares</h2>',
    '<p class="section-desc">Escanea este código con la cámara de una tablet o celular conectado a la red del restaurante.</p>',
    '<div class="pairing-layout">',
    `<div class="qr-box">${qrSvg}</div>`,
    '<div class="pairing-actions">',
    labelBlock,
    apkBlock,
    "</div>",
    "</div>",
    "</section>",
  ].join("");
}

export function renderStatusPage(options: RenderStatusPageOptions): string {
  const { snapshot, csrfToken } = options;
  const updatedText = formatDateTimeEs(snapshot.checkedAt) ?? "";
  const servicesHtml =
    snapshot.services.length > 0
      ? `<ul class="service-list">${snapshot.services.map(renderServiceRow).join("")}</ul>`
      : '<p class="metric-hint">Todavía no hay servicios registrados en este equipo.</p>';

  const warningBanner =
    snapshot.dataWarning === true
      ? '<div class="notice notice-amarillo" role="status">Parte de la información no pudo leerse en este momento.</div>'
      : "";

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Estado del equipo del restaurante</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #f1f5f9;
      --surface: #ffffff;
      --border: #cbd5e1;
      --text: #0f172a;
      --muted: #475569;
      --verde-bg: #dcfce7;
      --verde-fg: #14532d;
      --verde-dot: #16a34a;
      --amarillo-bg: #fef9c3;
      --amarillo-fg: #713f12;
      --amarillo-dot: #ca8a04;
      --rojo-bg: #fee2e2;
      --rojo-fg: #7f1d1d;
      --rojo-dot: #dc2626;
      --primary: #1d4ed8;
      --primary-hover: #1e40af;
      --danger: #b91c1c;
      --danger-hover: #991b1b;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    .page {
      max-width: 960px;
      margin: 0 auto;
      padding: 16px;
    }
    .header {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 16px;
      margin-bottom: 16px;
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      align-items: center;
      justify-content: space-between;
    }
    .header h1 {
      margin: 0;
      font-size: 1.35rem;
      line-height: 1.25;
    }
    .updated {
      margin: 4px 0 0;
      color: var(--muted);
      font-size: 0.9rem;
    }
    .banner {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 12px 14px;
      border-radius: 12px;
      font-weight: 600;
      margin-bottom: 16px;
    }
    .banner-verde { background: var(--verde-bg); color: var(--verde-fg); }
    .banner-amarillo { background: var(--amarillo-bg); color: var(--amarillo-fg); }
    .banner-rojo { background: var(--rojo-bg); color: var(--rojo-fg); }
    .notice {
      padding: 12px 14px;
      border-radius: 12px;
      margin-bottom: 16px;
      font-weight: 500;
    }
    .notice-verde { background: var(--verde-bg); color: var(--verde-fg); }
    .notice-amarillo { background: var(--amarillo-bg); color: var(--amarillo-fg); }
    .notice-rojo { background: var(--rojo-bg); color: var(--rojo-fg); }
    .grid {
      display: grid;
      grid-template-columns: 1fr;
      gap: 16px;
    }
    @media (min-width: 768px) {
      .page { padding: 24px; }
      .grid { grid-template-columns: 1.15fr 0.85fr; align-items: start; }
    }
    .stack {
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 16px;
    }
    .card h2 {
      margin: 0 0 12px;
      font-size: 1.1rem;
    }
    .section-desc {
      margin: 0 0 14px;
      color: var(--muted);
      font-size: 0.95rem;
    }
    .service-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .service-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 12px;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      background: #f8fafc;
    }
    .service-name {
      font-weight: 600;
      word-break: break-word;
    }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 5px 10px;
      border-radius: 999px;
      font-size: 0.85rem;
      font-weight: 600;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .pill-verde { background: var(--verde-bg); color: var(--verde-fg); }
    .pill-amarillo { background: var(--amarillo-bg); color: var(--amarillo-fg); }
    .pill-rojo { background: var(--rojo-bg); color: var(--rojo-fg); }
    .dot {
      width: 10px;
      height: 10px;
      border-radius: 50%;
      display: inline-block;
      flex-shrink: 0;
    }
    .dot-verde { background: var(--verde-dot); }
    .dot-amarillo { background: var(--amarillo-dot); }
    .dot-rojo { background: var(--rojo-dot); }
    .metrics {
      display: grid;
      grid-template-columns: 1fr;
      gap: 12px;
    }
    .metric-card {
      padding: 12px;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      background: #f8fafc;
    }
    .metric-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 6px;
    }
    .metric-header h3 {
      margin: 0;
      font-size: 0.98rem;
    }
    .metric-value {
      margin: 0;
      font-size: 1.15rem;
      font-weight: 700;
    }
    .metric-hint {
      margin: 6px 0 0;
      color: var(--muted);
      font-size: 0.88rem;
    }
    .progress-track {
      height: 10px;
      border-radius: 999px;
      background: #e2e8f0;
      overflow: hidden;
      margin-top: 8px;
    }
    .progress-fill {
      height: 100%;
      border-radius: 999px;
    }
    .progress-verde { background: var(--verde-dot); }
    .progress-amarillo { background: var(--amarillo-dot); }
    .progress-rojo { background: var(--rojo-dot); }
    .pairing-layout {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 16px;
    }
    .qr-box {
      width: 168px;
      height: 168px;
      padding: 4px;
      border: 1px solid var(--border);
      border-radius: 12px;
      background: #ffffff;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .qr-box svg {
      max-width: 100%;
      max-height: 100%;
      height: auto;
    }
    .pairing-actions {
      flex: 1 1 180px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .qr-label {
      margin: 0;
      font-weight: 600;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 44px;
      min-width: 44px;
      padding: 10px 16px;
      border-radius: 10px;
      border: 1px solid transparent;
      font-size: 0.95rem;
      font-weight: 600;
      text-decoration: none;
      cursor: pointer;
      text-align: center;
      line-height: 1.2;
    }
    .btn:focus-visible,
    summary.btn:focus-visible {
      outline: 3px solid #2563eb;
      outline-offset: 2px;
    }
    .btn-primary {
      background: var(--primary);
      color: #ffffff;
    }
    .btn-primary:hover { background: var(--primary-hover); }
    .btn-secondary {
      background: #ffffff;
      color: var(--text);
      border-color: var(--border);
    }
    .btn-secondary:hover { background: #f8fafc; }
    .btn-danger {
      background: var(--danger);
      color: #ffffff;
    }
    .btn-danger:hover { background: var(--danger-hover); }
    .confirm-disclosure summary {
      list-style: none;
    }
    .confirm-disclosure summary::-webkit-details-marker {
      display: none;
    }
    .confirm-box {
      margin-top: 12px;
      padding: 12px;
      border-radius: 10px;
      border: 1px solid #fecaca;
      background: #fef2f2;
    }
    .confirm-box p {
      margin: 0 0 12px;
      font-size: 0.92rem;
      color: var(--rojo-fg);
    }
    .confirm-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }
    @media (prefers-reduced-motion: reduce) {
      * {
        animation-duration: 0.01ms !important;
        transition-duration: 0.01ms !important;
      }
    }
  </style>
</head>
<body>
  <div class="page">
    <header class="header">
      <div>
        <h1>Estado del equipo del restaurante</h1>
        <p class="updated">Última revisión: ${escapeHtml(updatedText)}</p>
      </div>
      <a class="btn btn-secondary" href="/estado">Actualizar estado</a>
    </header>

    <main>
      <div class="banner banner-${snapshot.overallLight}" role="status">
        <span class="dot dot-${snapshot.overallLight}" aria-hidden="true"></span>
        <span>${escapeHtml(snapshot.overallText)}</span>
      </div>
      ${renderNotice(snapshot.notice)}
      ${warningBanner}

      <div class="grid">
        <div class="stack">
          <section class="card" aria-labelledby="sec-servicios">
            <h2 id="sec-servicios">Servicios del equipo</h2>
            ${servicesHtml}
          </section>

          <section class="card" aria-labelledby="sec-acciones">
            <h2 id="sec-acciones">Acciones del equipo</h2>
            <p class="section-desc">Si la caja o la pantalla de cocina no responden, puedes reiniciar todos los servicios desde aquí.</p>
            <details class="confirm-disclosure">
              <summary class="btn btn-danger">Reiniciar servicios</summary>
              <div class="confirm-box">
                <p>Esto pausará brevemente la caja y las pantallas durante unos segundos mientras el equipo vuelve a encender los servicios. ¿Deseas continuar?</p>
                <form method="POST" action="/estado/reiniciar" class="confirm-actions">
                  <input type="hidden" name="csrfToken" value="${escapeHtml(csrfToken)}">
                  <button type="submit" class="btn btn-danger">Sí, reiniciar ahora</button>
                  <a class="btn btn-secondary" href="/estado">Cancelar</a>
                </form>
              </div>
            </details>
          </section>
        </div>

        <div class="stack">
          <section class="card" aria-labelledby="sec-respaldo">
            <h2 id="sec-respaldo">Respaldo y almacenamiento</h2>
            <div class="metrics">
              ${renderBackupSection(snapshot.backup)}
              ${renderDiskSection(snapshot.disk)}
            </div>
          </section>

          ${renderPairingSection(snapshot)}
        </div>
      </div>
    </main>
  </div>
</body>
</html>`;
}
