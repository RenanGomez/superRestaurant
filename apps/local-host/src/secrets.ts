import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export type SecretValues = Record<string, string>;

/**
 * DPAPI is only available on Windows. Tests on other platforms inject a fake
 * implementation through this port; production always uses `dpapiProtector`.
 */
export interface Protector {
  protect(plain: Uint8Array): Promise<Uint8Array>;
  unprotect(blob: Uint8Array): Promise<Uint8Array>;
}

export class SecretsError extends Error {
  public constructor(code: string) {
    super(code);
    this.name = "SecretsError";
  }
}

const PROTECT_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName System.Security",
  "$raw = [Console]::In.ReadToEnd()",
  "$bytes = [Convert]::FromBase64String($raw.Trim())",
  "$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser",
  "$out = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, $scope)",
  "[Console]::Out.Write([Convert]::ToBase64String($out))",
].join("\n");

const UNPROTECT_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName System.Security",
  "$raw = [Console]::In.ReadToEnd()",
  "$bytes = [Convert]::FromBase64String($raw.Trim())",
  "$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser",
  "$out = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, $scope)",
  "[Console]::Out.Write([Convert]::ToBase64String($out))",
].join("\n");

/**
 * Real Windows DPAPI protector, scope CurrentUser. Payloads travel through
 * stdin as base64 text; only the fixed PowerShell script is passed as an
 * argument (`-EncodedCommand`), never the secret itself.
 */
export const dpapiProtector: Protector = Object.freeze({
  async protect(plain: Uint8Array): Promise<Uint8Array> {
    return runPowerShell(PROTECT_SCRIPT, plain);
  },
  async unprotect(blob: Uint8Array): Promise<Uint8Array> {
    return runPowerShell(UNPROTECT_SCRIPT, blob);
  },
});

export async function protect(plain: string | Uint8Array, protector: Protector = dpapiProtector): Promise<Buffer> {
  const input = typeof plain === "string" ? Buffer.from(plain, "utf8") : Buffer.from(plain);
  return Buffer.from(await protector.protect(input));
}

export async function unprotect(blob: Uint8Array, protector: Protector = dpapiProtector): Promise<Buffer> {
  return Buffer.from(await protector.unprotect(Buffer.from(blob)));
}

/**
 * Encrypts `values` as JSON with DPAPI and writes the opaque blob to `path`
 * (conventionally `secrets.dat`) using a temp file + rename, so a crash never
 * leaves a half-written secrets file.
 */
export async function writeSecrets(
  path: string,
  values: SecretValues,
  protector: Protector = dpapiProtector,
): Promise<void> {
  const serialized = JSON.stringify(validateSecretValues(values));
  const blob = await protect(serialized, protector);
  await mkdir(dirname(path), { recursive: true });
  await writeBlobAtomically(path, blob);
}

export async function readSecrets(path: string, protector: Protector = dpapiProtector): Promise<SecretValues> {
  const blob = await readFile(path);
  const plain = await unprotect(blob, protector);
  let parsed: unknown;
  try {
    parsed = JSON.parse(plain.toString("utf8"));
  } catch {
    throw new SecretsError("SECRETS_INVALID_PAYLOAD");
  }
  return validateSecretValues(parsed);
}

async function writeBlobAtomically(path: string, blob: Uint8Array): Promise<void> {
  const temporaryPath = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, blob, { mode: 0o600 });
    await rename(temporaryPath, path);
  } catch (error) {
    await rm(temporaryPath, { force: true });
    throw error;
  }
}

function validateSecretValues(value: unknown): SecretValues {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new SecretsError("SECRETS_INVALID_PAYLOAD");
  }
  const result: SecretValues = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === "" || typeof entry !== "string") throw new SecretsError("SECRETS_INVALID_PAYLOAD");
    result[key] = entry;
  }
  return result;
}

function runPowerShell(script: string, input: Uint8Array): Promise<Buffer> {
  const encodedScript = Buffer.from(script, "utf16le").toString("base64");
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", encodedScript],
      { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
    );
    const stdout: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", () => {
      // stderr is intentionally swallowed: it must never surface payload bytes.
    });
    child.on("error", () => reject(new SecretsError("SECRETS_POWERSHELL_UNAVAILABLE")));
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new SecretsError("SECRETS_DPAPI_FAILED"));
        return;
      }
      const text = Buffer.concat(stdout).toString("utf8").trim();
      const decoded = Buffer.from(text, "base64");
      if (decoded.length === 0 && text !== "") {
        reject(new SecretsError("SECRETS_DPAPI_INVALID_OUTPUT"));
        return;
      }
      resolve(decoded);
    });
    child.stdin.end(Buffer.from(Buffer.from(input).toString("base64"), "utf8"));
  });
}
