import assert from "node:assert/strict";
import test from "node:test";

import {
  AutostartError,
  DEFAULT_LAUNCHER_FILENAME,
  DEFAULT_STARTUP_ENTRY_NAME,
  buildStartupBatchContent,
  createAutostartManager,
  parsePowerCfgStandbyAcMinutes,
  resolveDefaultLauncherPath,
  resolveDefaultStartupDir,
  validateEntryName,
  validateLauncherPath,
  validateSafePath,
  type AutostartCommandRunnerPort,
  type AutostartFileSystemPort,
  type CommandRunResult,
} from "./autostart.js";

const SAMPLE_BAT_DIR = "C:\\Program Files\\superRestaurant\\infra\\local\\bat";
const SAMPLE_LAUNCHER = `${SAMPLE_BAT_DIR}\\${DEFAULT_LAUNCHER_FILENAME}`;
const SAMPLE_STARTUP_DIR =
  "C:\\Users\\Caja 1\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup";
const SAMPLE_SHORTCUT = `${SAMPLE_STARTUP_DIR}\\${DEFAULT_STARTUP_ENTRY_NAME}`;
const SAMPLE_STATE_FILE = "C:\\ProgramData\\superRestaurant\\autostart-state.json";

function formatEnglishPowerCfg(acSeconds: number, dcSeconds = 600): string {
  const acHex = `0x${acSeconds.toString(16).padStart(8, "0")}`;
  const dcHex = `0x${dcSeconds.toString(16).padStart(8, "0")}`;
  return [
    "Power Scheme GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (Balanced)",
    "  Subgroup GUID: 238c9fa8-0aad-41ed-83f4-97be242c8f20  (Sleep)",
    "    Power Setting GUID: 29f6c1db-86da-48c5-9f05-b04b039d702a  (Sleep after)",
    "      Minimum Possible Setting: 0x00000000",
    "      Maximum Possible Setting: 0xffffffff",
    "      Possible Settings increment: 0x00000001",
    "      Possible Settings units: Seconds",
    `    Current AC Power Setting Index: ${acHex}`,
    `    Current DC Power Setting Index: ${dcHex}`,
  ].join("\r\n");
}

function formatSpanishPowerCfg(acSeconds: number, dcSeconds = 600): string {
  const acHex = `0x${acSeconds.toString(16).padStart(8, "0")}`;
  const dcHex = `0x${dcSeconds.toString(16).padStart(8, "0")}`;
  return [
    "GUID de plan de energía: 381b4222-f694-41f0-9685-ff5bb260df2e  (Equilibrado)",
    "  GUID de subgrupo: 238c9fa8-0aad-41ed-83f4-97be242c8f20  (Suspender)",
    "    GUID de configuración de energía: 29f6c1db-86da-48c5-9f05-b04b039d702a  (Suspender tras)",
    `    Índice de configuración de energía de CA actual: ${acHex}`,
    `    Índice de configuración de energía de CC actual: ${dcHex}`,
  ].join("\r\n");
}

interface FakeFsState {
  readonly files: Map<string, string>;
  readonly dirs: Set<string>;
  failWritePath?: string;
}

function createFakeFs(initialFiles: Record<string, string> = {}): {
  fs: AutostartFileSystemPort;
  state: FakeFsState;
} {
  const state: FakeFsState = {
    files: new Map(Object.entries(initialFiles)),
    dirs: new Set<string>(),
  };

  const fs: AutostartFileSystemPort = {
    async exists(path: string): Promise<boolean> {
      return state.files.has(path);
    },
    async readFile(path: string): Promise<string> {
      const value = state.files.get(path);
      if (value === undefined) {
        throw new Error(`ENOENT: ${path}`);
      }
      return value;
    },
    async writeFile(path: string, content: string): Promise<void> {
      if (state.failWritePath === path) {
        throw new Error(`EACCES: ${path}`);
      }
      state.files.set(path, content);
    },
    async mkdir(path: string): Promise<void> {
      state.dirs.add(path);
    },
    async remove(path: string): Promise<void> {
      state.files.delete(path);
    },
  };

  return { fs, state };
}

interface RecordedCommand {
  readonly command: string;
  readonly args: readonly string[];
}

interface FakePowerCfgOptions {
  initialAcMinutes?: number;
  locale?: "en" | "es";
  failQuery?: boolean;
  failChange?: boolean;
}

function createFakePowerCfgRunner(options: FakePowerCfgOptions = {}): {
  runner: AutostartCommandRunnerPort;
  commands: RecordedCommand[];
  getAcMinutes: () => number;
  setFailQuery: (fail: boolean) => void;
  setFailChange: (fail: boolean) => void;
} {
  let acMinutes = options.initialAcMinutes ?? 15;
  let failQuery = options.failQuery ?? false;
  let failChange = options.failChange ?? false;
  const locale = options.locale ?? "en";
  const commands: RecordedCommand[] = [];

  const runner: AutostartCommandRunnerPort = {
    async run(command: string, args: readonly string[]): Promise<CommandRunResult> {
      commands.push({ command, args: [...args] });
      assert.equal(command, "powercfg", "only powercfg should be invoked (never schtasks/reg/runas)");

      if (args[0] === "/query") {
        if (failQuery) {
          return { exitCode: 1, stdout: "", stderr: "query failed" };
        }
        const seconds = acMinutes * 60;
        const stdout =
          locale === "es" ? formatSpanishPowerCfg(seconds) : formatEnglishPowerCfg(seconds);
        return { exitCode: 0, stdout, stderr: "" };
      }

      if (args[0] === "/change" && args[1] === "standby-timeout-ac") {
        if (failChange) {
          return { exitCode: 1, stdout: "", stderr: "change failed" };
        }
        acMinutes = Number.parseInt(args[2] ?? "", 10);
        return { exitCode: 0, stdout: "", stderr: "" };
      }

      return { exitCode: 1, stdout: "", stderr: `unexpected args: ${args.join(" ")}` };
    },
  };

  return {
    runner,
    commands,
    getAcMinutes: () => acMinutes,
    setFailQuery: (fail: boolean) => {
      failQuery = fail;
    },
    setFailChange: (fail: boolean) => {
      failChange = fail;
    },
  };
}

test("validateSafePath accepts valid absolute Windows and POSIX paths including spaces", () => {
  assert.equal(validateSafePath(SAMPLE_LAUNCHER), SAMPLE_LAUNCHER);
  assert.equal(validateSafePath(SAMPLE_STARTUP_DIR), SAMPLE_STARTUP_DIR);
  assert.equal(validateSafePath("/opt/super-restaurant/start.bat"), "/opt/super-restaurant/start.bat");
  assert.equal(resolveDefaultLauncherPath(SAMPLE_BAT_DIR), SAMPLE_LAUNCHER);
});

test("validateSafePath rejects quotes, newlines, %, batch metacharacters, traversal, and relative paths", () => {
  const invalidPaths = [
    "",
    "   ",
    " C:\\superRestaurant\\start.bat",
    "relative\\path\\start.bat",
    "\\\\server\\share\\start.bat",
    'C:\\superRestaurant\\"evil".bat',
    "C:\\superRestaurant\\'evil'.bat",
    "C:\\superRestaurant\\`evil`.bat",
    "C:\\superRestaurant\\line1\nline2.bat",
    "C:\\superRestaurant\\line1\r\nline2.bat",
    "C:\\superRestaurant\\null\u0000byte.bat",
    "C:\\superRestaurant\\%COMSPEC%\\start.bat",
    "C:\\superRestaurant\\a&calc.bat",
    "C:\\superRestaurant\\a|calc.bat",
    "C:\\superRestaurant\\a>out.bat",
    "C:\\superRestaurant\\a^b.bat",
    "C:\\superRestaurant\\a!VAR!.bat",
    "C:\\superRestaurant\\a;b.bat",
    "C:\\superRestaurant\\..\\escape.bat",
  ];

  for (const candidate of invalidPaths) {
    assert.throws(
      () => validateSafePath(candidate),
      (error: unknown) => error instanceof AutostartError && error.code === "AUTOSTART_INVALID_PATH",
      `expected path to be rejected: ${JSON.stringify(candidate)}`,
    );
  }
});

test("validateLauncherPath and validateEntryName enforce safe batch filenames", () => {
  assert.equal(validateLauncherPath(SAMPLE_LAUNCHER), SAMPLE_LAUNCHER);
  assert.equal(validateLauncherPath("C:\\app\\start.cmd"), "C:\\app\\start.cmd");
  assert.throws(
    () => validateLauncherPath("C:\\app\\start.exe"),
    (error: unknown) => error instanceof AutostartError && error.code === "AUTOSTART_INVALID_LAUNCHER",
  );

  assert.equal(validateEntryName(DEFAULT_STARTUP_ENTRY_NAME), DEFAULT_STARTUP_ENTRY_NAME);
  for (const badName of [
    "",
    "sub\\entry.bat",
    "sub/entry.bat",
    "..\\entry.bat",
    'quote".bat',
    "%TEMP%.bat",
    "entry.lnk",
    "entry\n.bat",
  ]) {
    assert.throws(
      () => validateEntryName(badName),
      (error: unknown) =>
        error instanceof AutostartError && error.code === "AUTOSTART_INVALID_ENTRY_NAME",
      `expected entry name to be rejected: ${JSON.stringify(badName)}`,
    );
  }
});

test("resolveDefaultStartupDir resolves shell:startup from APPDATA and rejects missing or unsafe values", () => {
  const dir = resolveDefaultStartupDir({ APPDATA: "C:\\Users\\Caja 1\\AppData\\Roaming" });
  assert.equal(dir, SAMPLE_STARTUP_DIR);

  assert.throws(
    () => resolveDefaultStartupDir({}),
    (error: unknown) =>
      error instanceof AutostartError && error.code === "AUTOSTART_STARTUP_DIR_UNAVAILABLE",
  );
  assert.throws(
    () => resolveDefaultStartupDir({ APPDATA: "C:\\Users\\%EVIL%\\AppData" }),
    (error: unknown) => error instanceof AutostartError && error.code === "AUTOSTART_INVALID_PATH",
  );
});

test("buildStartupBatchContent emits a UTF-8 batch wrapper calling the validated launcher", () => {
  const content = buildStartupBatchContent(SAMPLE_LAUNCHER);
  assert.equal(
    content,
    [
      "@echo off",
      "rem superRestaurant autostart launcher",
      "chcp 65001 >nul",
      `call "${SAMPLE_LAUNCHER}"`,
      "",
    ].join("\r\n"),
  );
});

test("parsePowerCfgStandbyAcMinutes parses English and Spanish powercfg outputs", () => {
  assert.equal(parsePowerCfgStandbyAcMinutes(formatEnglishPowerCfg(900)), 15);
  assert.equal(parsePowerCfgStandbyAcMinutes(formatEnglishPowerCfg(0)), 0);
  assert.equal(parsePowerCfgStandbyAcMinutes(formatEnglishPowerCfg(30)), 1);
  assert.equal(parsePowerCfgStandbyAcMinutes(formatSpanishPowerCfg(1800)), 30);
  assert.equal(
    parsePowerCfgStandbyAcMinutes("Indice de configuracion de energia de CA actual: 0x000004b0"),
    20,
  );
  assert.equal(parsePowerCfgStandbyAcMinutes("unexpected output without index"), null);
});

test("enable installs startup shortcut, sets powercfg standby-timeout-ac to 0, and disable restores previous value", async () => {
  const { fs, state } = createFakeFs({ [SAMPLE_LAUNCHER]: "@echo off\r\n" });
  const power = createFakePowerCfgRunner({ initialAcMinutes: 15, locale: "es" });
  const manager = createAutostartManager({
    launcherPath: SAMPLE_LAUNCHER,
    stateFilePath: SAMPLE_STATE_FILE,
    startupDir: SAMPLE_STARTUP_DIR,
    fs,
    commandRunner: power.runner,
    clock: { now: () => new Date("2026-12-02T16:00:00.000Z") },
  });

  const before = await manager.status();
  assert.equal(before.enabled, false);
  assert.equal(before.shortcutInstalled, false);
  assert.equal(before.power.currentStandbyTimeoutAcMinutes, 15);
  assert.equal(before.power.sleepPrevented, false);
  assert.equal(before.power.previousStandbyTimeoutAcMinutes, null);

  const enabled = await manager.enable();
  assert.equal(enabled.enabled, true);
  assert.equal(enabled.shortcutInstalled, true);
  assert.equal(enabled.shortcutPath, SAMPLE_SHORTCUT);
  assert.equal(enabled.power.currentStandbyTimeoutAcMinutes, 0);
  assert.equal(enabled.power.sleepPrevented, true);
  assert.equal(enabled.power.previousStandbyTimeoutAcMinutes, 15);
  assert.equal(power.getAcMinutes(), 0);
  assert.equal(state.files.get(SAMPLE_SHORTCUT), buildStartupBatchContent(SAMPLE_LAUNCHER));

  const savedState = JSON.parse(state.files.get(SAMPLE_STATE_FILE) ?? "{}") as {
    schemaVersion: number;
    previousStandbyTimeoutAcMinutes: number;
    updatedAt: string;
  };
  assert.deepEqual(savedState, {
    schemaVersion: 1,
    previousStandbyTimeoutAcMinutes: 15,
    updatedAt: "2026-12-02T16:00:00.000Z",
  });

  // Calling enable() again preserves the original saved value (15) instead of overwriting with 0.
  const enabledAgain = await manager.enable();
  assert.equal(enabledAgain.power.previousStandbyTimeoutAcMinutes, 15);

  // Calling disable() (as from /estado) removes the shortcut and restores standby-timeout-ac to 15.
  const disabled = await manager.disable();
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.shortcutInstalled, false);
  assert.equal(disabled.power.currentStandbyTimeoutAcMinutes, 15);
  assert.equal(disabled.power.sleepPrevented, false);
  assert.equal(disabled.power.previousStandbyTimeoutAcMinutes, null);
  assert.equal(state.files.has(SAMPLE_SHORTCUT), false);
  assert.equal(state.files.has(SAMPLE_STATE_FILE), false);
  assert.equal(power.getAcMinutes(), 15);

  // Calling disable() a second time is idempotent and does not invoke powercfg /change.
  const commandCountBefore = power.commands.length;
  const disabledAgain = await manager.disable();
  assert.equal(disabledAgain.enabled, false);
  const newChangeCalls = power.commands
    .slice(commandCountBefore)
    .filter((entry) => entry.args[0] === "/change");
  assert.equal(newChangeCalls.length, 0);
});

test("enable fails without touching powercfg when the launcher file does not exist", async () => {
  const { fs } = createFakeFs({});
  const power = createFakePowerCfgRunner({ initialAcMinutes: 20 });
  const manager = createAutostartManager({
    launcherPath: SAMPLE_LAUNCHER,
    stateFilePath: SAMPLE_STATE_FILE,
    startupDir: SAMPLE_STARTUP_DIR,
    fs,
    commandRunner: power.runner,
  });

  await assert.rejects(
    manager.enable(),
    (error: unknown) =>
      error instanceof AutostartError && error.code === "AUTOSTART_LAUNCHER_NOT_FOUND",
  );
  assert.equal(power.commands.length, 0);
  assert.equal(power.getAcMinutes(), 20);
});

test("enable cleans up saved state if powercfg /change fails and rolls back powercfg if shortcut write fails", async () => {
  const { fs, state } = createFakeFs({ [SAMPLE_LAUNCHER]: "@echo off\r\n" });
  const power = createFakePowerCfgRunner({ initialAcMinutes: 25, failChange: true });
  const manager = createAutostartManager({
    launcherPath: SAMPLE_LAUNCHER,
    stateFilePath: SAMPLE_STATE_FILE,
    startupDir: SAMPLE_STARTUP_DIR,
    fs,
    commandRunner: power.runner,
  });

  await assert.rejects(
    manager.enable(),
    (error: unknown) =>
      error instanceof AutostartError && error.code === "AUTOSTART_POWERCFG_CHANGE_FAILED",
  );
  assert.equal(state.files.has(SAMPLE_STATE_FILE), false);
  assert.equal(state.files.has(SAMPLE_SHORTCUT), false);

  // Now allow powercfg /change, but fail shortcut write: powercfg must roll back to 25.
  power.setFailChange(false);
  state.failWritePath = SAMPLE_SHORTCUT;

  await assert.rejects(
    manager.enable(),
    (error: unknown) =>
      error instanceof AutostartError && error.code === "AUTOSTART_SHORTCUT_WRITE_FAILED",
  );
  assert.equal(power.getAcMinutes(), 25);
  assert.equal(state.files.has(SAMPLE_STATE_FILE), false);
  assert.equal(state.files.has(SAMPLE_SHORTCUT), false);
});

test("status degrades safely on powercfg query errors or corrupted state while restorePowerPolicy rejects corrupted state", async () => {
  const { fs } = createFakeFs({
    [SAMPLE_LAUNCHER]: "@echo off\r\n",
    [SAMPLE_STATE_FILE]: "{not-valid-json",
  });
  const power = createFakePowerCfgRunner({ failQuery: true });
  const manager = createAutostartManager({
    launcherPath: SAMPLE_LAUNCHER,
    stateFilePath: SAMPLE_STATE_FILE,
    startupDir: SAMPLE_STARTUP_DIR,
    fs,
    commandRunner: power.runner,
  });

  const current = await manager.status();
  assert.equal(current.enabled, false);
  assert.equal(current.power.currentStandbyTimeoutAcMinutes, null);
  assert.equal(current.power.sleepPrevented, false);
  assert.equal(current.power.previousStandbyTimeoutAcMinutes, null);

  await assert.rejects(
    manager.restorePowerPolicy(),
    (error: unknown) =>
      error instanceof AutostartError && error.code === "AUTOSTART_STATE_CORRUPTED",
  );
});

test("startupDirResolver port is used when startupDir is omitted and validates returned path", async () => {
  const { fs } = createFakeFs({ [SAMPLE_LAUNCHER]: "@echo off\r\n" });
  const power = createFakePowerCfgRunner({ initialAcMinutes: 10 });

  const manager = createAutostartManager({
    launcherPath: SAMPLE_LAUNCHER,
    stateFilePath: SAMPLE_STATE_FILE,
    startupDirResolver: {
      async resolve(): Promise<string> {
        return SAMPLE_STARTUP_DIR;
      },
    },
    fs,
    commandRunner: power.runner,
  });

  const shortcut = await manager.installShortcut();
  assert.equal(shortcut, SAMPLE_SHORTCUT);
  assert.equal(await manager.removeShortcut(), true);
  assert.equal(await manager.removeShortcut(), false);

  const unsafeManager = createAutostartManager({
    launcherPath: SAMPLE_LAUNCHER,
    stateFilePath: SAMPLE_STATE_FILE,
    startupDirResolver: {
      async resolve(): Promise<string> {
        return "C:\\Users\\Bad%Path\\Startup";
      },
    },
    fs,
    commandRunner: power.runner,
  });

  await assert.rejects(
    unsafeManager.status(),
    (error: unknown) => error instanceof AutostartError && error.code === "AUTOSTART_INVALID_PATH",
  );
});
