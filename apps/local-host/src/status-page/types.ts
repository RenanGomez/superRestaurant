import type { HealthProbe } from "../health.js";
import type { ServiceStatus } from "../processes.js";

export type TrafficLight = "verde" | "amarillo" | "rojo";

export interface BackupStatus {
  readonly lastBackupAt: Date | string | null;
  readonly ok: boolean;
}

export interface DiskSpaceStatus {
  readonly freeBytes: number;
  readonly totalBytes: number;
}

export type PairingQrIconId = "placeholder" | "ready";

export interface PairingInfo {
  /** Optional identifier of a fixed internal SVG icon for the pairing QR box; defaults to `"placeholder"`. */
  readonly qrIconId?: PairingQrIconId;
  /** Optional non-secret label shown under the QR code (e.g. restaurant or branch name). */
  readonly label?: string;
  /** Optional download URL for the Android APK (relative path or http/https URL). */
  readonly apkUrl?: string;
  /** Optional link text for the APK download button. */
  readonly apkLabel?: string;
}

/**
 * Injectable data source for the `/estado` status page.
 * Connects to `ServiceSupervisor.getStatus()` (`processes.ts`) and optional
 * `HealthProbe` checks (`health.ts`) without coupling the HTTP server to
 * concrete runtime processes or filesystem calls.
 */
export interface StatusServiceSource {
  getServices(): Promise<readonly ServiceStatus[]> | readonly ServiceStatus[];
  readonly healthProbes?: Readonly<Record<string, HealthProbe>>;
  getLastBackup(): Promise<BackupStatus | null> | BackupStatus | null;
  getDiskSpace(): Promise<DiskSpaceStatus | null> | DiskSpaceStatus | null;
  getPairingInfo?(): Promise<PairingInfo | null> | PairingInfo | null;
  restartServices(): Promise<void>;
}

export interface ServiceDisplayItem {
  readonly label: string;
  readonly light: TrafficLight;
  readonly stateText: string;
}

export type NoticeKind =
  | "reinicio-ok"
  | "reinicio-en-curso"
  | "reinicio-error"
  | "solicitud-invalida";

export interface StatusSnapshot {
  readonly services: readonly ServiceDisplayItem[];
  readonly overallLight: TrafficLight;
  readonly overallText: string;
  readonly backup: BackupStatus | null;
  readonly disk: DiskSpaceStatus | null;
  readonly pairing: PairingInfo | null;
  readonly checkedAt: Date;
  readonly notice?: NoticeKind;
  readonly dataWarning?: boolean;
}

export interface RenderStatusPageOptions {
  readonly snapshot: StatusSnapshot;
  readonly csrfToken: string;
}

export interface StatusPageServerOptions {
  readonly source: StatusServiceSource;
  /** Must be `127.0.0.1`. Defaults to `127.0.0.1`. */
  readonly host?: string;
  /** Port to listen on. Defaults to `8440` (use `0` in tests for an ephemeral port). */
  readonly port?: number;
  /** Timeout for optional `HealthProbe` checks in milliseconds. Defaults to `2000`. */
  readonly probeTimeoutMs?: number;
  /** Injectable clock for deterministic rendering and tests. */
  readonly now?: () => Date;
  /** Injectable CSRF token generator for deterministic tests. */
  readonly generateCsrfToken?: () => string;
}

export interface StatusPageServer {
  readonly host: string;
  readonly port: number;
  readonly url: string;
  start(): Promise<void>;
  stop(): Promise<void>;
}
