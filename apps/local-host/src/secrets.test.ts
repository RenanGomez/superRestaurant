import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  SecretsError,
  protect,
  readSecrets,
  unprotect,
  writeSecrets,
  type Protector,
  type SecretValues,
} from "./secrets.js";

const XOR_KEY = 0x5a;

const fakeProtector: Protector = {
  async protect(plain: Uint8Array): Promise<Uint8Array> {
    const out = Buffer.from(plain);
    for (let index = 0; index < out.length; index += 1) {
      out[index] = (out[index] ?? 0) ^ XOR_KEY;
    }
    return out;
  },
  async unprotect(blob: Uint8Array): Promise<Uint8Array> {
    return fakeProtector.protect(blob);
  },
};

const secrets: SecretValues = {
  databasePassword: "correct-horse-battery-staple-9f3c",
  jwtSecret: "uhJ0aWV6c2VjcmV0LXRlc3Qtb25seS0yMDI2",
  adminPassword: "not-a-real-password-7b1e",
};

async function withTemporaryDirectory(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "ol20-secrets-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("the written secrets file never contains a secret in clear text", async () => {
  await withTemporaryDirectory(async (directory) => {
    const path = join(directory, "secrets.dat");
    await writeSecrets(path, secrets, fakeProtector);

    const rawText = await readFile(path, "utf8");
    const rawLatin1 = (await readFile(path)).toString("latin1");
    for (const secret of Object.values(secrets)) {
      assert.equal(rawText.includes(secret), false);
      assert.equal(rawLatin1.includes(secret), false);
    }
    assert.deepEqual(await readdir(directory), ["secrets.dat"]);
  });
});

test("round-trips secrets through an injected protector", async () => {
  await withTemporaryDirectory(async (directory) => {
    const path = join(directory, "secrets.dat");
    await writeSecrets(path, secrets, fakeProtector);
    assert.deepEqual(await readSecrets(path, fakeProtector), secrets);
  });
});

test("protect and unprotect are inverse operations for an injected protector", async () => {
  const plain = Buffer.from("super secreto ñ 2026", "utf8");
  const blob = await protect(plain, fakeProtector);
  assert.notDeepEqual(blob, plain);
  assert.deepEqual(await unprotect(blob, fakeProtector), plain);
});

test("rejects non-string secret values", async () => {
  await withTemporaryDirectory(async (directory) => {
    const path = join(directory, "secrets.dat");
    const invalid = { databasePassword: 1234 } as unknown as SecretValues;
    await assert.rejects(writeSecrets(path, invalid, fakeProtector), SecretsError);
    assert.deepEqual(await readdir(directory), []);
  });
});

test("rejects a corrupted encrypted payload", async () => {
  await withTemporaryDirectory(async (directory) => {
    const path = join(directory, "secrets.dat");
    await writeSecrets(path, secrets, fakeProtector);

    const protector: Protector = {
      async protect(plain: Uint8Array): Promise<Uint8Array> {
        return plain;
      },
      async unprotect(): Promise<Uint8Array> {
        return Buffer.from("{not json", "utf8");
      },
    };
    await assert.rejects(readSecrets(path, protector), (error: unknown) => {
      assert.ok(error instanceof SecretsError);
      assert.equal(error.message, "SECRETS_INVALID_PAYLOAD");
      return true;
    });
  });
});

test(
  "real DPAPI CurrentUser encrypts and decrypts through PowerShell over stdin",
  { skip: process.platform !== "win32" },
  async () => {
    await withTemporaryDirectory(async (directory) => {
      const path = join(directory, "secrets.dat");
      await writeSecrets(path, secrets);

      const rawBytes = await readFile(path);
      for (const secret of Object.values(secrets)) {
        assert.equal(rawBytes.toString("utf8").includes(secret), false);
      }
      assert.deepEqual(await readSecrets(path), secrets);
    });
  },
);
