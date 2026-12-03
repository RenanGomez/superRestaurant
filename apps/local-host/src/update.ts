/**
 * Actualizador del local-host con rollback (OL-63).
 *
 * Flujo: respaldo `pre-update` -> parar servicios -> preparar `app/<ver>` -> cambiar la junction
 * `app/current` -> migrar -> arrancar servicios y comprobar salud. Si la migracion o la salud
 * fallan: junction de vuelta a la version anterior y restauracion del respaldo pre-update
 * (una migracion fallida puede haber dejado cambios parciales, por lo que se restaura siempre
 * que se intento migrar). Todo el acceso al sistema pasa por puertos inyectables.
 */
import { redactSecrets } from "./processes.js";

export type UpdateStep = "version" | "backup" | "stop" | "prepare" | "switch" | "migrate" | "start" | "health";

export interface UpdateBackupInfo {
  readonly path: string;
}

export interface UpdatePorts {
  /** Respaldo con reason `pre-update`; debe lanzar si no queda un respaldo verificado. */
  backup(): Promise<UpdateBackupInfo>;
  /** Detiene todos los servicios (idempotente). */
  stopServices(): Promise<void>;
  startServices(): Promise<void>;
  /** Version a la que apunta hoy `app\current`. */
  currentVersion(): Promise<string>;
  /** Deja lista la carpeta `app\<version>` (descarga/extraccion ya verificada). */
  prepareVersion(version: string): Promise<void>;
  /** Apunta la junction `app\current` a `app\<version>`. */
  switchCurrent(version: string): Promise<void>;
  /** Corre el runner de migraciones de la version activa. */
  migrate(): Promise<readonly string[]>;
  /** Lanza si el sistema no esta sano en el plazo configurado. */
  waitForHealth(): Promise<void>;
  /** Restaura el respaldo pre-update sobre la base de datos. */
  restoreBackup(backupPath: string): Promise<void>;
  logger?(message: string): void;
}

export type UpdateStatus = "updated" | "rolled_back" | "aborted" | "rollback_failed";

export interface UpdateResult {
  readonly status: UpdateStatus;
  readonly fromVersion: string;
  readonly toVersion: string;
  readonly activeVersion: string;
  readonly backupPath?: string;
  readonly migrationsApplied: readonly string[];
  readonly failedStep?: UpdateStep;
  readonly error?: string;
  readonly databaseRestored: boolean;
  readonly servicesRunning: boolean;
}

const VERSION_RE = /^[0-9A-Za-z](?:[0-9A-Za-z._-]{0,62}[0-9A-Za-z_-])?$/u;
const WINDOWS_RESERVED_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/iu;

export class UpdateError extends Error {
  readonly code: "UPDATE_INVALID_VERSION";
  constructor(code: "UPDATE_INVALID_VERSION") {
    super(code);
    this.name = "UpdateError";
    this.code = code;
  }
}

function describe(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return redactSecrets(text).slice(0, 500);
}

export async function runUpdate(targetVersion: string, ports: UpdatePorts): Promise<UpdateResult> {
  if (
    !VERSION_RE.test(targetVersion) ||
    targetVersion.includes("..") ||
    targetVersion === "current" ||
    WINDOWS_RESERVED_RE.test(targetVersion)
  ) {
    throw new UpdateError("UPDATE_INVALID_VERSION");
  }
  const log = (message: string): void => ports.logger?.(redactSecrets(message));

  let fromVersion = "desconocida";
  let backupPath: string | undefined;
  let switched = false;
  let migrationAttempted = false;
  let migrationsApplied: readonly string[] = [];
  let step: UpdateStep = "version";

  const rollback = async (error: string, failedStep: UpdateStep): Promise<UpdateResult> => {
    log(`update: fallo en ${failedStep}; revirtiendo a ${fromVersion}`);
    let databaseRestored = false;
    try {
      // Los servicios deben estar parados antes de tocar la junction o la base.
      await ports.stopServices();
      if (switched) {
        await ports.switchCurrent(fromVersion);
        switched = false;
      }
      if (migrationAttempted && backupPath !== undefined) {
        await ports.restoreBackup(backupPath);
        databaseRestored = true;
      }
      await ports.startServices();
    } catch (rollbackError) {
      const message = describe(rollbackError);
      log(`update: rollback fallido: ${message}`);
      return {
        status: "rollback_failed",
        fromVersion,
        toVersion: targetVersion,
        activeVersion: switched ? targetVersion : fromVersion,
        ...(backupPath !== undefined ? { backupPath } : {}),
        migrationsApplied,
        failedStep,
        error: `${error}; rollback: ${message}`,
        databaseRestored,
        servicesRunning: false,
      };
    }
    return {
      status: "rolled_back",
      fromVersion,
      toVersion: targetVersion,
      activeVersion: fromVersion,
      ...(backupPath !== undefined ? { backupPath } : {}),
      migrationsApplied,
      failedStep,
      error,
      databaseRestored,
      servicesRunning: true,
    };
  };

  try {
    fromVersion = await ports.currentVersion();

    // El respaldo va con los servicios parados: asi captura un estado consistente y no pierde
    // escrituras entre el respaldo y el cambio de version.
    step = "stop";
    await ports.stopServices();

    step = "backup";
    backupPath = (await ports.backup()).path;

    step = "prepare";
    await ports.prepareVersion(targetVersion);

    step = "switch";
    switched = true; // conservador: si el cambio falla a medias, el rollback lo revierte
    await ports.switchCurrent(targetVersion);

    step = "migrate";
    migrationAttempted = true;
    migrationsApplied = [...(await ports.migrate())];

    step = "start";
    await ports.startServices();

    step = "health";
    await ports.waitForHealth();
  } catch (error) {
    const message = describe(error);
    if (step === "version" || step === "backup") {
      // No se cambio nada: se reinician los servicios (si se pararon) y se aborta.
      let servicesRunning = step === "version";
      let detail = message;
      if (step === "backup") {
        try {
          await ports.startServices();
          servicesRunning = true;
        } catch (startError) {
          detail = `${message}; reinicio: ${describe(startError)}`;
        }
      }
      return {
        status: "aborted",
        fromVersion,
        toVersion: targetVersion,
        activeVersion: fromVersion,
        migrationsApplied: [],
        failedStep: step,
        error: detail,
        databaseRestored: false,
        servicesRunning,
      };
    }
    return rollback(message, step);
  }

  log(`update: ${fromVersion} -> ${targetVersion} completado`);
  return {
    status: "updated",
    fromVersion,
    toVersion: targetVersion,
    activeVersion: targetVersion,
    backupPath,
    migrationsApplied,
    databaseRestored: false,
    servicesRunning: true,
  };
}
