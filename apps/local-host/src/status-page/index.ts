export {
  DEFAULT_QR_PLACEHOLDER_SVG,
  QR_READY_ICON_SVG,
  computeOverallStatus,
  escapeHtml,
  formatBytesEs,
  formatDateTimeEs,
  mapServiceToDisplayItem,
  renderStatusPage,
  resolveQrIconSvg,
  sanitizeApkUrl,
} from "./render.js";
export {
  DEFAULT_STATUS_HOST,
  DEFAULT_STATUS_PORT,
  RESTART_PATH,
  STATUS_PATH,
  StatusPageError,
  createStatusPageHandler,
  createStatusPageServer,
  isLoopbackAddress,
  isLoopbackHost,
  isLoopbackHostHeader,
} from "./server.js";
export type { StatusPageErrorCode, StatusPageHandlerOptions } from "./server.js";
export type {
  BackupStatus,
  DiskSpaceStatus,
  NoticeKind,
  PairingInfo,
  PairingQrIconId,
  RenderStatusPageOptions,
  ServiceDisplayItem,
  StatusPageServer,
  StatusPageServerOptions,
  StatusServiceSource,
  StatusSnapshot,
  TrafficLight,
} from "./types.js";
